import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import type { AutomaticStudy } from '../../core/openapi';
import { SessionStore } from '../../core/session';
import { ScopedApi } from '../api';
import { pairedRuns } from '../comparisons/list';
import type { Option } from '../options/service';
import { alternativePlans, matchingRequest, savedProjection, waitingForPlan } from './projection';
import { RunResultPageComponent } from './result';
import { RunSetupComponent } from './runs';
import type { Run } from './service';

const anchor:Run={
  artwork_available:false,basis:'projected',bindings:{},created_at:'2026-12-25T09:30:00.000Z',engine_version:'1',
  error_code:null,finished_at:null,input_sha256:'input',package_id:'p',package_version:'1',progress:'Done',
  result_sha256:'result',scene_id:null,scene_revision:null,version:1,
  id:'first',run_generation:'g',status:'succeeded',can_repeat:true,option_id:'fast',option_name:'Fast',
  option_version_id:'fast-1',version_no:1,baseline_id:'b',baseline_name:'Morning',objective_id:'o',
  objective_name:'Arrive',conditions_sha256:'same',conditions:{changes:[]},case_id:null,
  baseline_xt:'2026-12-25T09:30:00.000Z',deadline_xt:'2026-12-25T10:04:37.125Z',horizon_xt:'2026-12-25T11:11:00.000Z',
  resources:{max_concurrent_staff:7,max_staff_min:131},staff_min:120,completion_xt:null,objective_met:false,
  assumptions:[],failure_reasons:[],activities:[],represented_ms:6060000,elapsed_us:null,speed_ratio:null,
};
const waiting:AutomaticStudy={
  generation:'g',seq:1,state:'waiting',message:'Run a second plan',baseline_id:'b',objective_id:'o',option_id:'fast',
  run_id:'first',run_ids:['first'],option_version_id:'fast-1',option_version_ids:['fast-1'],
};
const plan=(id:string,group:string|null='pair'):Option=>({
  id,name:id,generation_id:group,status:'candidate',is_reference:id==='fast',version:1,
  head:{id:id+'-1',option_id:id,version_no:1,plan:[],created_by:null,created_at:anchor.created_at,
    content_sha256:'plan',derived_from_id:null,rationale:{reason:'Saved',assumptions:[],changes:[],completion_xt:null,
      delta_min:null,delta_staff_min:null,reference_version_id:null,staff_min:null}},
});
const choices=[plan('reference',null),plan('fast'),plan('lean')];
const second={...anchor,id:'second',option_id:'lean',option_version_id:'lean-1',option_name:'Lean'};
const queued={...second,status:'queued' as const,can_repeat:false,generation:'g',data_origin:'synthetic'};
const path='/api/v1/dt/exercises/x/runs';

function workspace(query:Record<string,string>={},permissions=['dt.run.execute','dt.option.edit']){
  const params=convertToParamMap({id:anchor.id}),search=convertToParamMap(query);
  const route={paramMap:of(params),queryParamMap:of(search),snapshot:{paramMap:params,queryParamMap:search}};
  TestBed.configureTestingModule({providers:[provideRouter([]),provideHttpClient(),provideHttpClientTesting(),
    {provide:ActivatedRoute,useValue:route}]});
  const session=TestBed.inject(SessionStore);
  session.establish({actor:'operator',csrf:'token',expiresAt:Date.now()+300000,permissions:[],
    grants:[{exercise:'x',generation:'g',version:'1',options:[],decisions:[],links:{},
      permissions:['dt.exercise.read',...permissions]}]});
  session.select('x','g');
  const get=vi.spyOn(TestBed.inject(ScopedApi),'get').mockImplementation((url:string)=>{
    if(url.endsWith('/automatic-study'))return of({...waiting});
    if(url==='/runs/first')return of({...anchor,generation:'g'});
    const items=url==='/runs'?[anchor]:url==='/options'?choices:choices.map(item=>item.head);
    return of({items,total:items.length,next_cursor:null,generation:'g'});
  });
  return {session,get,http:TestBed.inject(HttpTestingController)};
}

function result(query:Record<string,string>={},permissions?:string[]){
  const data=workspace(query,permissions);
  const fixture=TestBed.createComponent(RunResultPageComponent);
  const component=fixture.componentInstance,host=fixture.nativeElement as HTMLElement;
  const open=vi.spyOn(component.ws,'go').mockImplementation(()=>{});
  fixture.detectChanges();
  fixture.detectChanges();
  return {...data,component,host,fixture,open};
}

describe('matching a saved projection',()=>{
  it('pins the requested study evidence even after a newer version of a result arrives',()=>{
    const latest={...second,id:'latest',created_at:'2026-12-25T10:31:00.000Z'};
    const history=[anchor,latest,second];
    expect(pairedRuns(history,anchor,null)).toEqual([anchor,latest]);
    expect(pairedRuns(history,anchor,second.id)).toEqual([anchor,second]);
    for(const invalid of ['','missing','second,missing','second,second','second,first','latest,second']){
      expect(pairedRuns(history,anchor,invalid)).toEqual([]);
    }
    expect(pairedRuns([{...second,run_generation:'other'}],anchor,second.id)).toEqual([]);
    expect(pairedRuns([{...second,conditions_sha256:'other'}],anchor,second.id)).toEqual([]);
  });
  it('keeps exact instants and nullable limits without consulting current defaults',()=>{
    expect(matchingRequest({...anchor,resources:{max_concurrent_staff:null,max_staff_min:null}},'lean-1'))
      .toEqual({option_version_id:'lean-1',baseline_id:'b',objective_id:'o',deadline_xt:anchor.deadline_xt,
        horizon_xt:anchor.horizon_xt,max_concurrent_staff:null,max_staff_min:null});
    const input=matchingRequest(anchor,'fast-1');
    expect(savedProjection([anchor],input,'g')).toBe(anchor);
    for(const change of [{deadline_xt:'2026-12-25T10:04:37Z'},{horizon_xt:'2026-12-25T11:12:00Z'},
      {max_concurrent_staff:8},{max_staff_min:132},{option_version_id:'fast-2'},{baseline_id:'other'},{objective_id:'other'}])
      expect(savedProjection([anchor],{...input,...change},'g')).toBeUndefined();
  });

  it('requires a current, eligible single result and an active, distinct plan',()=>{
    expect(waitingForPlan(anchor,waiting,'g')).toBe(true);
    for(const change of [{status:'running'},{status:'failed'},{case_id:'sample'},{conditions:{injection_id:'event',changes:[]}},
      {run_generation:'old'},{can_repeat:false},{conditions_sha256:''}] as Partial<Run>[])
      expect(waitingForPlan({...anchor,...change},waiting,'g')).toBe(false);
    for(const change of [{state:'unsupported'},{run_ids:[]},{run_ids:['first','another']},
      {option_version_ids:['fast-2']},{baseline_id:'other'},{objective_id:'other'}] as Partial<AutomaticStudy>[])
      expect(waitingForPlan(anchor,{...waiting,...change},'g')).toBe(false);
    expect(alternativePlans([...choices,{...plan('old'),status:'dismissed'},
      {...plan('other'),head:plan('unrelated').head}],anchor).map(item=>item.id)).toEqual(['lean','reference']);
  });

  it('starts exactly one matching request, retries a lost reply with the same key and opens the accepted run',()=>{
    const {component,fixture,host,http,open}=result();
    expect(host.textContent).toContain('10:04:37.125');
    const launch=host.querySelector<HTMLButtonElement>('.matching button')!;
    expect(launch.textContent).toContain('Run matching plan');
    expect(host.querySelectorAll('.matching option')).toHaveLength(2);
    launch.click();
    component.match();
    fixture.detectChanges();
    expect(launch.disabled).toBe(true);
    expect(launch.textContent).toContain('Starting');
    const first=http.expectOne({url:path,method:'POST'});
    expect(first.request.body).toEqual({baseline_id:'b',objective_id:'o',option_version_id:'lean-1',
      deadline_xt:anchor.deadline_xt,horizon_xt:anchor.horizon_xt,max_concurrent_staff:7,max_staff_min:131,automatic_study:true});
    first.flush({},{status:503,statusText:'Service unavailable'});
    fixture.detectChanges();
    expect(launch.disabled).toBe(false);
    expect(launch.textContent).toContain('Retry matching plan');
    launch.click();
    const retry=http.expectOne({url:path,method:'POST'});
    expect(retry.request.headers.get('Idempotency-Key')).toBe(first.request.headers.get('Idempotency-Key'));
    retry.flush(queued);
    component.match();
    expect(open).toHaveBeenCalledExactlyOnceWith(['runs','second']);
    http.expectNone({url:path,method:'POST'});
  });

  it('blocks stale choices, competing submissions, unverified studies and lost access',()=>{
    const {component,fixture,host,http,session}=result();
    expect(component.selected()).toBe('lean-1');
    component.plans.value.set(choices.slice(0,2));
    expect(component.choice()).toBeUndefined();
    component.match();
    component.selected.set('reference-1');
    component.alternatives.value.set([anchor,queued]);
    fixture.detectChanges();
    expect(host.textContent).toContain('View progress');
    component.match();
    component.alternatives.value.set([anchor]);
    component.study()!.progress.state.set('stale');
    component.match();
    component.study()!.progress.state.set('ready');
    session.clearSelection();
    component.match();
    http.expectNone({url:path,method:'POST'});
  });

  it('does not let a rehearsal control with the same conditions stand in for a base projection',()=>{
    const {component,fixture,host,get}=result();
    get.mockReturnValueOnce(of({...waiting,state:'unsupported',run_id:'second',option_version_id:'lean-1'}));
    component.alternatives.value.set([second,anchor]);
    expect(component.canMatch()).toBe(false);
    fixture.detectChanges();
    expect(get).toHaveBeenCalledWith('/runs/second/automatic-study');
    expect(component.canMatch()).toBe(true);
    expect(host.textContent).toContain('Run matching plan');
  });

  it('never loads a selector or submits a matching plan for a non-planner',()=>{
    const {component,host,http,get}=result({},['dt.run.execute']);
    expect(host.querySelector('.matching')).toBeNull();
    expect(get.mock.calls.some(([url])=>url==='/options')).toBe(false);
    component.match();
    http.expectNone({url:path,method:'POST'});
  });

  it('shows the saved timeline without new battle, matching or repeat controls for read-only roles',()=>{
    const {host,component,http}=result({repeat:'1'},[]);
    expect(host.textContent).toContain('Plan timeline');
    expect(host.textContent).not.toMatch(/Play 3D battle|Run matching plan|Run again|Repeat frozen inputs/);
    component.match();
    component.repeat(component.result.value()!);
    http.expectNone(req=>req.method==='POST');
  });

  it('only repeats frozen inputs after a separate confirmation, even after a refresh',()=>{
    const {component,fixture,host,http}=result({repeat:'1'});
    const url=path+'/first/repeat';
    component.result.refresh();
    fixture.detectChanges();
    http.expectNone({url,method:'POST'});
    expect(host.querySelector('.matching')).toBeNull();
    const repeat=host.querySelector<HTMLButtonElement>('.notice button')!;
    expect(repeat.textContent).toContain('Run again');
    repeat.click();
    component.repeat(component.result.value()!);
    fixture.detectChanges();
    expect(repeat.disabled).toBe(true);
    http.expectOne({url,method:'POST'}).flush({...queued,option_id:'fast',option_version_id:'fast-1'});
  });

  it('opens progress instead of repeating an already queued request from an old result',()=>{
    const {component,host,fixture,http}=result({repeat:'1'});
    component.alternatives.value.set([{...anchor,id:'ongoing',status:'running',can_repeat:false},anchor]);
    fixture.detectChanges();
    expect(host.textContent).toContain('View progress');
    expect(host.querySelector('.notice button')).toBeNull();
    component.repeat(component.result.value()!);
    http.expectNone({url:path+'/first/repeat',method:'POST'});
  });

  it('offers progress or results for unchanged inputs and restores the action after an edit',()=>{
    const {http}=workspace();
    const fixture=TestBed.createComponent(RunSetupComponent);
    const component=fixture.componentInstance,host=fixture.nativeElement as HTMLElement;
    fixture.componentRef.setInput('catalog',{templates:[],baselines:[{id:'b',name:'Morning',baseline_xt:anchor.baseline_xt}],
      objectives:[{id:'o',current:true,name:'Arrive',deadline_xt:anchor.deadline_xt,completion:[],...anchor.resources}]});
    fixture.componentRef.setInput('options',choices);
    fixture.componentRef.setInput('ready',true);
    fixture.componentRef.setInput('history',[{...anchor,status:'running',can_repeat:false}]);
    fixture.detectChanges();
    component.inputs()!.form.patchValue({horizon:101,staff:null,effort:''});
    fixture.detectChanges();
    expect(host.textContent).toContain('View progress');
    component.run();
    fixture.componentRef.setInput('history',[anchor]);
    fixture.detectChanges();
    expect(host.textContent).toContain('View results');
    expect(host.textContent).toContain('Run again');
    component.run();
    http.expectNone({url:path,method:'POST'});
    component.inputs()!.form.controls.staff.setValue(8);
    fixture.detectChanges();
    expect(host.textContent).toContain('Run projection');
    component.run();
    component.run();
    const posted=http.expectOne({url:path,method:'POST'});
    expect(posted.request.body.max_concurrent_staff).toBe(8);
    posted.flush({},{status:503,statusText:'Service unavailable'});
  });
});
