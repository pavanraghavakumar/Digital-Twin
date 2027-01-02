import { TestBed } from '@angular/core/testing';
import { Subject } from 'rxjs';
import { contactLost } from '../shared/feed-control';
import { DtExerciseService, ExerciseStatus, scoped, writeOptions } from '../dt/api';
import { InconsistentRead, Picture, queryFilters, verifyPicture } from '../dt/picture/service';
import { SessionStore } from './session';
import { DtStreamService, StreamCursor } from './stream';
import { InvalidPayload } from './identity';
import { EDIT_TAG } from './api';

const clock='2026-12-25T09:00:00Z';
const packet={scope_id:'x',generation:'g',seq:15,predecessor:10,topic:'record',object_id:'r',clock_xt:clock,data_origin:'synthetic'};

describe('Scoped event continuity',()=>{
  it('accepts a non-contiguous global sequence only with a matching local predecessor',()=>{
    const cursor=new StreamCursor('x','g',10);
    expect(cursor.admit(packet)).toBe('accept');
    expect(cursor.admit(packet)).toBe('duplicate');
    expect(cursor.admit({...packet,seq:9,predecessor:8})).toBe('duplicate');
    expect(cursor.admit({...packet,seq:30,predecessor:22})).toBe('resync');
    expect(cursor.seq).toBe(15);
    expect(cursor.admit({...packet,seq:30,predecessor:15})).toBe('accept');
  });

  it('recognises time-only transitions and generation changes without advancing the cursor',()=>{
    const cursor=new StreamCursor('x','g',15);
    expect(cursor.admit({...packet,topic:'freshness',predecessor:15})).toBe('accept');
    expect(cursor.admit({...packet,topic:'resync'})).toBe('resync');
    expect(cursor.admit({...packet,generation:'replacement',topic:'resync'})).toBe('replaced');
    expect(cursor.seq).toBe(15);
  });

  for(const invalid of [{data_origin:'other'},{scope_id:'other'},{generation:''},{seq:Infinity},{seq:-1},
    {predecessor:-1},{clock_xt:'invalid'},{topic:''}]) {
    it('requires a fresh snapshot for malformed '+Object.keys(invalid)[0],()=>{
      const cursor=new StreamCursor('x','g',10);
      expect(cursor.admit({...packet,...invalid})).toBe('resync');
      expect(cursor.seq).toBe(10);
    });
  }
});

class Transport extends EventTarget {
  static recent:Transport;
  closed=false;
  onopen?:()=>void;
  onmessage?:(e:{data:string})=>void;
  onerror?:()=>void;
  constructor(readonly url:string) {super();Transport.recent=this;}
  close() {this.closed=true;}
  receive(value:unknown) {this.onmessage?.({data:JSON.stringify(value)});}
}

describe('Stream lifetime',()=>{
  const snapshot=(seq:number)=>({id:'x',generation:'g',seq,clock_xt:clock,clock_state:'paused'}) as ExerciseStatus;
  beforeEach(()=>{
    vi.useFakeTimers();
    vi.stubGlobal('EventSource',Transport);
  });
  afterEach(()=>{vi.unstubAllGlobals();vi.useRealTimers();});
  it('ticks at the selected feed speed, stops at a story pause and keeps the confirmed time intact',()=>{
    const updates=new Subject<ExerciseStatus>();
    TestBed.configureTestingModule({providers:[DtStreamService,{provide:DtExerciseService,useValue:{status:()=>updates}}]});
    const store=TestBed.inject(SessionStore);
    store.establish({actor:'u',csrf:'csrf',expiresAt:Date.now()+30_000,permissions:[],
      grants:[{exercise:'x',generation:'g',version:'1',options:[],decisions:[],permissions:['dt.exercise.read'],links:{}}]});
    store.select('x','g');
    const stream=TestBed.inject(DtStreamService);
    TestBed.tick();
    const start=Date.parse(clock);
    const stop=new Date(start+6_000).toISOString();
    const feed={state:'running',speed:4,calendar_offset_ms:0,next_pause_xt:stop} as ExerciseStatus['feed'];
    updates.next({...snapshot(10),clock_state:'feed',feed});
    Transport.recent.onopen?.();
    TestBed.tick();
    vi.advanceTimersByTime(1000);
    expect(stream.clock()).toBe(start+4000);
    vi.advanceTimersByTime(3000);
    expect(stream.clock()).toBe(start+6000);
    expect(stream.status.value()?.clock_xt).toBe(clock);
    updates.next({...snapshot(11),clock_xt:stop,feed:{...feed,state:'paused'}});
    TestBed.tick();
    vi.advanceTimersByTime(6000);
    expect(stream.clock()).toBe(start+6000);
  });
  it('keeps a confirmed command usable on its late echo and re-reads time-only expiry even in a mixed burst',()=>{
    const requests:Subject<ExerciseStatus>[]=[];
    const status=vi.fn(()=>{const call=new Subject<ExerciseStatus>();requests.push(call);return call;});
    TestBed.configureTestingModule({providers:[DtStreamService,{provide:DtExerciseService,useValue:{status}}]});
    const store=TestBed.inject(SessionStore);
    store.establish({actor:'u',csrf:'csrf',expiresAt:Date.now()+30_000,permissions:[],
      grants:[{exercise:'x',generation:'g',version:'1',options:[],decisions:[],permissions:['dt.exercise.read'],links:{}}]});
    store.select('x','g');
    const stream=TestBed.inject(DtStreamService);
    TestBed.tick();
    requests[0]!.next(snapshot(10));
    const events=Transport.recent;
    events.onopen?.();
    stream.refresh();
    requests[1]!.next(snapshot(18));
    const before=stream.changed();
    events.receive({...packet,topic:'dt.feed.speed'});
    vi.advanceTimersByTime(40);
    expect(stream.status.state()).toBe('ready');
    expect(status).toHaveBeenCalledTimes(2);
    expect(stream.changed()).toBe(before+1);
    events.receive({...packet,topic:'freshness',predecessor:15});
    events.receive({...packet,seq:18,predecessor:15});
    vi.advanceTimersByTime(40);
    expect(status).toHaveBeenCalledTimes(3);
    expect(stream.status.state()).toBe('refreshing');
    requests[2]!.next(snapshot(18));
    events.receive({...packet,seq:22,predecessor:18});
    vi.advanceTimersByTime(40);
    expect(status).toHaveBeenCalledTimes(4);
    requests[3]!.next(snapshot(22));
    expect(stream.status.value()?.seq).toBe(22);
  });
  it('ignores a queued revocation after switching exercises, even before the next Angular render',()=>{
    const requests:Subject<ExerciseStatus>[]=[];
    const status=vi.fn(()=>{const call=new Subject<ExerciseStatus>();requests.push(call);return call;});
    TestBed.configureTestingModule({providers:[DtStreamService,{provide:DtExerciseService,useValue:{status}}]});
    const store=TestBed.inject(SessionStore);
    store.establish({actor:'u',csrf:'csrf',expiresAt:Date.now()+30_000,permissions:[],
      grants:['x','y'].map(exercise=>({exercise,generation:exercise==='x'?'g':'h',version:'1',
        options:[],decisions:[],permissions:['dt.exercise.read'],links:{}}))});
    store.select('x','g');
    const stream=TestBed.inject(DtStreamService);
    TestBed.tick();
    requests[0]!.next(snapshot(10));
    const first=Transport.recent;
    first.onopen?.();
    first.receive(packet);
    store.select('y','h');
    first.receive({...packet,seq:20,predecessor:15});
    first.dispatchEvent(new Event('revoked'));
    first.onerror?.();
    expect(store.scope()?.exercise).toBe('y');
    TestBed.tick();
    expect(first.closed).toBe(true);
    requests[1]!.next({...snapshot(24),id:'y',generation:'h'});
    Transport.recent.onopen?.();
    vi.advanceTimersByTime(1000);
    expect(status).toHaveBeenCalledTimes(2);
    expect(stream.lastEvent()).toBeNull();
    expect(stream.status.value()?.id).toBe('y');
  });

  it('quarantines the old queue on a gap and cannot resurrect it after sign out',()=>{
    const requests:Subject<ExerciseStatus>[]=[];
    const status=vi.fn(()=>{const call=new Subject<ExerciseStatus>(); requests.push(call); return call;});
    TestBed.configureTestingModule({providers:[DtStreamService,{provide:DtExerciseService,useValue:{status}}]});
    const store=TestBed.inject(SessionStore);
    store.establish({actor:'u',csrf:'csrf',expiresAt:Date.now()+30_000,permissions:[],grants:[{
      exercise:'x',generation:'g',version:'1',options:[],decisions:[],permissions:['dt.exercise.read'],links:{},
    }]});
    store.select('x','g');
    const stream=TestBed.inject(DtStreamService);
    TestBed.tick();
    requests[0]!.next(snapshot(10));
    const first=Transport.recent;
    expect(first.url).toContain('generation=g&after=10');
    first.onopen?.();
    first.receive(packet);
    first.receive({...packet,seq:21,predecessor:20});
    expect(first.closed).toBe(true);
    expect(stream.connection()).toBe('resync');
    requests[1]!.next(snapshot(28));
    const second=Transport.recent;
    expect(second.url).toContain('after=28');
    second.onopen?.();
    first.receive({...packet,seq:35,predecessor:28});
    first.onerror?.();
    first.dispatchEvent(new Event('revoked'));
    vi.advanceTimersByTime(1500);
    expect(stream.connection()).toBe('online');
    expect(status).toHaveBeenCalledTimes(2);
    expect(stream.status.value()?.seq).toBe(28);
    second.receive({...packet,seq:31,predecessor:28});
    second.receive({...packet,seq:33,predecessor:31});
    vi.advanceTimersByTime(40);
    expect(status).toHaveBeenCalledTimes(3);
    second.dispatchEvent(new Event('revoked'));
    expect(second.closed).toBe(true);
    expect(store.session()).toBeNull();
    requests[2]!.next(snapshot(33));
    expect(stream.status.value()).toBeNull();
    second.onerror?.();
    vi.advanceTimersByTime(10_000);
    expect(status).toHaveBeenCalledTimes(3);
  });
});

describe('Exercise response checks',()=>{
  it('omits unknown URL state and preserves exact impossible drilldowns',()=>{
    expect(queryFilters({q:'  test ',match_none:'true',cursor:'bad',selected:'r',area_id:' '})).toEqual({q:'test',match_none:'true'});
  });
  it('refuses unmarked and replaced responses, and binds each command to its own key and version',()=>{
    expect(()=>scoped({generation:'g'},'g')).toThrow(InvalidPayload);
    expect(()=>scoped({generation:'g2',data_origin:'synthetic'},'g')).toThrow();
    const first=writeOptions('g',17);
    expect(first.context.get(EDIT_TAG)).toBe('"17"');
    expect(first.headers['X-Generation']).toBe('g');
    expect(writeOptions('g',17).headers['Idempotency-Key']).not.toBe(first.headers['Idempotency-Key']);
  });
  it('never mixes summary and record watermarks or contradictory readiness totals',()=>{
    const page={rows:{committed_seq:1,total:0,items:[]},summary:{committed_seq:2,total:0,
      counts:{known_available:0,known_limited:0,known_unavailable:0,unknown:0},
      filters:{known_available:{},known_limited:{},known_unavailable:{},unknown:{}},areas:[],record_types:[]}} as unknown as Picture;
    expect(()=>verifyPicture(page)).toThrow(InconsistentRead);
    page.summary.committed_seq=1;
    expect(verifyPicture(page)).toBe(page);
    page.summary.counts['unknown']=1;
    expect(()=>verifyPicture(page)).toThrow(InvalidPayload);
  });
  it('warns after ten seconds without contact only when the feed is expected to be working',()=>{
    const start=Date.parse(clock);
    for(const state of ['running','pausing','awaiting_confirmation']) {
      expect(contactLost(state,clock,0,start+9999)).toBe(false);
      expect(contactLost(state,clock,0,start+10_000)).toBe(true);
      expect(contactLost(state,null,start,start+10_000)).toBe(true);
    }
    for(const state of ['paused','blocked']) expect(contactLost(state,clock,0,start+60_000)).toBe(false);
  });
});
