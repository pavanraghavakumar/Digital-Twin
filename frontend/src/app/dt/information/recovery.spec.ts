import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiHeaders } from '../../core/api';
import type { GetInformationSnapshotResponse, Source } from '../../core/openapi';
import { SessionStore } from '../../core/session';
import { EvidenceComponent } from './evidence';
import { InformationPageComponent, verifiedSnapshot } from './information';
import { IntakeComponent } from './intake';

class Transport extends EventTarget {
  static current:Transport;
  closed=false;
  onopen?:()=>void;
  onmessage?:(event:{data:string})=>void;
  onerror?:()=>void;
  constructor(readonly url:string){super();Transport.current=this;}
  close(){this.closed=true;}
  receive(value:unknown){this.onmessage?.({data:JSON.stringify(value)});}
}

const at='2026-12-26T08:00:00Z';
const stamp=(seq:number)=>({seq,data_origin:'operational' as const,generation:'g',server_at:at,operation_id:'op'});
const point=(id:string,area:string,seq:number)=>({
  id,business_key:id,name:id,seq,area,status:'available' as const,freshness:'current' as const,
  has_conflict:false,fields:[],version:seq,x_m:10,y_m:4,received_at:at,
});
const snapshot=(seq:number,area='A'):GetInformationSnapshotResponse=>({
  ...stamp(seq),items:[point('first','A',seq),point('selected',area,seq)],total:2,areas:[],
  counts:{available:2},conflicts:0,stale:0,as_of_seq:seq,as_of_at:at,replay:false,next_transition_at:null,next_cursor:null,
});
const change=(seq:number,ids:string[]=[],topic='information.reports.received')=>({
  ...stamp(seq),scope_id:'x',predecessor:seq-1,topic,record_ids:ids,
});
const source:Source={id:'s',code:'OFFICE',name:'Office',adapter:'operator_v1',enabled:true,writable:true,
  version:1,actor_id:'u',created_by:'u',created_at:at,interval_minutes:10,trust:80};
const sources={...stamp(1),items:[source],total:1,next_cursor:null};

describe('operational updates in a scoped session',()=>{
  let http:HttpTestingController,store:SessionStore,fixture:ComponentFixture<InformationPageComponent>;
  let page:InformationPageComponent;
  const request=(suffix:string)=>http.expectOne(req=>req.url.endsWith('/information/'+suffix));
  function render(){
    fixture.detectChanges();
    TestBed.tick();
  }
  function begin(){
    fixture=TestBed.createComponent(InformationPageComponent);
    page=fixture.componentInstance;
    render();
    request('sources').flush(sources);
    return request('snapshot');
  }
  function online(){
    begin().flush(snapshot(1));render();
    Transport.current.onopen?.();
    return Transport.current;
  }
  beforeEach(()=>{
    vi.useFakeTimers();
    vi.stubGlobal('EventSource',Transport);
    TestBed.configureTestingModule({providers:[
      provideRouter([]),provideHttpClient(withInterceptors([apiHeaders])),provideHttpClientTesting(),
    ]});
    http=TestBed.inject(HttpTestingController);
    store=TestBed.inject(SessionStore);
    store.establish({actor:'u',csrf:'test-token',expiresAt:Date.now()+120000,permissions:[],grants:[{
      exercise:'x',generation:'g',version:'1',permissions:['dt.exercise.read','dt.report.ingest','dt.assumption.record'],
      options:[],decisions:[],links:{},
    }]});
    store.select('x','g');
  });
  afterEach(()=>{
    fixture?.destroy();
    vi.useRealTimers();vi.unstubAllGlobals();
    http.verify({ignoreCancelled:true});
  });

  it('keeps a closed directory lightweight but preserves the open form and selected source across toggles',async()=>{
    online();
    const root:HTMLElement=fixture.nativeElement;
    const [directory,intake]=Array.from(root.querySelectorAll<HTMLDetailsElement>('app-info-intake details'));
    const toggle=(panel:HTMLDetailsElement,open:boolean)=>{
      panel.open=open;panel.dispatchEvent(new Event('toggle'));render();
    };
    expect(directory!.querySelector('[data-source]')).toBeNull();
    expect(intake!.querySelector('form')).toBeNull();
    toggle(directory!,true);
    expect(directory!.querySelector('[data-source]')).not.toBeNull();
    toggle(intake!,true);
    // NgForm registers a newly mounted NgModel in the next microtask.
    await fixture.whenStable();
    const select=intake!.querySelector<HTMLSelectElement>('select[name=source]')!;
    expect(select.options).toHaveLength(2);
    select.value=source.id;select.dispatchEvent(new Event('change'));render();
    toggle(intake!,false);toggle(intake!,true);
    expect(intake!.querySelector('select[name=source]')).toBe(select);
    expect(fixture.debugElement.query(By.directive(IntakeComponent)).componentInstance.author()).toBe(source.id);
  });

  it('applies an authorised directory without a second fetch and never rolls back a newer source',()=>{
    const stream=online();
    const intake:IntakeComponent=fixture.debugElement.query(By.directive(IntakeComponent)).componentInstance;
    const disabled={...source,version:2,enabled:false,writable:false};
    const give=(seq:number,item:Source)=>stream.receive({...change(seq,[],'information.source.updated'),
      snapshot:snapshot(seq),sources:{...sources,seq,items:[item]}});
    give(2,disabled);
    expect(intake.sources.value()).toEqual([disabled]);
    http.expectNone(r=>r.url.endsWith('/sources'));
    give(3,source);
    expect(intake.sources.value()).toEqual([disabled]);
    request('sources').flush({...sources,seq:3,items:[disabled]});render();
    give(4,{...source,version:3,actor_id:'another-user'});
    expect(intake.sources.value()).toEqual([disabled]);
    request('sources').flush({...sources,seq:4,items:[disabled]});render();
    give(5,{...source,version:4});
    expect(intake.sources.value()?.[0]?.version).toBe(4);
    http.expectNone(r=>r.url.endsWith('/sources'));
  });

  it('discards a cross-generation source projection and reconnects through authorised reads',()=>{
    const stream=online();
    stream.receive({...change(2,[],'information.source.registered'),snapshot:snapshot(2),
      sources:{...sources,seq:2,generation:'foreign'}});
    expect(stream.closed).toBe(true);
    expect(page.view.value()?.seq).toBe(1);
    request('sources').flush(sources);
    request('snapshot').flush(snapshot(2));render();
    expect(Transport.current).not.toBe(stream);
  });

  it('resynchronises every view before applying a packet with contradictory row and summary states',()=>{
    const stream=online();
    const root:HTMLElement=fixture.nativeElement;
    const row=root.querySelector<HTMLButtonElement>('.record-row[data-key="first"]')!;
    row.focus();
    const bad=snapshot(2);
    bad.items[0]={...bad.items[0]!,status:'unavailable'};
    stream.receive({...change(2,['first']),snapshot:bad});
    expect(stream.closed).toBe(true);
    expect(page.channel.state()).toBe('resync');
    expect(page.view.value()?.seq).toBe(1);
    expect(row.dataset['status']).toBe('available');
    expect(root.querySelector('.map-point[data-key="first"]')?.getAttribute('data-status')).toBe('available');
    request('sources').flush({...sources,seq:2});
    request('snapshot').flush({...bad,counts:{available:1,unavailable:1}});render();
    expect(Transport.current.url).toContain('after=2');
    expect(row.dataset['status']).toBe('unavailable');
    expect(document.activeElement).toBe(row);
  });

  it('keeps a newer receipt and its freshness state when a refresh returns older information',()=>{
    const fresh={...snapshot(3),as_of_at:'2026-12-26T08:00:02Z',server_at:'2026-12-26T08:00:02Z',stale:1};
    fresh.items[0]={...fresh.items[0]!,freshness:'stale'};
    begin().flush(fresh);render();
    for(const older of [snapshot(2),snapshot(3)]){
      const stream=Transport.current;
      stream.onopen?.();
      page.refresh();
      request('snapshot').flush(older);render();
      expect(stream.closed).toBe(true);
      expect(page.view.state()).toBe('stale');
      expect(page.view.value()).toEqual(fresh);
      expect(page.view.problem()?.code).toBe('INVALID_RESPONSE');
      vi.advanceTimersByTime(500);
      request('sources').flush({...sources,seq:3});
      request('snapshot').flush(fresh);render();
      expect(Transport.current.url).toContain('after=3');
      expect(page.view.state()).toBe('ready');
    }
  });

  it('renders a complete packet immediately, cancels older reads and follows a transferred selection',()=>{
    const stream=online();
    page.choose(page.rows()[1]!);
    page.refresh();
    const slow=request('snapshot');
    stream.receive({...change(2,['selected']),snapshot:snapshot(2,'B')});
    expect(slow.cancelled).toBe(true);
    expect(page.mapArea()).toBe('B');
    expect(page.points().map(p=>p.row.id)).toEqual(['selected']);
    expect(page.view.value()?.seq).toBe(2);
    stream.receive(change(2));
    http.expectNone(r=>r.url.endsWith('/snapshot'));
    page.review(1.5);
    expect(page.replay()).toBeNull();
    page.review(1);
    expect(stream.closed).toBe(true);
    stream.receive({...change(3),snapshot:snapshot(3)});
    render();
    const replay=request('snapshot');
    expect(replay.request.params.get('as_of_seq')).toBe('1');
    replay.flush({...snapshot(1),seq:3,replay:true});render();
    expect(page.view.value()?.as_of_seq).toBe(1);
    expect(page.channel.state()).toBe('replay');
  });

  it('updates the row and marker in the same render and retains keyboard focus',()=>{
    const stream=online();
    const root:HTMLElement=fixture.nativeElement;
    const button=root.querySelector<HTMLButtonElement>('.record-row[data-key="first"]')!;
    button.focus();
    const update=snapshot(2);
    update.items[0]={...update.items[0]!,status:'limited'};
    update.counts={available:1,limited:1};
    stream.receive({...change(2,['first']),snapshot:update});
    fixture.detectChanges();
    expect(document.activeElement).toBe(button);
    expect(button.dataset['status']).toBe('limited');
    expect(root.querySelector('.map-point[data-key="first"]')?.getAttribute('data-status')).toBe('limited');
    expect(root.querySelector('.info-summary [data-status="limited"] strong')?.textContent).toBe('1');
    http.expectNone(r=>r.url.endsWith('/snapshot'));
  });

  it('commits each accepted compact projection before the stream callback returns, without a scheduled tick',()=>{
    const stream=online();
    const root:HTMLElement=fixture.nativeElement;
    const row=root.querySelector<HTMLButtonElement>('.record-row[data-key="first"]')!;
    row.focus();
    for(const seq of [2,3,4]){
      const update=snapshot(seq),status=seq%2?'available':'limited';
      update.items[0]={...update.items[0]!,status};
      if(status==='limited')update.counts={available:1,limited:1};
      stream.receive({...change(seq,['first']),snapshot:update});
      // No fixture.detectChanges(), timer or animation frame between delivery
      // and these assertions. Both views must belong to the same receipt.
      const container=root.querySelector('[data-information-seq="'+seq+'"]')!;
      expect(container.querySelector('.record-row[data-key="first"]')).toBe(row);
      expect(row.dataset['status']).toBe(status);
      expect(container.querySelector('.map-point[data-key="first"]')?.getAttribute('data-status')).toBe(status);
      expect(document.activeElement).toBe(row);
    }
    http.expectNone(r=>r.url.endsWith('/snapshot'));
    page.search='selected';page.apply();render();
    const filtered=request('snapshot');
    stream.receive({...change(5,['first']),snapshot:snapshot(5)});
    expect(root.querySelector('[data-information-seq="5"]')).toBeNull();
    const result={...snapshot(5),items:[point('selected','A',5)],total:1,counts:{available:1}};
    filtered.flush(result);render();
    request('snapshot').flush(result);render();
    expect(root.querySelector('.record-row[data-key="first"]')).toBeNull();
    expect(root.querySelector('.record-row[data-key="selected"]')).not.toBeNull();
  });

  it('scrolls a complete 25-row packet and switches to virtual rendering on the next larger list',()=>{
    const stream=online();
    const items=Array.from({length:25},(_,i)=>point(String(i),'A',2));
    stream.receive({...change(2),snapshot:{...snapshot(2),items,total:25,counts:{available:25}}});
    render();
    const root:HTMLElement=fixture.nativeElement;
    expect(root.querySelectorAll('.record-row')).toHaveLength(25);
    page.choose(page.rows()[20]!,true);
    expect(page.compactList()?.nativeElement.scrollTop).toBe(20*72);
    page.first();
    expect(page.compactList()?.nativeElement.scrollTop).toBe(0);
    stream.receive(change(3));
    request('snapshot').flush({...snapshot(3),items:[...items,point('26','A',3)],total:26,counts:{available:26}});
    render();
    expect(page.compactList()).toBeUndefined();
    expect(page.viewport()).toBeDefined();
    expect(page.selected()).toBe('20');
  });

  it('keeps source, evidence and list invalidations from a single burst and coalesces trailing reads',()=>{
    const stream=online();
    page.choose(page.rows()[1]!);render();
    const record=point('selected','A',1);
    const evidence={...stamp(1),items:[],record,as_of_seq:1,as_of_at:at,resolutions:[],total:0,next_cursor:null};
    request('records/selected/evidence').flush(evidence);render();
    stream.receive(change(2,['selected']));
    stream.receive(change(3,[],'information.source.updated'));
    stream.receive(change(4,['first']));
    stream.receive(change(5,['first']));
    request('records/selected/evidence').flush({...evidence,...stamp(2),as_of_seq:2,record:{...record,version:2}});
    request('sources').flush({...sources,...stamp(3)});
    request('snapshot').flush(snapshot(2));render();
    request('snapshot').flush(snapshot(5));render();
    const detail:EvidenceComponent=fixture.debugElement.query(By.directive(EvidenceComponent)).componentInstance;
    expect(detail.view.value()?.record.version).toBe(2);
    expect(page.rows()[1]?.version).toBe(5);
    expect(page.selected()).toBe('selected');
  });

  it('clears the signed-in identity if the operational stream reports revocation first',()=>{
    const stream=online();
    expect(store.session()).not.toBeNull();
    stream.dispatchEvent(new Event('revoked'));
    expect(stream.closed).toBe(true);
    expect(store.session()).toBeNull();
    expect(store.scope()).toBeNull();
    stream.onerror?.();
    vi.advanceTimersByTime(1500);
    expect(Transport.current).toBe(stream);
  });

  it('retries failed reads, reopens at the rendered receipt and ignores callbacks from the old subscription',()=>{
    begin().flush(null,{status:503,statusText:'Unavailable'});render();
    expect(page.channel.state()).toBe('reconnecting');
    vi.advanceTimersByTime(500);
    request('snapshot').flush(snapshot(7));render();
    const first=Transport.current;
    expect(first.url).toContain('after=7');
    first.onopen?.();first.onerror?.();first.onerror?.();
    expect(first.closed).toBe(true);
    vi.advanceTimersByTime(500);
    const fresh=request('snapshot');
    expect(Transport.current).toBe(first);
    request('sources').flush(sources);
    fresh.flush(snapshot(10));render();
    const next=Transport.current;
    expect(next.url).toContain('after=10');
    first.dispatchEvent(new Event('revoked'));
    expect(store.scope()?.exercise).toBe('x');
    next.onopen?.();
    next.receive({...change(12),snapshot:snapshot(12)});
    expect(next.closed).toBe(true);
    expect(page.view.value()?.seq).toBe(10);
    request('sources').flush(sources);
    request('snapshot').flush(snapshot(12));render();
    expect(Transport.current.url).toContain('after=12');
    store.expire();
    expect(Transport.current.closed).toBe(true);
    expect(page.view.value()).toBeNull();
  });

  it('immediately leaves live mode while offline and only reopens once after validating a fresh receipt',()=>{
    const first=online();
    window.dispatchEvent(new Event('offline'));
    expect(first.closed).toBe(true);
    expect(page.channel.state()).toBe('reconnecting');
    window.dispatchEvent(new Event('online'));
    window.dispatchEvent(new Event('online'));
    request('sources').flush(sources);
    request('snapshot').flush(snapshot(3));render();
    const reopened=Transport.current;
    expect(reopened.url).toContain('after=3');
    reopened.onopen?.();
    vi.advanceTimersByTime(1500);
    http.expectNone(req=>req.url.endsWith('/snapshot'));
    expect(page.channel.state()).toBe('live');
    page.review(1);render();
    request('snapshot').flush({...snapshot(1),seq:3,replay:true});render();
    window.dispatchEvent(new Event('offline'));
    window.dispatchEvent(new Event('online'));
    vi.advanceTimersByTime(2000);
    expect(page.channel.state()).toBe('replay');
    http.expectNone(req=>req.url.endsWith('/snapshot'));
  });

  it('recovers two missed writes, expires without a write and rejects the previous generation without losing focus',()=>{
    const first=online();
    const root:HTMLElement=fixture.nativeElement;
    const row=root.querySelector<HTMLButtonElement>('.record-row[data-key="first"]')!;
    row.focus();
    first.onerror?.();
    vi.advanceTimersByTime(500);
    request('sources').flush(sources);
    const recovered={...snapshot(3),next_transition_at:'2026-12-26T08:00:01Z'};
    request('snapshot').flush(recovered);render();
    const next=Transport.current;
    expect(next.url).toContain('after=3');
    next.onopen?.();
    for(const seq of [3,2]){
      next.receive({...change(seq),snapshot:snapshot(seq,'older')});render();
    }
    expect(page.view.value()).toEqual(recovered);
    expect(document.activeElement).toBe(row);
    http.expectNone(req=>req.url.endsWith('/snapshot'));

    vi.advanceTimersByTime(1005);
    const aged={...snapshot(3),server_at:'2026-12-26T08:00:01Z',as_of_at:'2026-12-26T08:00:01Z',stale:1};
    aged.items[0]={...aged.items[0]!,freshness:'stale'};
    request('sources').flush(sources);
    request('snapshot').flush(aged);render();
    expect(page.view.value()).toEqual(aged);
    expect(document.activeElement).toBe(row);
    expect(root.querySelectorAll('.record-row[data-key="first"]')).toHaveLength(1);

    next.receive({...change(3,[],'freshness'),snapshot:recovered});render();
    expect(page.view.value()).toEqual(aged);
    next.receive({...change(4),generation:'old',snapshot:snapshot(4,'wrong')});
    expect(next.closed).toBe(true);
    request('sources').flush(sources);
    request('snapshot').flush(snapshot(5));render();
    expect(Transport.current.url).toContain('after=5');
    expect(page.view.value()).toEqual(snapshot(5));
    expect(document.activeElement).toBe(row);
    next.receive({...change(6),snapshot:snapshot(6,'old')});render();
    expect(page.view.value()).toEqual(snapshot(5));
  });

  it('falls back to bounded polling when EventSource is unavailable and stops on teardown',()=>{
    vi.stubGlobal('EventSource',undefined);
    begin().flush(snapshot(1));render();
    expect(page.channel.state()).toBe('polling');
    vi.advanceTimersByTime(2000);
    const pending=request('snapshot');
    request('sources').flush(sources);
    vi.advanceTimersByTime(4000);
    http.expectNone(r=>r.url.endsWith('/snapshot'));
    pending.flush(snapshot(2));render();
    expect(page.view.value()?.seq).toBe(2);
    fixture.destroy();vi.advanceTimersByTime(5000);
  });

  it('recovers a stalled connection handshake and abandons its timer on access loss',()=>{
    begin().flush(snapshot(3));render();
    const hung=Transport.current;
    vi.advanceTimersByTime(10000);
    expect(hung.closed).toBe(true);
    expect(page.channel.state()).toBe('reconnecting');
    hung.onopen?.();
    expect(page.channel.state()).toBe('reconnecting');
    vi.advanceTimersByTime(500);
    request('snapshot').flush(snapshot(4));
    request('sources').flush(sources);render();
    const reopened=Transport.current;
    expect(reopened.url).toContain('after=4');
    reopened.onopen?.();
    vi.advanceTimersByTime(11000);
    expect(page.channel.state()).toBe('live');
    reopened.onerror?.();
    store.expire();
    vi.advanceTimersByTime(15000);
    expect(page.channel.state()).toBe('closed');
  });

  it('retains a new resolution draft when a prior write returns after leaving and reselecting the same record',()=>{
    online();
    const claim={
      field:'status' as const,value:'available',report_id:'original',source:'office',observed_at:at,received_at:at,
      stale_at:at,freshness:'current' as const,trust:80,quality:100,support:1,sources:2,confidence:40,conflict:true,
      resolution_id:null,head_resolution_id:null,
    };
    const evidence=(id:string)=>({
      ...stamp(1),record:{...point(id,'A',1),fields:[claim],has_conflict:true},as_of_seq:1,as_of_at:at,
      resolutions:[],total:1,next_cursor:null,items:[{
        source_id:'s',source_code:'office',native_id:'n',id:'original',record_id:id,business_key:id,seq:1,
        quality:100,trust:80,received_at:at,observed_at:at,aliases:[],values:{status:'available'},
      }],
    });
    page.choose(page.rows()[1]!);render();
    request('records/selected/evidence').flush(evidence('selected'));render();
    const detail:EvidenceComponent=fixture.debugElement.query(By.directive(EvidenceComponent)).componentInstance;
    detail.begin(claim);detail.reportId='original';detail.reason='Prior decision at desk';
    detail.resolve();
    const pending=request('records/selected/resolutions');
    page.choose(page.rows()[0]!);render();
    const obsolete=request('records/first/evidence');
    page.choose(page.rows()[1]!);render();
    expect(obsolete.cancelled).toBe(true);
    request('records/selected/evidence').flush(evidence('selected'));render();
    detail.begin(claim);detail.reportId='original';detail.reason='New review still in progress';
    pending.flush(stamp(2));
    expect(detail.reason).toBe('New review still in progress');
    expect(detail.choice()?.record).toBe('selected');
    expect(detail.message()).toBe('');
    request('snapshot').flush(snapshot(2));
    request('sources').flush(sources);
    request('records/selected/evidence').flush({...evidence('selected'),...stamp(2),as_of_seq:2,
      record:{...point('selected','A',2),fields:[claim]}});render();
    expect(fixture.nativeElement.textContent).toContain('The record changed');
    detail.resolve();
    http.expectNone(r=>r.url.endsWith('/resolutions'));
  });

  it('reuses exactly one submission key after a lost response and preserves newer input during delivery',()=>{
    online();
    const intake:IntakeComponent=fixture.debugElement.query(By.directive(IntakeComponent)).componentInstance;
    intake.choose('s');
    Object.assign(intake.entry,{business_key:'R-1',native_id:'A-1',status:'available',observed:at.slice(0,19)});
    intake.submit(source);intake.submit(source);
    const first=request('reports');
    const key=first.request.headers.get('Idempotency-Key');
    expect(key).toBeTruthy();
    expect(first.request.headers.get('X-Generation')).toBe('g');
    expect(first.request.headers.get('If-Match')).toBe('"1"');
    first.error(new ProgressEvent('error'));
    intake.submit(source);
    const retry=request('reports');
    expect(retry.request.headers.get('Idempotency-Key')).toBe(key);
    intake.entry.native_id='A-2';
    retry.flush({...stamp(2),accepted:0,duplicated:1,quarantined:0,
      items:[{native_id:'A-1',id:'old',record_id:'R-1',result:'duplicate',seq:1,reason:null}]});
    expect(intake.entry.native_id).toBe('A-2');
    request('sources').flush(sources);
    request('snapshot').flush(snapshot(2));render();
    expect(fixture.nativeElement.textContent).toContain('Already received at receipt 1');
    intake.submit(source);
    const changed=request('reports');
    expect(changed.request.headers.get('Idempotency-Key')).not.toBe(key);
    changed.error(new ProgressEvent('error'));
  });

  it('rejects duplicate keys, a future record and a replay returned for a live request',()=>{
    const good=snapshot(2);
    expect(()=>verifiedSnapshot({...good,items:[good.items[0]!,good.items[0]!]},null)).toThrow();
    expect(()=>verifiedSnapshot({...good,items:[point('future','C',3)]},null)).toThrow();
    expect(()=>verifiedSnapshot({...good,replay:true},null)).toThrow();
  });

  it('checks unique business keys, local coordinates and the bounds of paginated totals',()=>{
    const good=snapshot(2), first=good.items[0]!, second=good.items[1]!;
    for(const row of [
      {...second,business_key:first.business_key}, {...second,x_m:null}, {...second,y_m:Infinity},
      {...second,x_m:1_000_001}, {...second,version:-1}, {...second,area:''},
    ])expect(()=>verifiedSnapshot({...good,items:[first,row]},null)).toThrow();
    expect(()=>verifiedSnapshot({...good,stale:1},null)).toThrow();
    expect(()=>verifiedSnapshot({...good,conflicts:1},null)).toThrow();
    const page={...good,total:5,counts:{available:2,unknown:3},stale:3,conflicts:2,next_cursor:'next'};
    expect(verifiedSnapshot(page,null)).toBe(page);
    expect(()=>verifiedSnapshot({...page,stale:4},null)).toThrow();
    expect(()=>verifiedSnapshot({...page,counts:{available:1,unknown:4}},null)).toThrow();
    expect(()=>verifiedSnapshot({...page,counts:{available:2,unknown:2}},null)).toThrow();
  });
});
