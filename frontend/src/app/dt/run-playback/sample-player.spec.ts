import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialog } from '@angular/material/dialog';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiHeaders } from '../../core/api';
import type { Cell } from '../../core/openapi';
import { SessionStore } from '../../core/session';
import { DtStreamService } from '../../core/stream';
import { PlaybackLauncherComponent, type RunSelection } from './launcher';
import { RunPlaybackComponent } from './player';

const iso=(minute:number)=>new Date(Date.UTC(2026,11,25,9,minute)).toISOString();
function cell(id:string,finish:number):Cell {
  return {case_id:'case-8',case_no:8,name:'Delay',sample_id:'draw-8',run_id:id,option_version_id:'v-'+id,
    changes:[],objective_met:finish<=25,staff_min:2*finish,completion_xt:iso(finish),status:'succeeded',
    version:1,retryable:false,failure_reasons:[],attempts:[{id,status:'succeeded',version:1,
      input_sha256:'input-'+id,result_sha256:'result-'+id,error_code:null,retry_of_run_id:null}]};
}

function setup() {
  vi.stubGlobal('matchMedia',()=>({matches:false}));
  const a=cell('a',20),b=cell('b',27);
  const data:RunSelection={id:a.run_id,choices:[a.run_id,b.run_id],sample:{
    studyId:'study',caseSet:'set',title:'Saved cases',seed:42,method:'seeded',baseline:'base',
    objective:'goal',horizon:iso(30),generation:'g',rank:'Typical',plan:'Plan A',cell:a,members:[a,b],
  }};
  const result=(c:Cell)=>({
    ...c.attempts[0]!,data_origin:'synthetic',basis:'projected',generation:'g',run_generation:'g',
    case_id:c.case_id,option_version_id:c.option_version_id,option_name:'Plan '+c.run_id.toUpperCase(),
    conditions:{case_set_id:'set',sample_id:{case_no:8,method:'seeded',seed:42}},
    baseline_id:'base',objective_id:'goal',baseline_xt:iso(0),horizon_xt:iso(30),deadline_xt:iso(25),
    completion_xt:c.completion_xt,objective_met:c.objective_met,staff_min:c.staff_min,artwork_available:false,
    assumptions:[],failure_reasons:[],activities:[{activity_code:'CHECK',binding:null,staff:2,staff_min:c.staff_min,
      status:'completed',start_xt:iso(0),end_xt:c.completion_xt}],
  });
  TestBed.configureTestingModule({providers:[
    provideHttpClient(withInterceptors([apiHeaders])), provideHttpClientTesting(),
    {provide:MAT_DIALOG_DATA,useValue:data}, {provide:DtStreamService,useValue:null},
  ]});
  const store=TestBed.inject(SessionStore);
  store.establish({actor:'viewer',csrf:'test',expiresAt:Date.now()+300000,permissions:[],
    grants:[{exercise:'north',generation:'g',version:'1',options:[],decisions:[],links:{},permissions:['dt.exercise.read']}]});
  store.select('north','g');
  const http=TestBed.inject(HttpTestingController);
  const request=(id:string)=>{
    const read=http.expectOne({method:'GET',url:'/api/v1/dt/exercises/north/runs/'+id+'/playback'});
    expect(read.request.headers.get('X-Generation')).toBe('g');
    return read;
  };
  const open=()=>{
    const fixture=TestBed.createComponent(RunPlaybackComponent);
    const render=()=>fixture.detectChanges();
    render();
    return {fixture,render,player:fixture.componentInstance,host:fixture.nativeElement as HTMLElement};
  };
  return {data,store,open,request,first:result(a),second:result(b)};
}

describe('saved sample access and playback lifecycle',()=>{
  afterEach(()=>{
    TestBed.inject(HttpTestingController).verify();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('never substitutes a loaded alternative for a missing selected sample',()=>{
    const {open,request,second}=setup();
    const {player,host,render}=open();
    request('b').flush(second);
    request('a').flush({}, {status:404,statusText:'Not Found'});
    render();
    expect(player.selected()).toBe('a');
    expect(player.run()).toBeUndefined();
    expect(host.querySelector('[role=alert]')?.textContent).toContain('unavailable');
    expect(host.querySelector('.transport, .pair, .phase')).toBeNull();
    expect(host.textContent).not.toContain('Plan B');
  });

  it('retains the selected sample when its peer is missing and restores comparison at the chosen time and speed',()=>{
    const {open,request,first,second}=setup();
    const {player,host,render}=open();
    request('a').flush(first);
    request('b').flush({}, {status:404,statusText:'Not Found'});
    render();
    expect(player.run()?.id).toBe('a');
    expect(host.querySelector('.warning[role=status]')?.textContent).toContain('1 other projection could not be loaded');
    expect(host.querySelector('.compare-select, .pair')).toBeNull();
    player.change('b');
    expect(player.selected()).toBe('a');
    player.speed(2);
    player.seek(21);
    host.querySelector<HTMLButtonElement>('.warning button')!.click();
    request('b').flush(second);
    request('a').flush(first);
    render();
    expect(player.window()?.clock).toMatchObject({rate:2,position:21,playing:false});
    expect(host.querySelectorAll('.pair > div')).toHaveLength(2);
    player.change('b');
    render();
    expect(host.querySelector('.count')?.textContent).toContain('09:21:00');
    expect(host.querySelector('.phase')?.textContent).toContain('In progress');
    expect(host.querySelector('.sample')?.textContent).toContain('Case 8');
  });

  it.each(['a','b'])('removes all results when the server denies access to plan %s',id=>{
    const {open,request,store,first,second}=setup();
    const {player,host,render}=open();
    request(id==='a'?'b':'a').flush(id==='a'?second:first);
    request(id).flush({code:'PERMISSION_DENIED'},{status:403,statusText:'Forbidden'});
    render();
    expect(store.session()).toBeNull();
    expect(player.options.state()).toBe('denied');
    expect(host.querySelector('.transport, .phase, .sample')).toBeNull();
  });

  it('clears the previous snapshot when a retry returns a paired run from a different generation',()=>{
    const {open,request,first,second}=setup();
    const {player,host,render}=open();
    request('a').flush(first);
    request('b').flush({}, {status:503,statusText:'Unavailable'});
    render();
    expect(player.run()?.id).toBe('a');
    player.retryChoices();
    request('a').flush(first);
    request('b').flush({...second,generation:'replaced'});
    render();
    expect(player.options.problem()?.code).toBe('STALE_GENERATION');
    expect(player.options.value()).toBeNull();
    expect(host.querySelector('.phase, .sample')).toBeNull();
  });

  it('rejects missing access and a scope change during launcher loading before opening any result',async()=>{
    const {store,data}=setup();
    const dialog=vi.spyOn(TestBed.inject(MatDialog),'open');
    const fixture=TestBed.createComponent(PlaybackLauncherComponent);
    fixture.componentRef.setInput('id','a');
    fixture.componentRef.setInput('name','Plan A');
    fixture.detectChanges();
    const trigger=(fixture.nativeElement as HTMLElement).querySelector('button')!;
    const launch=()=>fixture.componentInstance.player.open(data,trigger,()=>data.id);
    const pending=launch();
    store.leaveExercise();
    store.select('north','g');
    await pending;
    await fixture.componentInstance.player.open({...data,sample:{...data.sample!,generation:'old'}},trigger,()=>data.id);
    expect(fixture.componentInstance.player.failed()).toBe(true);
    store.invalidateScope();
    await launch();
    expect(fixture.componentInstance.player.failed()).toBe(true);
    expect(dialog).not.toHaveBeenCalled();
  });

  it('cancels outstanding reads on exit and stops each active frame loop without changing saved results',()=>{
    const {open,request,data,first,second}=setup();
    const before=JSON.stringify({data,first,second});
    const pending=open();
    const reads=[request('a'),request('b')];
    pending.fixture.destroy();
    expect(reads.every(read=>read.cancelled)).toBe(true);
    const frames=new Map<number,FrameRequestCallback>();
    let next=0;
    vi.stubGlobal('requestAnimationFrame',(tick:FrameRequestCallback)=>{frames.set(++next,tick);return next;});
    vi.stubGlobal('cancelAnimationFrame',(id:number)=>frames.delete(id));
    for(let cycle=0;cycle<3;cycle++){
      const {fixture,player,render}=open();
      request('a').flush(first);
      request('b').flush(second);
      render();
      player.play();
      // Angular also schedules change detection. Follow the player's own
      // callback across a tick and verify its next frame is cancelled.
      const tick=frames.get(next)!;
      frames.delete(next);
      tick(performance.now());
      expect(frames.get(next)).toBe(tick);
      fixture.destroy();
      expect([...frames.values()]).not.toContain(tick);
      expect(JSON.stringify({data,first,second})).toBe(before);
    }
  });
});
