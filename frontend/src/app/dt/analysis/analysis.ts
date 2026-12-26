import { Component, computed, effect, inject, linkedSignal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DatePipe, DecimalPipe, KeyValuePipe, PercentPipe } from '@angular/common';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { forkJoin, of, switchMap } from 'rxjs';
import type {
  CaseSet, Cell, GetBatchAnalysisResponse, GetBatchResponse, GetRecommendationResponse, GetRehearsalResponse,
  CreateInjectionResponse, ListEventTemplatesResponse, Parameter, CreateCaseSetResponse, GetRunResponse,
} from '../../core/openapi';
import { part, XtPipe, LabelPipe } from '../api';
import { Action, collect, formatAssumption, QueryStatusComponent, SubmitProblemComponent, View, Workspace, toggle } from '../planning/state';
import { DtOptionService } from '../options/service';
import { DtSimulationService } from '../runs/service';
import { RunInputsComponent } from '../runs/inputs';
import { PlaybackLauncherComponent } from '../run-playback/launcher';
import { BasisLabelComponent } from '../../shared/primitives';

type Study='batches'|'rehearsals'|'recommendations';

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
  return cells.filter(c=>(!filter || c.status===filter) &&
    (!q || c.name.toLowerCase().includes(q) || c.sample_id.toLowerCase().includes(q) || String(c.case_no)===q));
}

@Component({
  selector:'app-analysis',host:{class:'planning'},
  imports:[FormsModule,RouterLink,DatePipe,DecimalPipe,KeyValuePipe,PercentPipe,LabelPipe,XtPipe,
    QueryStatusComponent,SubmitProblemComponent,RunInputsComponent,PlaybackLauncherComponent,BasisLabelComponent],
  templateUrl:'./analysis.html',styleUrl:'./analysis.css',
})
export class AnalysisPageComponent {
  readonly ws=new Workspace();
  private readonly api=this.ws.api;
  private readonly simulation=inject(DtSimulationService);
  private readonly library=inject(DtOptionService);
  private readonly route=inject(ActivatedRoute);
  private readonly params=toSignal(this.route.paramMap,{requireSync:true});
  private readonly query=toSignal(this.route.queryParamMap,{requireSync:true});
  readonly id=computed(()=>this.params().get('id') || this.query().get('advice') || '');
  readonly kind=computed<Study>(()=>this.route.snapshot.routeConfig?.path?.startsWith('rehearsals')?'rehearsals':
    this.params().get('id')?'batches':'recommendations');
  readonly input=viewChild(RunInputsComponent);
  readonly submit=new Action();
  readonly catalogue=new View(()=>forkJoin({catalog:this.simulation.catalog(),options:this.library.list(),
    events:this.api.get<ListEventTemplatesResponse>('/event-templates')}));
  readonly sets=new View(()=>collect<CaseSet>(this.api,'/case-sets'));
  private readonly historySelection=studyHistory(this.id,this.kind);
  readonly tab=this.historySelection.tab;
  readonly cursor=this.historySelection.cursor;
  readonly history=new View(()=>this.api.get<HistoryPage>('/'+this.tab(),{
    limit:'20',...(this.cursor()?{cursor:this.cursor()}:{})}),()=>this.tab()+this.cursor());
  readonly batch=new View(()=>this.kind()==='batches' && this.id()
    ?this.api.get<GetBatchResponse>('/batches/'+part(this.id())):of(null),this.id);
  readonly detailKey=computed(()=>this.batch.value()?.id===this.id() && this.batch.value()?.finished?
    this.id()+'-'+this.batch.value()?.version:'');
  readonly analysis=new View(()=>this.detailKey()
    ?this.api.get<GetBatchAnalysisResponse>('/batches/'+part(this.id())+'/analysis'):of(null),this.detailKey);
  readonly rehearsal=new View(()=>this.kind()==='rehearsals' && this.id()
    ?this.api.get<GetRehearsalResponse>('/rehearsals/'+part(this.id())):of(null),this.id);
  readonly advice=new View(()=>this.kind()==='recommendations' && this.id()
    ?this.api.get<GetRecommendationResponse>('/recommendations/'+part(this.id())):of(null),this.id);
  selected:string[]=[];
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
  readonly cases=computed(()=>this.analysis.value()?.cells??[]);
  constructor(){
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
    });
  }
  matches(){return visibleCells(this.cases(),this.filter,this.search);}
  rowStatus(row:Entry){
    return studyStatus(row,this.tab(),this.kind(),this.id(),this.batch.value(),this.rehearsal.value());
  }
  nextTab(tab:Study){this.tab.set(tab);this.cursor.set('');}
  select(id:string){this.selected=toggle(this.selected,id);}
  title(id:string){
    return this.analysis.value()?.alternatives.find(o=>o.option_version_id===id)?.name ??
      this.catalogue.value()?.options.find(o=>o.head.id===id)?.name ?? id;
  }
  open(type:Study,id:string){
    if(type==='recommendations')this.ws.go(['analysis'],{advice:id});
    else this.ws.go([type,id]);
  }
  create(){
    this.message='';
    if (!this.ws.can('dt.option.edit'))return;
    const name=this.caseName.trim();
    const values=numbers(this.values);
    const fixed=this.caseMode==='fixed';
    const head=this.variable==='headcount';
    if(!name||(!head&&!this.activity)||(fixed&&!values.length)){
      this.message='Give this set a name and choose the activity and valid case values.';return;
    }
    const range:Parameter={kind:head?'headcount':'duration',unit:head?'people':'min',
      ...(!head?{code:this.activity}:{}),distribution:this.law};
    if(this.law==='uniform'){range.low=this.low;range.high=this.high;}
    if(this.law==='fixed')range.value=this.low;
    if(this.law==='discrete'){
      range.values=values;
      range.weights=numbers(this.weights);
      if(!fixed&&(!values.length || values.length!==range.weights.length || range.weights.some(n=>n<=0) ||
        Math.abs(range.weights.reduce((a,b)=>a+b,0)-1)>1e-10)){
        this.message='Provide one positive weight per distinct value. The weights must sum to one.';return;
      }
    }
    const body=fixed?{name,cases:values.map((v,i)=>({name:'C'+(i+1),changes:[
      head?{kind:'headcount',people:v}:{kind:'duration',code:this.activity,minutes:v}
    ]}))}:{name,seed:this.seed,count:this.count,ranges:[range]};
    this.submit.run(this.api.post<CreateCaseSetResponse>(fixed?'/case-sets':'/case-sets/sample',body),result=>{
      this.sets.refresh();this.caseId=result.id;this.caseName='';this.message='Case set saved. All selected options will use the same realised inputs.';
    });
  }
  launch(type:Study){
    this.message='';
    const input=this.input();
    const conditions=input?.read();
    if(!conditions||!this.ws.can('dt.run.execute'))return;
    const option_version_ids=this.selected.slice();
    if(!this.selected.length){this.message='Select at least one version.';return;}
    if(type==='rehearsals'){
      const time=input?.baseline()?.baseline_xt;
      if(!this.eventId||!time||!Number.isSafeInteger(this.eventOffset)||this.eventOffset<0||
         this.eventOffset>5256000||option_version_ids.length!==1){
        this.message='Select one version and an event, then enter a whole-minute offset.';return;
      }
      const injection={baseline_id:conditions.baseline_id,event_template_id:this.eventId,
        horizon_xt:conditions.horizon_xt,at_xt:new Date(Date.parse(time)+this.eventOffset*60000).toISOString()};
      this.submit.run(this.api.post<CreateInjectionResponse>('/injections',injection).pipe(
        switchMap(i=>this.api.post<GetRehearsalResponse>('/rehearsals',{...conditions,
          option_version_id:option_version_ids[0],injection_id:i.id}))),r=>this.open(type,r.id));
      return;
    }
    if (!this.caseId || (type==='recommendations' && this.selected.length<2)){
      this.message='Choose a case set. Learned recommendations require at least two alternatives.';return;
    }
    this.submit.run(this.api.post<GetBatchResponse|GetRecommendationResponse>('/'+type,
      {...conditions,case_set_id:this.caseId,option_version_ids}),r=>{this.history.refresh();this.open(type,r.id);});
  }
  cancel(batch:GetBatchResponse){
    const reason=this.cancellation.trim();
    if(reason.length<10){this.message='Explain the cancellation in at least 10 characters.';return;}
    if(!this.ws.can('dt.run.execute')||batch.finished)return;
    this.ws.confirm('Cancel outstanding cases?',reason,'Cancel batch',()=>this.batch.value()?.id===batch.id&&!this.batch.value()?.finished,
      ()=>this.submit.run(this.api.post<GetBatchResponse>('/batches/'+part(batch.id)+'/cancel',{reason},batch.version),()=>{
        this.batch.refresh();this.cancellation='';this.history.refresh();
      }));
  }
  retry(cell:Cell){
    if(!cell.retryable||!this.ws.can('dt.run.execute'))return;
    this.submit.run(this.api.post<GetRunResponse>('/runs/'+part(cell.run_id)+'/retry',{},cell.version),()=>{
      this.batch.refresh();this.analysis.refresh();this.history.refresh();
    });
  }
  revise(item:GetRehearsalResponse){
    if(!this.revised||!this.ws.can('dt.run.execute')||item.revised)return;
    this.submit.run(this.api.post<GetRehearsalResponse>('/rehearsals/'+part(item.id)+'/revision',
      {option_version_id:this.revised},item.version),()=>{this.rehearsal.refresh();this.history.refresh();});
  }
}
