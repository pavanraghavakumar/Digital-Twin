import { HttpClient } from '@angular/common/http';
import { Injectable, effect, inject, signal, untracked } from '@angular/core';
import { EMPTY, Observable, Subject, defer, expand, map, reduce, timeout } from 'rxjs';
import type { GetInformationSnapshotResponse, ListInformationSourcesResponse } from '../../core/openapi';
import { InvalidPayload } from '../../core/identity';
import { exerciseUrl, Query, writeOptions } from '../api';
import { View, Workspace } from '../planning/state';
import { verifiedSnapshot } from './projection';
export { statuses } from './projection';

export interface Stamp {generation:string;seq:number;data_origin?:string;server_at:string}
type Page<T> = Stamp & {items:T[];next_cursor:string|null};
export function operational<T extends Stamp>(payload:T,generation:string) {
  if (payload?.data_origin!=='operational' || payload.generation!==generation ||
      !Number.isSafeInteger(payload.seq) || payload.seq<0 || !Number.isFinite(Date.parse(payload.server_at))) {
    throw new InvalidPayload();
  }
  return payload;
}

export function params(input:Record<string,string|number|null|undefined>):Query {
  return Object.fromEntries(Object.entries(input).filter(([,v])=>v!=null && v!=='').map(([k,v])=>[k,String(v)]));
}

/** Never send an operational message through the synthetic response adapter. */
@Injectable()
export class InformationApi {
  readonly ws=new Workspace();
  readonly scope=this.ws.scope;
  readonly url=exerciseUrl(this.scope.exercise)+'/information';
  // Deliver every event to the interested views, even when the browser batches
  // several notifications into one render. Each view coalesces its own reads.
  private readonly notifications=new Subject<Change|undefined>();
  readonly changes=this.notifications.asObservable();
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
  changed(event?:Change){
    if(this.active())untracked(()=>this.notifications.next(event));
  }
}

/** Schedule at most one trailing read if another event arrives during a read. */
export class LiveView<T> extends View<T> {
  private pending=false;
  override clear(){this.pending=false;super.clear();}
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
  sources?:ListInformationSourcesResponse;
}
// The stream may carry a small, complete source directory for this reader.
// Old servers and large directories still use the ordinary paginated read.
export function validDirectory(event:Change){
  const data=event.sources;
  if(!data)return false;
  operational(data,event.generation);
  const items=data.items;
  return data.seq===event.seq && data.next_cursor===null && Array.isArray(items) &&
    items.length===data.total && items.length>0 && items.length<=25 &&
    items.every(s=>s && [s.id,s.actor_id,s.created_by,s.code,s.name].every(v=>typeof v==='string' && v.length>0) &&
      Number.isFinite(Date.parse(s.created_at)) && ['operator_v1','business_v1'].includes(s.adapter) &&
      Number.isSafeInteger(s.version) && s.version>0 && typeof s.enabled==='boolean' &&
      typeof s.writable==='boolean' && (!s.writable || s.enabled) &&
      Number.isInteger(s.trust) && s.trust!>=0 && s.trust!<=100 &&
      Number.isInteger(s.interval_minutes) && s.interval_minutes!>=1 && s.interval_minutes!<=525600) &&
    new Set(items.map(s=>s.id)).size===items.length && new Set(items.map(s=>s.code)).size===items.length;
}
export function reconcile(event:Change,scope:{exercise:string;generation:string},after:number) {
  operational(event,scope.generation);
  if(event.scope_id!==scope.exercise || !Number.isSafeInteger(event.predecessor) || event.predecessor<0 ||
     (event.record_ids!==undefined && (!Array.isArray(event.record_ids) ||
       event.record_ids.some(id=>typeof id!=='string'||!id))))return 'resync';
  if(event.topic==='freshness') return event.seq===after ? 'refresh':'resync';
  if(!['information.source.registered','information.source.updated','information.field.resolved','information.mapping.updated',
       'information.reports.received'].includes(event.topic))return 'resync';
  if(event.seq<=after) return 'duplicate';
  return event.predecessor===after ? 'refresh':'resync';
}

/** A speculative cursor lives only on this connection. Reconnect from the last rendered snapshot. */
export class InformationChannel {
  readonly state=signal<'connecting'|'live'|'reconnecting'|'polling'|'replay'|'resync'|'closed'>('connecting');
  private stream?:EventSource;
  private attempt=0;
  private timer?:ReturnType<typeof setTimeout>;
  private opening?:ReturnType<typeof setTimeout>;
  private cursor=0;
  constructor(private api:InformationApi,private applied:()=>number|null,private refresh:(event?:Change)=>void) {
    // Offline mode can leave a previously opened EventSource reporting OPEN.
    // Retire its callbacks immediately and read the current snapshot on return.
    const disconnected=()=>{
      if(this.stream)this.retry();
    };
    const connected=()=>{
      if(!this.timer || !this.api.active())return;
      this.close('resync');
      this.refresh();
    };
    window.addEventListener('offline',disconnected);
    window.addEventListener('online',connected);
    api.ws.destroy.onDestroy(()=>{
      window.removeEventListener('offline',disconnected);
      window.removeEventListener('online',connected);
      this.close();
    });
  }
  close(state:'closed'|'replay'|'resync'|'polling'|'reconnecting'='closed') {
    const stream=this.stream;
    this.stream=undefined;
    stream?.close();
    clearTimeout(this.timer);
    clearTimeout(this.opening);
    this.timer=undefined;
    this.state.set(state);
  }
  retry(poll=false){
    if(this.timer || !this.api.active())return;
    this.close(poll?'polling':'reconnecting');
    const delay=poll?2000:Math.min(15000,500*2**Math.min(5,this.attempt++));
    this.timer=setTimeout(()=>{
      this.timer=undefined;
      // Wait for a successful read before reconnecting. Its seq is the
      // applied cursor, even if a packet arrived just before disconnection.
      if(this.api.active())this.refresh();
    },delay);
  }
  start() {
    const after=this.applied();
    if(!this.api.active() || after==null || this.stream || this.timer) return;
    this.cursor=after;
    this.state.set('connecting');
    const scope=this.api.scope;
    const query=new URLSearchParams({generation:scope.generation,after:String(after)});
    let source:EventSource;
    try{source=this.stream=new EventSource(this.api.url+'/stream?'+query);}
    catch{this.retry(true);return;}
    const valid=()=>this.stream===source && this.api.active();
    this.opening=setTimeout(()=>{if(valid())this.retry();},10000);
    const recover=()=>{
      if(!valid())return;
      this.close('resync');
      this.refresh();
    };
    source.onopen=()=>{if(valid()){clearTimeout(this.opening);this.state.set('live');this.attempt=0;}};
    source.onmessage=event=>{
      if(!valid())return;
      try {
        const change:Change=JSON.parse(event.data);
        const decision=reconcile(change,scope,this.cursor);
        if(decision==='resync'){recover();return;}
        if(decision==='duplicate')return;
        if(change.sources && (!change.topic.startsWith('information.source.') || !validDirectory(change))){
          recover();return;
        }
        if(change.snapshot){
          const snapshot=operational(change.snapshot,scope.generation);
          if(snapshot.seq!==change.seq){recover();return;}
          // Never advance the cursor or notify sibling views on a malformed
          // projection. Recovery reauthorises and reads a consistent picture.
          verifiedSnapshot(snapshot,null);
        }
        this.cursor=change.seq;
        this.refresh(change);
      } catch {recover();}
    };
    source.addEventListener('revoked',()=>{
      if(!valid())return;
      this.close();
      // Both streams report revocation. Whichever wins must clear the same
      // session and let the shell choose the sign-in route. A generation
      // change is a resync, handled separately in onmessage.
      this.api.ws.api.store.clear();
    });
    source.onerror=()=>{if(valid())this.retry();};
  }
}
