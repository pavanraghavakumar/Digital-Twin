import { HttpClient } from '@angular/common/http';
import { Injectable, effect, inject, signal, untracked } from '@angular/core';
import { EMPTY, Observable, defer, expand, map, reduce, timeout } from 'rxjs';
import type { GetInformationSnapshotResponse } from '../../core/openapi';
import { InvalidPayload } from '../../core/identity';
import { exerciseUrl, Query, writeOptions } from '../api';
import { View, Workspace } from '../planning/state';

export interface Stamp {generation:string;seq:number;data_origin?:string;server_at:string}
type Page<T> = Stamp & {items:T[];next_cursor:string|null};
export function operational<T extends Stamp>(payload:T,generation:string) {
  if (payload?.data_origin!=='operational' || payload.generation!==generation ||
      !Number.isSafeInteger(payload.seq) || payload.seq<0 || !Number.isFinite(Date.parse(payload.server_at))) {
    throw new InvalidPayload();
  }
  return payload;
}

export const statuses=['available','limited','unavailable','unknown'] as const;
export function params(input:Record<string,string|number|null|undefined>):Query {
  return Object.fromEntries(Object.entries(input).filter(([,v])=>v!=null && v!=='').map(([k,v])=>[k,String(v)]));
}

/** Never send an operational message through the synthetic response adapter. */
@Injectable()
export class InformationApi {
  readonly ws=new Workspace();
  readonly scope=this.ws.scope;
  readonly url=exerciseUrl(this.scope.exercise)+'/information';
  readonly refresh=signal(0);
  readonly canManage=()=>this.ws.can('dt.baseline.create');
  readonly canWrite=()=>this.ws.can('dt.report.ingest');
  readonly canResolve=()=>this.ws.can('dt.assumption.record');
  private readonly revision=this.ws.api.store.revision;
  private readonly http=inject(HttpClient);
  active() {return this.revision===this.ws.api.store.revision && this.ws.can('dt.exercise.read');}
  private accept<T extends Stamp>(request:Observable<T>) {
    return defer(()=>this.active() ? request : EMPTY).pipe(timeout(15000),map(data=>{
      if (!this.active()) throw new InvalidPayload();
      return operational(data,this.scope.generation);
    }));
  }
  read<T extends Stamp>(path:string,query:Query={}) {
    return this.accept(this.http.get<T>(this.url+path,{params:query,headers:{'X-Generation':this.scope.generation}}));
  }
  pages<T>(path:string) {
    const seen=new Set<string>();
    const read=(cursor?:string)=>this.read<Page<T>>(path,params({cursor,limit:200}));
    return read().pipe(expand(page=>{
      if (!page.next_cursor) return EMPTY;
      if (seen.has(page.next_cursor)) throw new InvalidPayload();
      seen.add(page.next_cursor);
      return read(page.next_cursor);
    }),reduce((all,page)=>all.concat(page.items),[] as T[]));
  }
  write<T extends Stamp>(path:string,body:unknown,version?:number,method='POST') {
    return this.accept(this.http.request<T>(method,this.url+path,{body,...writeOptions(this.scope.generation,version)}));
  }
  last?:Change;
  changed(event?:Change){this.last=event;this.refresh.update(n=>n+1);}
}

/** Schedule at most one trailing read if another event arrives during a read. */
export class LiveView<T> extends View<T> {
  private pending=false;
  constructor(request:()=>Observable<T>,identity:()=>string=()=>'') {
    super(request,identity);
    effect(()=>{
      if(!this.busy() && this.pending) {
        this.pending=false;
        untracked(()=>this.refresh());
      }
    });
  }
  reconcile() {
    if(this.busy())this.pending=true;
    else this.refresh();
  }
}

export interface Change extends Stamp {
  scope_id:string;topic:string;predecessor:number;record_ids?:string[];snapshot?:GetInformationSnapshotResponse;
}
export function reconcile(event:Change,scope:{exercise:string;generation:string},after:number) {
  operational(event,scope.generation);
  if(event.scope_id!==scope.exercise || event.topic==='resync' || !Number.isSafeInteger(event.predecessor)) return 'resync';
  if(event.topic==='freshness') return event.seq===after ? 'refresh':'resync';
  if(event.seq<=after) return 'duplicate';
  return event.predecessor===after ? 'refresh':'resync';
}

/** A speculative cursor lives only on this connection. Reconnect from the last rendered snapshot. */
export class InformationChannel {
  readonly state=signal<'connecting'|'live'|'reconnecting'|'replay'|'resync'|'closed'>('connecting');
  private stream?:EventSource;
  private attempt=0;
  private timer?:ReturnType<typeof setTimeout>;
  private cursor=0;
  constructor(private api:InformationApi,private applied:()=>number|null,private refresh:(event?:Change)=>void) {
    api.ws.destroy.onDestroy(()=>this.close());
  }
  close(state:'closed'|'replay'|'resync'='closed') {
    this.stream?.close();
    this.stream=undefined;
    clearTimeout(this.timer);
    this.timer=undefined;
    this.state.set(state);
  }
  start() {
    const after=this.applied();
    if(!this.api.active() || after==null || this.stream || this.timer) return;
    this.cursor=after;
    this.state.set('connecting');
    const scope=this.api.scope;
    const query=new URLSearchParams({generation:scope.generation,after:String(after)});
    const source=this.stream=new EventSource(this.api.url+'/stream?'+query);
    const valid=()=>this.stream===source && this.api.active();
    const recover=()=>{
      if(!valid())return;
      this.close('resync');
      this.refresh();
    };
    source.onopen=()=>{if(valid()){this.state.set('live');this.attempt=0;}};
    source.onmessage=event=>{
      if(!valid())return;
      try {
        const change:Change=JSON.parse(event.data);
        const decision=reconcile(change,scope,this.cursor);
        if(decision==='resync'){recover();return;}
        if(decision==='duplicate')return;
        if(change.snapshot)operational(change.snapshot,scope.generation);
        this.cursor=change.seq;
        this.refresh(change);
      } catch {recover();}
    };
    source.addEventListener('revoked',()=>{
      if(!valid())return;
      this.close();
      this.api.ws.api.store.invalidateScope();
      void this.api.ws.router.navigateByUrl('/dt/exercises');
    });
    source.onerror=()=>{
      if(!valid())return;
      this.close();
      this.state.set('reconnecting');
      this.timer=setTimeout(()=>{
        this.timer=undefined;
        if(this.api.active()){this.refresh();this.start();}
      },Math.min(15000,500*2**this.attempt++));
    };
  }
}
