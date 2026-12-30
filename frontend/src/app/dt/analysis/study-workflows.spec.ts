import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of, Subject, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import type { Cell, GetBatchAnalysisResponse, GetBatchResponse, GetRehearsalResponse } from '../../core/openapi';
import { SessionStore } from '../../core/session';
import { ScopedApi } from '../api';
import { DtOptionService } from '../options/service';
import { DtSimulationService } from '../runs/service';
import { AnalysisPageComponent, visibleCells } from './analysis';
import { casePage, inspectionStudy, needsResults, statusOf } from './evidence';

const time=(minute:number)=>new Date(Date.UTC(2026,11,25,9,minute)).toISOString();
const entry={option:'plan',version:'old',baseline:'b',run:'run'};
const origin={id:'run',run_generation:'g',baseline_id:'b',objective_id:'obj',option_id:'plan',option_version_id:'old',
  option_name:'Fast',version_no:1,baseline_xt:time(30),horizon_xt:time(105),deadline_xt:time(60),
  resources:{max_staff_min:120,max_concurrent_staff:8}};
const catalog={baselines:[{id:'other',name:'Other',baseline_xt:time(0)},{id:'b',name:'Ready',baseline_xt:time(30)}],
  objectives:[{id:'obj',name:'Ready',current:true,completion:['REPORT'],deadline_xt:time(70),
    max_concurrent_staff:9,max_staff_min:150}],templates:[{code:'INSPECT'}]};
const options=[{id:'plan',name:'Fast',head:{id:'new',version_no:2}}];

function cell(option:string,minutes:number,finish:number,effort:number){
  const key='case-'+minutes;
  return {case_id:key,case_no:minutes+1,name:key,sample_id:key+'z',option_version_id:option,
    run_id:option+minutes,status:'succeeded',completion_xt:time(finish),staff_min:effort,objective_met:finish<=60,
    changes:[{code:'INSPECT',kind:'duration',minutes}],failure_reasons:[],version:3,retryable:false,attempts:[]} as Cell;
}
function paired(){
  const cells=[cell('fast',0,50,120),cell('lean',0,55,75),cell('fast',6,56,144),cell('lean',6,61,87)];
  return {id:'trial',cells,option_version_ids:['fast','lean']} as GetBatchAnalysisResponse;
}

describe('projected inspection evidence',()=>{
  it('computes changes from matched run IDs and keeps the replay choices in each version together',()=>{
    const study=paired();
    const comparison=inspectionStudy(study)!;
    expect(comparison.ready).toBe(true);
    expect(comparison.ids).toEqual(['fast0','fast6','lean0','lean6']);
    expect(comparison.rows.map(row=>[row.version,row.time,row.effort,row.after.objective_met]))
      .toEqual([['fast',6,24,true],['lean',6,12,false]]);
    expect(study.cells.map(v=>v.run_id)).toEqual(['fast0','lean0','fast6','lean6']);
  });
  it('withholds a paired conclusion for a failed, pending, incomplete or mismatched case',()=>{
    for(const status of ['failed','running','queued','cancelled','succeeded']){
      const study=paired();
      Object.assign(study.cells[3]!,{status,completion_xt:null});
      const comparison=inspectionStudy(study)!;
      expect(comparison.ready).toBe(false);
      expect(comparison.rows[1]?.time).toBeNull();
      if(status!=='succeeded')expect(comparison.ids).not.toContain('lean6');
    }
    const study=paired();
    study.cells[3]!.sample_id='unrelated';
    expect(inspectionStudy(study)).toBeNull();
    const mixed=paired();
    mixed.cells[2]!.changes.push({kind:'headcount',people:8});
    expect(inspectionStudy(mixed)).toBeNull();
    const recordedDelay=paired();
    recordedDelay.cells[2]!.changes[0]!.minutes=4;
    expect(inspectionStudy(recordedDelay)).toBeNull();
  });
  it('separates unevaluated and incomplete work, clamps a shrinking page and ignores stale progress',()=>{
    const [a,b,c,d]=paired().cells as [Cell,Cell,Cell,Cell];
    b.completion_xt=null;c.status='queued';d.status='failed';
    expect([a,b,c,d].map(statusOf)).toEqual(['succeeded','incomplete','queued','failed']);
    expect(visibleCells([a,b,c,d],'incomplete','1')).toEqual([b]);
    expect(visibleCells([a,b,c,d],'succeeded','1')).toEqual([a]);
    expect(visibleCells([a,b,c,d],'','6')).toEqual([]);
    expect([0,1,20,21,40,41].map(n=>casePage(40,n,20))).toEqual([0,0,0,20,20,40]);
    const prior={id:'batch',seq:10,finished:false,total:2000,pending:2000,failed:0,cancelled:0};
    const next={...prior,seq:11,pending:1999};
    expect(needsResults(next,prior)).toBe(false);
    for(const change of [{pending:1900},{failed:1},{cancelled:1},{finished:true}]){
      expect(needsResults({...next,...change},prior)).toBe(true);
      expect(needsResults({...next,...change,seq:9},prior)).toBe(false);
      expect(needsResults({...next,...change,id:'other'},prior)).toBe(false);
    }
  });
});

function workspace(config:{viewer?:boolean,run?:typeof origin,query?:Record<string,string>,study?:GetRehearsalResponse,batch?:GetBatchResponse}={}){
  const detail=config.study??config.batch;
  const params=convertToParamMap(detail?{id:detail.id}:{});
  const query=convertToParamMap(config.query??{});
  const route={paramMap:of(params),queryParamMap:of(query),
    snapshot:{routeConfig:{path:config.study?'rehearsals/:id':config.batch?'batches/:id':'analysis'},paramMap:params,queryParamMap:query}};
  TestBed.configureTestingModule({providers:[provideRouter([]),provideHttpClient(),
    {provide:ActivatedRoute,useValue:route},
    {provide:DtSimulationService,useValue:{catalog:()=>of(catalog),run:()=>of(config.run??origin)}},
    {provide:DtOptionService,useValue:{list:()=>of(options),version:()=>of({id:'old',version_no:1,option_id:'plan'})}},
  ]});
  const session=TestBed.inject(SessionStore);
  session.establish({actor:'operator',csrf:'token',expiresAt:Date.now()+300000,permissions:[],
    grants:[{exercise:'x',generation:'g',version:'1',options:[],decisions:[],links:{},
      permissions:['dt.exercise.read',...(config.viewer?[]:['dt.run.execute','dt.option.edit'])]}]});
  session.select('x','g');
  const api=TestBed.inject(ScopedApi);
  const get=vi.spyOn(api,'get').mockImplementation((path:string)=>{
    if(path==='/event-templates')return of({items:[{id:'event',name:'Handover'}],generation:'g'});
    if(path==='/case-sets')return of({items:[{id:'prepared',count:5,method:'fixed',ranges:[],cases:[]}],
      next_cursor:null,total:1,generation:'g'});
    if(path==='/rehearsals/t' && config.study)return of(config.study);
    if(path==='/batches/t' && config.batch)return of(config.batch);
    if(path==='/batches/t/analysis')return new Subject<GetBatchAnalysisResponse>();
    return of({items:[],next_cursor:null,total:0,generation:'g'});
  });
  const post=vi.spyOn(api,'post');
  const fixture=TestBed.createComponent(AnalysisPageComponent);
  fixture.detectChanges();
  fixture.detectChanges();
  return {component:fixture.componentInstance,fixture,get,post,host:fixture.nativeElement as HTMLElement};
}

function rehearsal(status='complete'){
  const control={...origin,id:'first',status:'succeeded',failure_reasons:[],staff_min:120,objective_met:true,
    completion_xt:time(50),baseline_name:'Ready',version:2};
  return {id:'t',version:4,comparable:true,status,control,
    affected:{...control,id:'second',...(status==='failed'?{status:'failed',error_code:'COMPUTATION_FAILED',
      completion_xt:null,staff_min:null,objective_met:null}:{} )},revised:null,
    event_effect:status==='failed'?'unavailable':'no_effect',injection:{id:'event',template:{name:'Handover'},at_xt:time(70)},
    attempts:{control:['first'],affected:['second']},trace:[],revised_trace:[]} as unknown as GetRehearsalResponse;
}

describe('study setup, recovery and access',()=>{
  it('opens a saved run with its earlier version and exact inputs and focuses an out-of-horizon event',()=>{
    const {component,host,post}=workspace({query:entry});
    expect(component.selected).toEqual(['old']);
    expect(component.caseId).toBe('prepared');
    expect(component.input()?.read()).toEqual({baseline_id:'b',objective_id:'obj',deadline_xt:time(60),
      horizon_xt:time(105),max_staff_min:120,max_concurrent_staff:8});
    component.eventId='event';component.eventOffset=76;
    component.launch('rehearsals');
    expect(post).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(host.querySelector('[data-event-offset]'));
    expect(component.message).toContain('0 and 75');
  });
  it('rejects a mismatched saved baseline before displaying the preselected plan',()=>{
    const {component,host}=workspace({query:{...entry,baseline:'other'}});
    expect(component.catalogue.problem()?.code).toBe('INVALID_RESPONSE');
    expect(host.querySelector('app-run-inputs')).toBeNull();
  });
  it('starts the new study from the saved response while its directory refresh is pending',()=>{
    const {component,fixture,post,get}=workspace({query:entry});
    const original=component.currentSet()!;
    const saved={...original,id:'draws',name:'New draws',count:12,method:'seeded' as const,generation:'g'};
    const refresh=new Subject<{items:(typeof original)[];next_cursor:null;total:number;generation:string}>();
    get.mockReturnValueOnce(refresh);
    post.mockReturnValueOnce(of(saved)).mockReturnValueOnce(new Subject());
    Object.assign(component,{caseName:saved.name,caseMode:'sample',activity:'INSPECT',count:12});
    component.create();
    fixture.detectChanges();
    expect(component.sets.busy()).toBe(true);
    expect(component.currentSet()).toEqual(saved);
    expect(component.message).toContain('Case set saved');
    component.launch('batches');
    expect(post).toHaveBeenLastCalledWith('/batches',expect.objectContaining({case_set_id:'draws'}));
    // Completing the read must preserve a subsequent operator selection.
    component.caseId=original.id;
    refresh.next({items:[saved,original],next_cursor:null,total:2,generation:'g'});
    refresh.complete();
    fixture.detectChanges();
    expect(component.currentSet()).toEqual(original);
    expect(component.sets.value()?.map(item=>item.id)).toEqual(['draws',original.id]);
  });
  it('never submits a saved set after access to its directory is denied',()=>{
    const {component,post,get,fixture,host}=workspace({query:entry});
    const saved={...component.currentSet()!,id:'new',name:'New cases',generation:'g'};
    get.mockReturnValueOnce(throwError(()=>new HttpErrorResponse({status:403})));
    post.mockReturnValueOnce(of(saved));
    Object.assign(component,{caseName:saved.name,activity:'INSPECT'});
    component.create();
    fixture.detectChanges();
    expect(component.sets.state()).toBe('denied');
    expect(component.currentSet()).toBeUndefined();
    const run=Array.from(host.querySelectorAll('button')).find(button=>button.textContent?.trim()==='Run paired cases');
    expect(run?.disabled).toBe(true);
    component.launch('batches');
    expect(post).toHaveBeenCalledTimes(1);
  });
  it('keeps invalid case distributions and unsafe seeds out of the request',()=>{
    const {component,post}=workspace();
    Object.assign(component,{caseName:'Samples',caseMode:'sample',activity:'INSPECT'});
    for(const change of [{seed:-1},{seed:2**53},{seed:12,count:0},{count:2001},{count:100,high:0},
      {high:9,law:'discrete',values:'1,1',weights:'0.5,0.5'},{values:'1,2.5'},{values:'1,2',weights:'0.5,0.6'}]){
      Object.assign(component,change);component.create();expect(component.message).toBeTruthy();
    }
    expect(post).not.toHaveBeenCalled();
  });
  it('checks the selected batch again before cancellation and leaves a completed batch intact',()=>{
    const pending={id:'t',version:1,finished:false,total:4,pending:2} as GetBatchResponse;
    const {component,post}=workspace({batch:pending});
    const confirm=vi.spyOn(component.ws,'confirm').mockImplementation(()=>{});
    component.cancellation='short';
    component.cancel(pending);
    expect(confirm).not.toHaveBeenCalled();
    component.cancellation='Cancel only unprocessed cases';
    component.cancel(pending);
    const valid=confirm.mock.calls[0]![3];
    expect(valid()).toBe(true);
    component.batch.value.set({...pending,version:2});
    expect(valid()).toBe(false);
    component.batch.value.set({...pending,finished:true});
    expect(valid()).toBe(false);
    expect(post).not.toHaveBeenCalled();
  });
  it('shows the cancelled batch immediately while the progress refresh is pending',()=>{
    const batch={id:'t',version:1,finished:false,total:4,pending:2,evaluated:2,failed:0,cancelled:0,incomplete:0} as GetBatchResponse;
    const {component,post,get,fixture,host}=workspace({batch});
    const reply=new Subject<GetBatchResponse>(),refresh=new Subject<GetBatchResponse>();
    post.mockReturnValueOnce(reply);
    get.mockReturnValueOnce(refresh);
    const confirm=vi.spyOn(component.ws,'confirm').mockImplementation((_title,_detail,_action,valid,accept)=>{if(valid())accept();});
    component.cancellation='Cancel the outstanding cases';
    const button=host.querySelector<HTMLButtonElement>('.batch-progress .actions button')!;
    button.click();
    fixture.detectChanges();
    expect(button.disabled).toBe(true);
    expect(host.textContent).toContain('Cancelling outstanding cases');
    expect(post).toHaveBeenCalledWith('/batches/t/cancel',{reason:component.cancellation},1);
    const saved={...batch,version:2,finished:true,cancelled_at:time(1),pending:0,cancelled:2};
    reply.next(saved);
    fixture.detectChanges();
    expect(component.batch.state()).toBe('refreshing');
    expect(host.textContent).toContain('2 cancelled');
    expect(host.textContent).not.toContain('Cancel batch');
    expect(document.activeElement).toBe(host.querySelector('[data-progress]'));
    component.cancellation='Cancel the outstanding cases';
    component.cancel(batch);
    refresh.next(saved);
    component.cancel(batch);
    expect(confirm).toHaveBeenCalledOnce();
    expect(post).toHaveBeenCalledOnce();
  });
  it('reloads a failed case after a competing retry and rejects its stale predecessor',()=>{
    const {component,post}=workspace({study:rehearsal()});
    const failed={...cell('fast',0,50,120),status:'failed',retryable:true};
    const matrix={...paired(),cells:[failed],id:'t'};
    component.analysis.value.set(matrix);
    component.analysis.state.set('ready');
    component.search='case-0';component.filter='failed';
    const refresh=vi.spyOn(component,'refreshStudy').mockImplementation(()=>{});
    post.mockReturnValue(throwError(()=>new HttpErrorResponse({status:409,error:{code:'RETRY_UNAVAILABLE'}})));
    component.retry(failed);
    expect(refresh).toHaveBeenCalledOnce();
    expect(component.search).toBe('case-0');expect(component.filter).toBe('failed');
    component.analysis.value.set({...matrix,cells:[{...failed,run_id:'retry',status:'queued',retryable:false}]});
    component.retry(failed);
    expect(post).toHaveBeenCalledOnce();
    expect(post).toHaveBeenCalledWith('/runs/fast0/retry',{},3);
  });
  it('shows no-effect and preserves revision input and focus when a second writer wins',()=>{
    const study=rehearsal();
    const {component,host,get,post}=workspace({study});
    expect(host.textContent).toContain('did not change the original activity timeline');
    expect(component.eventChoices()).toEqual(['first','second']);
    component.revised='new';
    post.mockReturnValue(throwError(()=>new HttpErrorResponse({status:409,error:{code:'VERSION_CONFLICT'}})));
    component.revise(study);
    expect(component.revised).toBe('new');
    expect(post).toHaveBeenCalledWith('/rehearsals/t/revision',{option_version_id:'new'},4);
    expect(document.activeElement).toBe(host.querySelector('[data-revision]'));
    expect(get.mock.calls.filter(([path])=>path==='/rehearsals/t')).toHaveLength(2);
  });
  it('replaces the revision action with the accepted projection before the next read finishes',()=>{
    const study=rehearsal();
    const {component,host,fixture,get,post}=workspace({study});
    const refresh=new Subject<GetRehearsalResponse>();
    const saved={...study,version:5,status:'pending',revised:{...study.affected,id:'third',option_version_id:'new',status:'queued'}};
    post.mockReturnValueOnce(of(saved));
    get.mockReturnValueOnce(refresh);
    component.revised='new';
    component.revise(study);
    fixture.detectChanges();
    expect(component.rehearsal.state()).toBe('refreshing');
    expect(host.textContent).toContain('Revision with identical event');
    expect(host.textContent).toContain('Projected rehearsal · Pending');
    expect(host.querySelector('[data-revision]')).toBeNull();
    component.revise(study);
    expect(post).toHaveBeenCalledOnce();
  });
  it('retries a failed rehearsal once and never sends an unauthorised or unrelated run',()=>{
    const study=rehearsal('failed');
    const {component,post,host}=workspace({study});
    const reply=new Subject<{generation:string}>();
    post.mockReturnValue(reply);
    expect(host.textContent).toContain('Retry failed run');
    expect(component.eventChoices()).toEqual(['first']);
    component.retryRehearsal({...study.affected,id:'other'});
    component.retryRehearsal(study.control);
    expect(post).not.toHaveBeenCalled();
    component.retryRehearsal(study.affected);
    component.retryRehearsal(study.affected);
    expect(post).toHaveBeenCalledOnce();
    expect(post).toHaveBeenCalledWith('/runs/second/retry',{},2);
    reply.next({generation:'g'});reply.complete();
    expect(document.activeElement).toBe(host.querySelector('[data-event-status]'));
  });
  it('keeps a failed study readable without offering a viewer a retry or revision',()=>{
    const study=rehearsal('failed');
    const {component,post,host}=workspace({viewer:true,study});
    expect(host.textContent).toContain('A calculation failed');
    expect(host.textContent).not.toContain('Retry failed run');
    expect(host.querySelector('[data-revision]')).toBeNull();
    component.retryRehearsal(study.affected);
    component.launch('rehearsals');
    expect(post).not.toHaveBeenCalled();
  });
});
