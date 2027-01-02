import { DestroyRef, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { HttpErrorResponse } from '@angular/common/http';
import { EMPTY, catchError, filter, map, tap, throwError, timeout } from 'rxjs';
import { ProblemHandler, Snapshot } from './api';
import { SessionStore } from './session';
import { DtExerciseService, ExerciseStatus, exerciseUrl } from '../dt/api';

interface Update {
  data_origin:string; generation:string; scope_id:string; topic:string; object_id:string | null;
  predecessor:number; seq:number; clock_xt:string;
}

export class StreamCursor {
  constructor(readonly exercise:string, readonly generation:string, public seq:number) {}
  admit(packet:Update) {
    if (!packet || packet.data_origin!=='synthetic' || packet.scope_id!==this.exercise ||
        !Number.isSafeInteger(packet.seq) || packet.seq < 0 || !Number.isSafeInteger(packet.predecessor) ||
        packet.predecessor < 0 || typeof packet.topic!=='string' || !packet.topic ||
        typeof packet.generation!=='string' || !packet.generation || !Number.isFinite(Date.parse(packet.clock_xt))) return 'resync';
    if (packet.generation!==this.generation) return 'replaced';
    if (packet.topic==='resync') return 'resync';
    if (packet.topic==='freshness' && packet.seq===this.seq && packet.predecessor===this.seq) return 'accept';
    if (packet.seq<=this.seq) return 'duplicate';
    if (packet.predecessor!==this.seq) return 'resync';
    this.seq = packet.seq;
    return 'accept';
  }
}

/** A route owns exactly one live transport. Player cursors and form controls never live here. */
@Injectable()
export class DtStreamService {
  private readonly destroy = inject(DestroyRef);
  private readonly session = inject(SessionStore);
  private readonly api = inject(DtExerciseService);
  readonly status = new Snapshot<ExerciseStatus>(inject(ProblemHandler));
  readonly connection = signal<'connecting'|'online'|'retrying'|'resync'>('connecting');
  readonly changed = signal(0);
  readonly lastEvent = signal<{topic:string; objectId:string|null}|null>(null);
  readonly transition = signal<string|null>(null);
  private readonly wall = signal(Date.now());
  // Interpolate the displayed clock for one worker interval only. All records,
  // freshness calculations and forms continue to use the confirmed snapshot.
  private followsFeed(current:ExerciseStatus) {
    return current.clock_state==='feed' && current.feed?.calendar_offset_ms!=null &&
      current.feed.state==='running' && !current.feed.not_responding && this.connection()==='online';
  }
  readonly clock = computed(() => {
    const current = this.status.value();
    if (!current) return null;
    const start = Date.parse(current.clock_xt);
    if(current.clock_state!=='running' && !this.followsFeed(current))return start;
    const elapsed=Math.max(0,this.wall()-(this.status.checked()?.valueOf() ?? this.wall()));
    if(current.clock_state==='running')return start+elapsed;
    const next=current.feed.next_pause_xt;
    return Math.min(start+Math.min(elapsed,3000)*current.feed.speed,next?Date.parse(next):Infinity);
  });
  private cursor?: StreamCursor;
  private source?: EventSource;
  private retryTimer?: ReturnType<typeof setTimeout>;
  private flushTimer?: ReturnType<typeof setTimeout>;
  private clockTransition = false;
  private attempt = 0;
  private round = 0;
  private owner = -1;

  constructor() {
    effect(() => {
      const scope = this.session.scope();
      untracked(() => {
        if (scope && this.owner===this.session.revision && this.cursor?.exercise===scope.exercise &&
            this.cursor.generation===scope.generation) return;
        this.reset();
        if (scope) this.sync();
      });
    });
    effect(cleanup => {
      const current = this.status.value();
      if (!current || this.connection()!=='online' || (current.clock_state!=='running' && !this.followsFeed(current))) return;
      const boundary = current.clock_state==='running'?this.transition():null;
      const start = this.status.checked()?.valueOf() ?? Date.now();
      const clockTimer = setInterval(() => this.wall.set(Date.now()),1000);
      const delay = boundary ? Date.parse(boundary) - Date.parse(current.clock_xt) : NaN;
      const timer = Number.isFinite(delay) && delay>=0 && delay<2_147_000_000
        ? setTimeout(() => {this.transition.set(null); this.refresh();},Math.max(5,delay+start-Date.now()+5)) : undefined;
      cleanup(() => {clearInterval(clockTimer); clearTimeout(timer);});
    });
    this.session.accessLost.pipe(takeUntilDestroyed()).subscribe(() => this.reset());
    this.destroy.onDestroy(() => this.reset());
  }

  private stop() {
    ++this.round;
    clearTimeout(this.retryTimer);
    clearTimeout(this.flushTimer);
    this.flushTimer = undefined;
    this.clockTransition = false;
    this.source?.close();
    this.source = undefined;
  }

  private reset() {
    this.stop();
    this.cursor = undefined;
    this.owner = -1;
    this.status.clear();
    this.lastEvent.set(null);
    this.transition.set(null);
    this.connection.set('connecting');
    this.attempt = 0;
  }

  refresh() {
    if (!this.session.scope()) return;
    if (this.connection() !== 'online' || !this.cursor) { this.sync(); return; }
    this.read(this.round,false);
    this.changed.update(v=>v+1);
  }

  sync() {
    if (!this.session.scope()) return;
    this.stop();
    this.owner=this.session.revision;
    if (this.cursor) this.connection.set('resync');
    this.read(this.round,true);
  }

  private retry(round:number) {
    if (round!==this.round || !this.session.scope()) return;
    this.stop();
    this.connection.set('retrying');
    this.retryTimer = setTimeout(() => this.sync(), Math.min(10_000,500*2**Math.min(5,this.attempt++)));
  }

  private read(round:number, connect:boolean) {
    const current=()=>round===this.round && this.owner===this.session.revision;
    this.status.load(this.api.status().pipe(
      timeout(9500),
      filter(current),
      map(value => {
        if (this.cursor && value.seq < this.cursor.seq) throw new Error('Snapshot is behind the confirmed sequence.');
        return value;
      }),
      tap(value => {
        if (round !== this.round) return;
        this.wall.set(Date.now());
        if (connect) {
          this.cursor = new StreamCursor(value.id,value.generation,value.seq);
          this.lastEvent.set(null);
          this.changed.update(n=>n+1);
          this.listen(round,this.cursor);
        }
      }),
      catchError((error:unknown) => {
        if (!current()) return EMPTY;
        if (error instanceof HttpErrorResponse && [401,403,404].includes(error.status)) {
          if (error.status===404) this.session.invalidateScope();
        } else this.retry(round);
        return throwError(()=>error);
      }),
    ));
  }

  private listen(round:number, cursor:StreamCursor) {
    const query = new URLSearchParams({generation:cursor.generation,after:String(cursor.seq)});
    const events = new EventSource(exerciseUrl(cursor.exercise)+'/stream?'+query.toString());
    this.source = events;
    // The guard may have switched scopes before Angular runs the teardown effect.
    const current=()=>round===this.round && cursor===this.cursor && this.owner===this.session.revision;
    events.onopen = () => {
      if (!current()) return;
      this.connection.set('online');
      this.attempt = 0;
    };
    events.onerror = () => { if (current()) this.retry(round); };
    events.addEventListener('revoked',() => {
      if (current()) this.session.clear();
    });
    events.onmessage = event => {
      if (!current()) return;
      let packet:Update;
      try { packet=JSON.parse(event.data); } catch {this.sync();return;}
      switch (cursor.admit(packet)) {
        case 'duplicate': return;
        case 'resync': this.sync(); return;
        case 'replaced':
          this.session.invalidateScope();
          window.location.replace('/dt/exercises');
          return;
        case 'accept':
          this.lastEvent.set({topic:packet.topic,objectId:packet.object_id});
          if (packet.topic==='freshness') this.clockTransition = true;
          // Coalesce a committed burst. Never replay a queued callback after a resnapshot.
          if (!this.flushTimer) this.flushTimer = setTimeout(() => {
            this.flushTimer = undefined;
            const clockChanged = this.clockTransition;
            this.clockTransition = false;
            if (!current()) return;
            // A command's own GET can finish before its SSE acknowledgement.
            // Re-reading that exact state disables focused controls mid-keypress.
            // Still notify directory and evidence views. Time-only expiries have
            // no new sequence and always need a fresh status read.
            const status = this.status.value();
            if (!clockChanged && this.status.state()==='ready' && status &&
                status.generation===cursor.generation && status.id===cursor.exercise && status.seq>=cursor.seq) {
              this.changed.update(n=>n+1);
            } else this.refresh();
          },35);
      }
    };
  }
}
