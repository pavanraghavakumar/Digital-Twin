import { Component, DestroyRef, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { MatDialog } from '@angular/material/dialog';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Problem, ProblemHandler, Snapshot } from '../core/api';
import { AuthService } from '../core/session';
import { DtExerciseService, ExerciseStatus, Feed, LabelPipe, Target, XtPipe } from '../dt/api';
import { ProblemPanelComponent } from './primitives';
import { confirmTarget } from './confirm';
import { LoadStatusComponent } from '../admin/results';

export function contactLost(state:string, last:string|null, since:number, now:number) {
  if (!['running','pausing','awaiting_confirmation'].includes(state)) return false;
  const time = last ? Date.parse(last) : since;
  return now-time >= 10_000;
}

@Component({
  selector:'app-feed-control',imports:[LabelPipe,XtPipe,ProblemPanelComponent,LoadStatusComponent],
  templateUrl:'./feed-control.html',
  styles:`
    .feed-progress{display:flex;flex-wrap:wrap;align-items:center;gap:6px 12px}
    .feed-toggle{min-width:6rem}
    .feed-line.muted strong{color:var(--ink);font-variant-numeric:tabular-nums}
  `,
})
export class FeedControlComponent {
  readonly target = input.required<Target & {status:string;clock_state?:string}>();
  readonly snapshot = input<ExerciseStatus['feed'] | null>(null);
  readonly management = input(false);
  readonly available = input(true);
  readonly refreshingOnline = input(false);
  readonly updated = output<void>();
  private readonly api = inject(DtExerciseService);
  private readonly auth = inject(AuthService);
  private readonly errors = inject(ProblemHandler);
  private readonly dialogs = inject(MatDialog);
  private readonly destroy = inject(DestroyRef);
  readonly current = new Snapshot<Feed>(this.errors);
  private readonly receipt=signal<{exercise:string;session:number;value:Feed}|null>(null);
  readonly command=signal<'start'|'pause'|'pause-points'|'speed'|null>(null);
  readonly feed = computed(() => {
    const feed=this.management() ? this.current.value() : this.snapshot();
    const target=this.target();
    if (!feed || feed.generation!==target.generation) return null;
    if (this.management()) {
      if(!this.auth.allowed('dt.feed.control'))return null;
    } else {
      const scope=this.auth.store.scope();
      if(scope?.exercise!==target.id || scope.generation!==target.generation)return null;
    }
    // A command can finish before the previous status GET. Prefer its confirmed
    // version until the stream catches up. A later batch must always win.
    const accepted=this.receipt();
    return accepted?.exercise===target.id && accepted.session===this.auth.store.revision &&
      accepted.value.generation===feed.generation && accepted.value.version>feed.version
      ?accepted.value:feed;
  });
  readonly started=computed(()=>{
    const f=this.feed();
    return !!f && (f.batch_no>0 || !!f.last_contact_at || !!f.pending_id || !!f.last_confirmed_at);
  });
  readonly manualClock=computed(()=>this.target().clock_state==='running');
  readonly actionLabel=computed(()=>{
    const state=this.feed()?.state;
    if(this.command()==='start')return this.started() || state==='blocked'?'Resuming…':'Starting…';
    if(this.command()==='pause' || state==='pausing')return 'Pausing…';
    if(state==='paused')return this.started()?'Resume':'Start';
    if(state==='blocked')return 'Resume after repair';
    return 'Pause';
  });
  readonly busy = signal(false);
  readonly error = signal<Problem|null>(null);
  private readonly now = signal(Date.now());
  private readonly since = signal(Date.now());
  readonly lost = computed(() => {
    const f = this.feed();
    return f && (f.not_responding || contactLost(f.state,f.last_contact_at,this.since(),this.now()));
  });
  readonly disabled = computed(() => this.busy() || !this.available() ||
    (this.management() && !['ready','refreshing'].includes(this.current.state())));
  readonly allowed = computed(() => this.can('dt.feed.control'));
  readonly canReset = computed(() => this.can('dt.exercise.reset'));
  private can(permission:string) {
    if (this.management()) return this.auth.allowed(permission);
    const scope = this.auth.store.scope();
    const target = this.target();
    return !!scope && scope.exercise===target.id && scope.generation===target.generation && scope.permissions.includes(permission);
  }

  constructor() {
    const identity = computed(() => this.target().id + '/' + this.target().generation);
    effect(cleanup => {
      identity();
      if (!this.management()) return;
      untracked(() => {this.current.clear(); this.refresh();});
      const timer = setInterval(() => {if (!this.busy() && !this.current.busy()) this.refresh();},3000);
      cleanup(() => clearInterval(timer));
    });
    const phase = computed(() => this.feed()?.state);
    effect(cleanup => {
      const state = phase();
      this.since.set(Date.now());
      this.now.set(Date.now());
      if (!state || !['running','pausing','awaiting_confirmation'].includes(state)) return;
      const timer = setInterval(() => this.now.set(Date.now()),1000);
      cleanup(() => clearInterval(timer));
    });
    this.destroy.onDestroy(() => this.current.clear());
  }

  refresh() {
    if (this.management()) this.current.load(this.api.getFeed(this.target()));
    else this.updated.emit();
  }

  readonly speeds = [1,2,4] as const;
  blockRepeat(event:KeyboardEvent){
    if(event.repeat && (event.key==='Enter' || event.key===' '))event.preventDefault();
  }
  toggle(event:MouseEvent){
    if(event.detail>1)return;
    const state=this.feed()?.state;
    this.control(state==='paused'||state==='blocked'?'start':'pause');
  }
  control(action:'start'|'pause'|'pause-points'|'speed', speed?:1|2|4) {
    const feed = this.feed();
    if (!this.allowed() || !feed || this.disabled() || this.target().status!=='open' ||
        feed.generation!==this.target().generation) return;
    if (action==='start' && (this.manualClock() || !['paused','blocked'].includes(feed.state))) return;
    if (action==='pause' && !['running','awaiting_confirmation'].includes(feed.state)) return;
    if (action==='speed' && (!speed || !this.speeds.includes(speed) || speed===feed.speed)) return;
    this.error.set(null);
    const {id,generation}=this.target(),session=this.auth.store.revision;
    const sameTarget=()=>this.target().id===id && this.target().generation===generation &&
      this.auth.store.revision===session && this.allowed();
    this.command.set(action);
    this.busy.set(true);
    const body = action==='speed' ? {speed:speed!} : action==='pause-points' ? {enabled:!feed.pause_points_on} : undefined;
    this.api.feed(this.target(),feed.version,action,body).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: value => {
        if(sameTarget())this.receipt.set({exercise:id,session,value});
        this.command.set(null);
        this.busy.set(false);
        if(sameTarget())this.refresh();
      },
      error: (err:unknown) => {
        this.command.set(null);
        this.busy.set(false);
        if(!sameTarget())return;
        this.error.set(this.errors.explain(err));
        this.refresh();
      },
    });
  }

  reset() {
    if (this.disabled() || !this.canReset()) return;
    const target = this.target();
    const management = this.management();
    const current = computed(() => {
      const next = this.target();
      // A new SSE event may start a background read while the confirmation
      // closes. Only an existing online snapshot can proceed to the directory
      // recheck. Feed commands and new dialogs still require a ready status.
      const checking = !management && this.refreshingOnline() && !this.busy();
      return (!this.disabled() || checking) && !!this.feed() && this.canReset() &&
        this.management()===management && next.generation===target.generation &&
        next.id===target.id && next.name===target.name && next.version===target.version &&
        next.status===target.status;
    });
    confirmTarget(this.dialogs,{title:'Reset ' + target.name + '?', action:'Reset this exercise', current,
      detail:'Archive and verify generation ' + target.generation + '. Activate the starting package with its feed paused. Other exercises continue.'})
      .pipe(takeUntilDestroyed(this.destroy)).subscribe(confirmed => {
        if (!confirmed) return;
        if (!current()) {
          this.error.set(this.errors.explain(new HttpErrorResponse({status:409,error:{code:'TARGET_CHANGED'}})));
          return;
        }
        this.busy.set(true);
        this.error.set(null);
        this.api.reset(target,management).pipe(takeUntilDestroyed(this.destroy)).subscribe({
          next: () => window.location.replace(management ? '/admin/settings/scenarios' : '/dt/exercises'),
          error: (err:unknown) => {this.busy.set(false); this.error.set(this.errors.explain(err)); this.updated.emit();},
        });
      });
  }
}
