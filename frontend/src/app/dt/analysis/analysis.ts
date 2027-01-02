import { IconComponent } from '../../shared/icon';
import { ObjectiveOutcomePipe } from '../runs/objective';
import { Component, ElementRef, computed, effect, inject, linkedSignal, untracked, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DatePipe, DecimalPipe, KeyValuePipe, PercentPipe } from '@angular/common';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { takeUntilDestroyed, toObservable, toSignal } from '@angular/core/rxjs-interop';
import { auditTime, forkJoin, map, of, skip, switchMap } from 'rxjs';
import type {
  CaseSet, Cell, GetBatchAnalysisResponse, GetBatchResponse, GetRecommendationResponse, GetRehearsalResponse,
  CreateInjectionResponse, ListEventTemplatesResponse, Parameter, CreateCaseSetResponse, GetRunResponse, Projection,
} from '../../core/openapi';
import { DtStreamService } from '../../core/stream';
import { InvalidPayload } from '../../core/identity';
import { part, XtPipe, LabelPipe } from '../api';
import { Action, collect, duration, exact, formatAssumption, margin, QueryStatusComponent, SubmitProblemComponent, View, Workspace, toggle } from '../planning/state';
import { DtOptionService, type Option, type Version } from '../options/service';
import { SelectionPickerComponent, type PickerSettings } from '../planning/selection-picker';
import { matchingPlans } from '../runs/selection';
import { DtSimulationService, type Run } from '../runs/service';
import { RunInputsComponent } from '../runs/inputs';
import { ExerciseCalendar, exerciseInput } from '../exercise-time';
import { PlaybackLauncherComponent } from '../run-playback/launcher';
import { BasisLabelComponent } from '../../shared/primitives';
import { DepthBarComponent } from '../../shared/depth-bar';
import { DistributionComponent } from './distribution';
import { SampleReplayComponent } from './sample-replay';
import { describeSuggestion } from './suggestion';
import { casePage, inspectionStudy, needsResults, statusOf } from './evidence';

type Study='batches'|'rehearsals'|'recommendations';

// A study submits immutable version IDs. The authorised run already contains
// the exact option ID and revision number, even after an editor saves a new
// head. Do not fetch an arbitrary version using untrusted query parameters.
type StudyChoice=Pick<Option,'id'|'name'>&{head:Pick<Version,'id'|'version_no'>};
export function studyChoices(options:Option[],version:Version|null,run:Run|null,history:Run[],consider:string[]){
  const choices:StudyChoice[]=options.map(option=>({
    id:option.id,name:option.name,head:version && option.id===version.option_id?version:option.head,
  }));
  const selected=version?[version.id]:[];
  const requested=[...new Set(consider)].filter(id=>id!==version?.id);
  const matched=new Map(matchingPlans(history,run??undefined).map(r=>[r.option_version_id,r]));
  const available=new Map(options.map(option=>[option.id,option]));
  let unavailable=0;
  for(const id of requested.slice(0,7)){
    const pinned=matched.get(id),option=pinned && available.get(pinned.option_id);
    if(!pinned || !option || !id || !Number.isInteger(pinned.version_no) || pinned.version_no<1){
      unavailable++;continue;
    }
    const present=choices.find(choice=>choice.head.id===id);
    if(present && (present.id!==option.id || present.head.version_no!==pinned.version_no))throw new InvalidPayload();
    if(!present)choices.push({id:option.id,name:option.name,head:{id,version_no:pinned.version_no}});
    selected.push(id);
  }
  return {options:choices,selected,unavailable,excess:Math.max(0,requested.length-7)};
}

export function studyHistory(id:()=>string,kind:()=>Study){
  // Only a new study should override the tab a reader selected during live updates.
  const tab=linkedSignal<Study>(()=>id()?kind():'batches');
  const cursor=linkedSignal<string>(()=>{id();tab();return '';});
  return {tab,cursor};
}
type Entry={id:string;title:string;created_at:string;status:string;baseline_id:string};
type HistoryPage={generation:string;data_origin?:string;items:Entry[];next_cursor:string|null;total:number};

// History can predate the last progress poll. Only reconcile the selected row
// with a terminal detail for this exact study, leaving the server page intact.
export function studyStatus(row:Pick<Entry,'id'|'status'>,tab:Study,kind:Study,id:string,
  batch:Pick<GetBatchResponse,'id'|'finished'|'cancelled_at'|'failed'>|null|undefined,
  rehearsal:Pick<GetRehearsalResponse,'id'|'status'>|null|undefined){
  if(tab!==kind || row.id!==id || row.status!=='pending')return row.status;
  if(kind==='batches' && batch?.id===id && batch.finished){
    if(batch.cancelled_at!=null)return 'cancelled';
    return batch.failed?'failed':'complete';
  }
  if(kind==='rehearsals' && rehearsal?.id===id)return rehearsal.status;
  return row.status;
}

export function attemptCount(count:number){
  return count+' '+(count===1?'attempt':'attempts');
}

export function numbers(text:string):number[] {
  const pieces=text.split(',').map(x=>x.trim());
  if (pieces.some(x=>!x || !/^\d+(\.\d+)?$/.test(x) || !Number.isFinite(Number(x)))) return [];
  return pieces.map(Number);
}

export function visibleCells<T extends Pick<Cell,'name'|'sample_id'|'case_no'|'status'>>(cells:T[],filter:string,search:string) {
  const q=search.trim().toLowerCase();
  return cells.filter(c=>(!filter || statusOf(c)===filter) &&
    (!q || (/^\d+$/.test(q)? String(c.case_no)===q :
      c.name.toLowerCase().includes(q) || c.sample_id.toLowerCase().includes(q))));
}

@Component({
  selector:'app-analysis',host:{class:'planning'},
  imports:[IconComponent,FormsModule,RouterLink,DatePipe,DecimalPipe,KeyValuePipe,PercentPipe,LabelPipe,ObjectiveOutcomePipe,XtPipe,
    QueryStatusComponent,SubmitProblemComponent,RunInputsComponent,PlaybackLauncherComponent,BasisLabelComponent,SelectionPickerComponent,
    DepthBarComponent,DistributionComponent,SampleReplayComponent],
  templateUrl:'./analysis.html',styleUrls:['./analysis.css','../planning/picker-choice.css'],
})
export class AnalysisPageComponent {
  private readonly calendar=inject(ExerciseCalendar);
  readonly ws=new Workspace();
  private readonly api=this.ws.api;
  private readonly simulation=inject(DtSimulationService);
  private readonly library=inject(DtOptionService);
  private readonly route=inject(ActivatedRoute);
  private readonly stream=inject(DtStreamService,{optional:true});
  private readonly host=inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly params=toSignal(this.route.paramMap,{requireSync:true});
  private readonly query=toSignal(this.route.queryParamMap,{requireSync:true});
  readonly id=computed(()=>this.params().get('id') || this.query().get('advice') || '');
  readonly kind=computed<Study>(()=>this.route.snapshot.routeConfig?.path?.startsWith('rehearsals')?'rehearsals':
    this.params().get('id')?'batches':'recommendations');
  readonly input=viewChild(RunInputsComponent);
  readonly submit=new Action();
  readonly origin=computed(()=>{
    const q=this.query();
    return {option:q.get('option')||'',version:q.get('version')||'',run:q.get('run')||'',baseline:q.get('baseline')||'',
      alternatives:q.get('study')==='alternatives',consider:q.getAll('consider')};
  });
  readonly returnRun=computed(()=>this.query().get('returnRun'));
  readonly catalogue=new View(()=>{
    const origin=this.origin();
    const consider=origin.alternatives && origin.run && this.ws.can('dt.run.execute')?origin.consider:[];
    return forkJoin({catalog:this.simulation.catalog(),options:this.library.list(),
      events:this.api.get<ListEventTemplatesResponse>('/event-templates'),
      version:origin.option && origin.version?this.library.version(origin.option,origin.version):of(null),
      run:origin.run?this.simulation.run(origin.run):of(null),
      history:consider.length?this.simulation.runs():of([] as Run[]),
    }).pipe(map(data=>{
      const {run,version,options,history,...rest}=data;
      if((origin.version && (!version || version.option_id!==origin.option ||
           !options.some(option=>option.id===origin.option))) ||
          (origin.alternatives && (!run || !version || run.status!=='succeeded' || run.version_no!==version.version_no)) ||
          (run && (run.option_id!==origin.option || run.option_version_id!==origin.version ||
            run.run_generation!==this.ws.scope.generation || run.baseline_id!==origin.baseline)))throw new InvalidPayload();
      return {...rest,run,version,...studyChoices(options,version,run,history,consider)};
    }));
  },()=>JSON.stringify(this.origin()));
  readonly sets=new View(()=>!this.id() ? collect<CaseSet>(this.api,'/case-sets'):of([] as CaseSet[]),this.id);
  private readonly historySelection=studyHistory(this.id,this.kind);
  readonly tab=this.historySelection.tab;
  readonly cursor=this.historySelection.cursor;
  readonly history=new View(()=>this.api.get<HistoryPage>('/'+this.tab(),{
    limit:'20',...(this.cursor()?{cursor:this.cursor()}:{})}),()=>this.tab()+this.cursor());
  readonly batch=new View(()=>this.kind()==='batches' && this.id()
    ?this.api.get<GetBatchResponse>('/batches/'+part(this.id())).pipe(exact<GetBatchResponse>(this.id())):of(null),this.id);
  readonly detailKey=computed(()=>this.batch.value()?.id===this.id()?this.id():'');
  readonly analysis=new View(()=>this.detailKey()
    ?this.api.get<GetBatchAnalysisResponse>('/batches/'+part(this.id())+'/analysis')
      .pipe(exact<GetBatchAnalysisResponse>(this.id())):of(null),this.detailKey);
  readonly inspection=computed(()=>inspectionStudy(this.analysis.value()));
  readonly hasCharts=computed(()=>this.analysis.value()?.alternatives.some(option=>
    option.attainment.frequency!=null || option.finish_min.count>0 || option.effort_staff_min.count>0));
  readonly reference=new View(()=>{
    const key=this.inspection()?.reference;
    return key?this.simulation.run(key).pipe(map(run=>{
      const study=this.analysis.value();
      if(run.baseline_id!==study?.baseline_id || run.objective_id!==study.objective_id ||
        run.horizon_xt!==study.horizon_xt || run.run_generation!==study.generation ||
        run.conditions['injection_id']!=null || run.conditions['case_set_id']!==study.case_set_id)throw new InvalidPayload();
      return run;
    })):of(null);
  },()=>this.inspection()?.reference??'');
  readonly rehearsal=new View(()=>this.kind()==='rehearsals' && this.id()
    ?this.api.get<GetRehearsalResponse>('/rehearsals/'+part(this.id())).pipe(exact<GetRehearsalResponse>(this.id())):of(null),this.id);
  readonly advice=new View(()=>this.kind()==='recommendations' && this.id()
    ?this.api.get<GetRecommendationResponse>('/recommendations/'+part(this.id())).pipe(exact<GetRecommendationResponse>(this.id())):of(null),this.id);
  readonly suggestion=computed(()=>{
    const saved=this.advice.value();
    return saved?describeSuggestion(saved.recommended_option_version_id,saved.candidates):null;
  });
  selected:string[]=[];
  readonly versionSettings:PickerSettings<StudyChoice>={
    noun:'version',label:'Option versions',dialog:'Choose option versions',region:'Available versions',
    placeholder:'Plan name or version',limit:8,idFor:option=>option.head.id,
    search:(options,term)=>{
      const query=term.trim().toLowerCase();
      return query?options.filter(o=>(o.name+' v'+o.head.version_no).toLowerCase().includes(query)):options;
    },
  };
  caseId='';
  eventId='';
  eventOffset=5;
  revised='';
  caseMode='fixed';
  caseName='';
  variable='duration';
  activity='';
  law:'uniform'|'discrete'|'fixed'='uniform';
  count=1000;
  seed=1;
  low=0;
  high=7;
  values='0, 2, 5, 6, 7';
  weights='0.2, 0.2, 0.2, 0.2, 0.2';
  cancellation='';
  message='';
  filter='';
  search='';
  offset=0;
  readonly pageSize=20;
  readonly sections:Study[]=['batches','rehearsals','recommendations'];
  readonly attemptCount=attemptCount;
  readonly formatAssumption=formatAssumption;
  readonly statusOf=statusOf;
  readonly margin=margin;
  readonly cases=computed(()=>this.analysis.value()?.cells??[]);
  readonly eventChoices=computed(()=>{
    const r=this.rehearsal.value();
    if(!r?.comparable)return [];
    return [r.control,r.affected,r.revised].filter((v):v is Projection=>v?.status==='succeeded').map(v=>v.id);
  });
  private prepared?:RunInputsComponent;
  constructor(){
    if(this.stream){
      // Coalesce worker bursts. Polling below also covers a disconnected stream.
      toObservable(this.stream.changed).pipe(skip(1),auditTime(750),takeUntilDestroyed()).subscribe(()=>{
        const batch=this.batch.value(),study=this.rehearsal.value();
        if(batch?.finished && batch.failed && !this.batch.busy())this.batch.refresh();
        if(study && study.status!=='pending' && (!study.revised || study.status==='failed') &&
          !this.rehearsal.busy())this.rehearsal.refresh();
      });
    }
    effect(()=>{
      const batch=this.batch.value(),shown=this.analysis.value();
      if(batch && shown && needsResults(batch,shown) && !this.analysis.busy() && !this.analysis.problem()){
        untracked(()=>this.analysis.refresh());
      }
    });
    effect(()=>{
      const data=this.catalogue.value(),input=this.input();
      if(!data || !input || this.prepared===input)return;
      this.prepared=input;
      this.selected=[...data.selected];
      if(data.run){
        const r=data.run;
        input.form.patchValue({baseline_id:r.baseline_id,objective_id:r.objective_id,
          horizon:duration(r.baseline_xt,r.horizon_xt),deadline:exerciseInput(r.deadline_xt,this.calendar.offset()),
          staff:r.resources.max_concurrent_staff,unit:'minutes',effort:r.resources.max_staff_min?.toString()??''});
      }
    });
    effect(()=>{
      const sets=this.sets.value();
      if(sets && !this.caseId)this.caseId=sets.find(s=>s.method==='fixed' && s.count===5)?.id??'';
    });
    effect(cleanup=>{
      const batch=this.batch.value();
      const rehearsal=this.rehearsal.value();
      if ((batch&&!batch.finished) || (rehearsal?.status==='pending')){
        const timer=setInterval(()=>{
          const view=batch?this.batch:this.rehearsal;
          if(!view.busy()&&!view.problem())view.refresh();
        },2000);
        cleanup(()=>clearInterval(timer));
      }
    });
    effect(()=>{
      this.id();
      this.offset=0;
      this.search='';
      this.filter='';
      this.revised='';
      this.cancellation='';
      this.submit.problem.set(null);
      this.message='';
    });
  }
  matches(){return visibleCells(this.cases(),this.filter,this.search);}
  page(count:number){return casePage(this.offset,count,this.pageSize);}
  currentSet(){return this.sets.value()?.find(s=>s.id===this.caseId);}
  private focus(selector:string){this.host.nativeElement.querySelector<HTMLElement>(selector)?.focus();}
  rowStatus(row:Entry){
    return studyStatus(row,this.tab(),this.kind(),this.id(),this.batch.value(),this.rehearsal.value());
  }
  nextTab(tab:Study){this.tab.set(tab);this.cursor.set('');}
  select(id:string){
    if(this.selected.length<this.versionSettings.limit || this.selected.includes(id))this.selected=toggle(this.selected,id);
  }
  selectionTitles(options:StudyChoice[]){
    return this.selected.map(id=>{
      const choice=options.find(o=>o.head.id===id);
      return choice?choice.name+' · v'+choice.head.version_no:'Unavailable version';
    });
  }
  title(id:string){
    return this.analysis.value()?.alternatives.find(o=>o.option_version_id===id)?.name ??
      this.catalogue.value()?.options.find(o=>o.head.id===id)?.name ?? id;
  }
  open(type:Study,id:string){
    if(type==='recommendations'){
      const source=this.catalogue.value()?.run;
      this.ws.go(['analysis'],source?{advice:id,returnRun:source.id}:{advice:id});
    }
    else this.ws.go([type,id]);
  }
  create(){
    this.message='';
    if (!this.ws.can('dt.option.edit')||this.submit.busy())return;
    const name=this.caseName.trim();
    const values=numbers(this.values);
    const fixed=this.caseMode==='fixed';
    const head=this.variable==='headcount';
    if(!name||(!head&&!this.activity)||(fixed&&!values.length)){
      this.message='Give this set a name and choose the activity and valid case values.';return;
    }
    const valid=(n:number)=>Number.isFinite(n) && n>=(head?1:0) && n<=(head?10000:1440);
    const whole=(n:number)=>Number.isInteger(n) && valid(n);
    if(!fixed && (!Number.isSafeInteger(this.seed) || this.seed<0 ||
        !Number.isInteger(this.count) || this.count<1 || this.count>2000)){
      this.message='Use a non-negative whole seed and 1 to 2,000 whole cases.';return;
    }
    if((fixed || this.law==='discrete')?values.some(n=>!whole(n)):
       this.law==='fixed'?!whole(this.low):!valid(this.low)||!valid(this.high)||this.high<=this.low){
      this.message=head?'Use 1 to 10,000 people. Uniform bounds must increase.':
        'Use 0 to 1,440 minutes. Uniform bounds must increase. Fixed and discrete values must be whole numbers.';return;
    }
    const range:Parameter={kind:head?'headcount':'duration',unit:head?'people':'min',
      ...(!head?{code:this.activity}:{}),distribution:this.law};
    if(this.law==='uniform'){range.low=this.low;range.high=this.high;}
    if(this.law==='fixed')range.value=this.low;
    if(this.law==='discrete'){
      range.values=values;
      range.weights=numbers(this.weights);
      if(!fixed&&(!values.length || new Set(values).size!==values.length || values.length!==range.weights.length || range.weights.some(n=>n<=0) ||
        Math.abs(range.weights.reduce((a,b)=>a+b,0)-1)>=1e-10)){
        this.message='Provide one positive weight per distinct value. The weights must sum to one.';return;
      }
    }
    const body=fixed?{name,cases:values.map((v,i)=>({name:'C'+(i+1),changes:[
      head?{kind:'headcount',people:v}:{kind:'duration',code:this.activity,minutes:v}
    ]}))}:{name,seed:this.seed,count:this.count,ranges:[range]};
    this.submit.run(this.api.post<CreateCaseSetResponse>(fixed?'/case-sets':'/case-sets/sample',body),result=>{
      // The scoped create response already contains the committed cases. Keep
      // them selectable while the full, possibly paginated, list is in flight.
      this.sets.value.update(sets=>[...(sets??[]).filter(s=>s.id!==result.id),result]);
      this.caseId=result.id;
      this.caseName='';
      this.sets.refresh();
      this.message='Case set saved. All selected options will use the same realised inputs.';
    });
  }
  launch(type:Study){
    this.message='';
    if(this.submit.busy()||!this.ws.can('dt.run.execute'))return;
    const input=this.input();
    const conditions=input?.read();
    if(!conditions)return;
    const option_version_ids=this.selected.slice();
    if(!this.selected.length){this.message='Select at least one version.';return;}
    if(this.selected.length>this.versionSettings.limit || this.selected.some(id=>!this.catalogue.value()?.options.some(o=>o.head.id===id))){
      this.message='Choose up to eight listed option versions.';return;
    }
    if(type==='rehearsals'){
      const time=input?.baseline()?.baseline_xt;
      if(!this.ws.can('dt.option.edit'))return;
      if(!this.catalogue.value()?.events.items.some(event=>event.id===this.eventId) ||
          !time || option_version_ids.length!==1){
        this.message='Select one version and a prepared event.';return;
      }
      const limit=duration(time,conditions.horizon_xt);
      if(!Number.isSafeInteger(this.eventOffset)||this.eventOffset<0||this.eventOffset>limit){
        this.message='Enter a whole-minute event offset between 0 and '+limit+'.';
        this.focus('[data-event-offset]');return;
      }
      const injection={baseline_id:conditions.baseline_id,event_template_id:this.eventId,
        horizon_xt:conditions.horizon_xt,at_xt:new Date(Date.parse(time)+this.eventOffset*60000).toISOString()};
      this.submit.run(this.api.post<CreateInjectionResponse>('/injections',injection).pipe(
        switchMap(i=>this.api.post<GetRehearsalResponse>('/rehearsals',{...conditions,
          option_version_id:option_version_ids[0],injection_id:i.id}))),r=>this.open(type,r.id));
      return;
    }
    const set=this.currentSet();
    if (!set || (type==='recommendations' && this.selected.length<2)){
      this.message='Choose a case set. Learned recommendations require at least two alternatives.';return;
    }
    if(type==='batches'&&set.count*this.selected.length>4000){
      this.message='Choose fewer options or cases. A batch can contain at most 4,000 runs.';return;
    }
    this.submit.run(this.api.post<GetBatchResponse|GetRecommendationResponse>('/'+type,
      {...conditions,case_set_id:this.caseId,option_version_ids}),r=>{this.history.refresh();this.open(type,r.id);});
  }
  cancel(batch:GetBatchResponse){
    const reason=this.cancellation.trim();
    const valid=()=>this.id()===batch.id && this.batch.value()?.id===batch.id &&
      this.batch.value()?.version===batch.version && !this.batch.value()?.finished &&
      !this.batch.problem() && !this.submit.busy() && this.ws.can('dt.run.execute');
    if(this.batch.state()!=='ready' || batch.finished || !valid())return;
    if(reason.length<10){this.message='Explain the cancellation in at least 10 characters.';this.focus('[data-cancel-reason]');return;}
    this.message='';
    this.ws.confirm('Cancel outstanding cases?',reason,'Cancel batch',valid,()=>{
      this.message='Cancelling outstanding cases…';
      const request=this.api.post<GetBatchResponse>('/batches/'+part(batch.id)+'/cancel',{reason},batch.version)
        .pipe(exact<GetBatchResponse>(batch.id),map(saved=>{
          if(!saved.finished || !saved.cancelled_at)throw new InvalidPayload();
          return saved;
        }));
      this.submit.run(request,saved=>{
        if(this.id()!==batch.id)return;
        this.batch.load(of(saved));
        this.refreshStudy();this.cancellation='';this.message='Outstanding cases cancelled. Completed results remain available.';
        this.focus('[data-progress]');
      },()=>{
        if(this.id()!==batch.id)return;
        this.message='';
        this.recover(batch.id,'[data-cancel-reason]');
      });
    });
  }
  refreshStudy(){
    if(this.kind()==='batches'){
      this.batch.refresh();
      if(this.detailKey())this.analysis.refresh();
    } else if(this.kind()==='rehearsals')this.rehearsal.refresh();
    this.history.refresh();
  }
  private recover(id:string,focus:string){
    if(this.id()!==id || !this.ws.can('dt.run.execute'))return;
    this.focus(focus);
    if(this.submit.problem()?.code==='INVALID_RESPONSE')this.refreshStudy();
    if(['VERSION_CONFLICT','RETRY_UNAVAILABLE','REHEARSAL_CHANGED','BATCH_FINAL'].includes(this.submit.problem()?.code??'')){
      this.refreshStudy();
      this.message='Another action changed this study. Review the current attempts before continuing.';
    }
  }
  retry(cell:Cell){
    const id=this.id();
    if(!cell.retryable || this.analysis.value()?.id!==id || this.analysis.busy() || this.submit.busy() ||
      !this.cases().some(c=>c.run_id===cell.run_id && c.retryable && c.version===cell.version) ||
      !this.ws.can('dt.run.execute'))return;
    this.message='';
    this.submit.run(this.api.post<GetRunResponse>('/runs/'+part(cell.run_id)+'/retry',{},cell.version),()=>{
      if(this.id()!==id)return;
      this.refreshStudy();
      this.message='Retry submitted for '+cell.name+'. The failed attempt remains in its history.';
      this.focus('[data-case-search]');
    },()=>this.recover(id,'[data-case-search]'));
  }
  retryRehearsal(run:Projection){
    const current=this.rehearsal.value();
    if(!current || current.id!==this.id() || this.rehearsal.busy() || this.submit.busy() || !current.comparable ||
      !this.ws.can('dt.run.execute') || ![current.control,current.affected,current.revised].some(v=>
        v?.id===run.id && v.version===run.version && v.status==='failed'))return;
    this.message='';
    this.submit.run(this.api.post<GetRunResponse>('/runs/'+part(run.id)+'/retry',{},run.version),()=>{
      if(this.id()!==current.id)return;
      this.refreshStudy();this.message='Retry submitted with the same saved conditions.';
      this.focus('[data-event-status]');
    },()=>this.recover(current.id,'[data-event-status]'));
  }
  revise(item:GetRehearsalResponse){
    if(!this.revised || !this.ws.can('dt.run.execute') || item.revised || this.submit.busy() ||
      item.id!==this.id() || item.status!=='complete' || !item.comparable ||
       this.rehearsal.state()!=='ready' || this.rehearsal.value()!==item)return;
    if(this.revised===item.affected.option_version_id ||
        !this.catalogue.value()?.options.some(o=>o.head.id===this.revised)){
      this.message='Choose a different saved plan version.';this.focus('[data-revision]');return;
    }
    this.message='';
    const option_version_id=this.revised;
    const request=this.api.post<GetRehearsalResponse>('/rehearsals/'+part(item.id)+'/revision',
      {option_version_id},item.version).pipe(exact<GetRehearsalResponse>(item.id),map(saved=>{
        if(saved.revised?.option_version_id!==option_version_id)throw new InvalidPayload();
        return saved;
      }));
    this.submit.run(request,saved=>{
      if(this.id()!==item.id)return;
      this.rehearsal.load(of(saved));
      this.refreshStudy();this.focus('[data-event-status]');
    },()=>this.recover(item.id,'[data-revision]'));
  }
}
