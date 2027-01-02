import { LiveTime } from '../../shared/live-time';
import { StepControls } from '../../shared/step-controls';
import { IconComponent } from '../../shared/icon';
import { ObjectiveOutcomePipe } from '../runs/objective';
import { PlaybackLauncherComponent } from '../run-playback/launcher';
import { Component, computed, effect, inject, signal } from '@angular/core';
import { DatePipe, JsonPipe } from '@angular/common';
import { toSignal, takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { forkJoin, of } from 'rxjs';
import { DtStreamService } from '../../core/stream';
import type { Entry, Note } from '../../core/openapi';
import { BasisLabelComponent, EffortPipe } from '../../shared/primitives';
import { ExerciseSimulationEntry } from '../run-playback/exercise-entry';
import { LabelPipe, XtPipe } from '../api';
import { OriginalReportDialogComponent } from '../fusion/report';
import { DtDecisionService } from '../decisions/service';
import { DtSimulationService } from '../runs/service';
import { QueryStatusComponent, View, Workspace, timeChange } from '../planning/state';
import { ExerciseCalendar, inputInstant, type CalendarOffset } from '../exercise-time';
import { PlanTotalsComponent, type PlanTotal } from '../planning/totals';
import { DtReviewService } from './service';
import { NoteTarget, ReviewNoteDialogComponent } from './note';
import { OutcomeReportComponent } from './outcome-report';
import { plannedTeams, teamTime, workChange } from './team-time';
import { ReceiptVarianceComponent } from './receipt-variance';
import { manualPackage } from './observation';
import { TrainingObservationsComponent } from './training-observations';
import { DeadlineAxisComponent } from '../comparisons/deadline-axis';
import { axisEnd, axisOffset } from '../comparisons/timeline';

export function timelineBounds(from:string,to:string,offset:CalendarOffset=null){
  const start=from?inputInstant(from,offset):null;
  const end=to?inputInstant(to,offset):null;
  if ((from&&!start) || (to&&!end))return null;
  const first=start?Date.parse(start):-Infinity;
  const last=end?Date.parse(end):Infinity;
  return first<=last?{first,last}:null;
}

function objectFields(value:unknown):Record<string,unknown>{
  return value && typeof value==='object' && !Array.isArray(value)?value as Record<string,unknown>:{};
}

export function sourceFields(row:Record<string,unknown>){
  const sources=objectFields(row['field_sources']);
  return Object.entries(objectFields(row['fields'])).map(([name,value])=>{
    const source=objectFields(sources[name]);
    return {name,value:value==null?'Unknown':typeof value==='object'?JSON.stringify(value):String(value),
      source:source['source'],freshness:source['freshness'],report:source['report_id'],
      observed:typeof source['observed_xt']==='string'?source['observed_xt']:null,
      received:typeof source['received_xt']==='string'?source['received_xt']:null};
  });
}

export function adjacent(times:number[],at:number,direction:1|-1) {
  return (direction===1?times:[...times].reverse()).find(t=>(t-at)*direction>0);
}
export function minutesRemaining(value:number|null) {
  if (value==null) return 'No outcome observed';
  if (value===0) return 'On deadline';
  return Math.abs(value)+' min '+(value>0?'remaining':'late');
}

@Component({
  selector:'app-review-page',host:{class:'planning'},
  imports:[LiveTime, StepControls,IconComponent,JsonPipe,DatePipe,RouterLink,LabelPipe,ObjectiveOutcomePipe,XtPipe,EffortPipe,BasisLabelComponent,QueryStatusComponent,ExerciseSimulationEntry,DeadlineAxisComponent,PlanTotalsComponent,OutcomeReportComponent,TrainingObservationsComponent,ReceiptVarianceComponent,PlaybackLauncherComponent],
  templateUrl:'./review.html',
  styles:`
    .review-rows {max-height:27rem;overflow:auto;scrollbar-gutter:stable;overscroll-behavior:contain;padding:4px 8px 4px 4px}
    .review-rows:focus-visible {outline-offset:0}
    .review-rows article.at-cursor {background:var(--selected);box-shadow:inset 3px 0 var(--blue)}
    .review-rows .receipt {font-size:13px;color:var(--muted)}
    .review-rows button.quiet {text-align:left;justify-content:flex-start;padding-inline:6px}
    .review-rows details {margin-block-start:8px}
    .review-rows + details {margin-block-start:14px}
    .provenance {margin:0 0 8px;border-top:1px solid var(--line);padding-top:8px}
    .provenance dt {font-size:13px;color:var(--muted)}
    .provenance dd {margin:0}
    .provenance .soft {display:block}
    .history .history-grid {margin-block-start:14px}
    .history .history-grid > div {min-width:0;border:1px solid var(--line);border-radius:12px;padding:12px}
    .review-selection {margin-bottom:16px}
    .review-selection .verification {grid-column:1/-1;border:0;background:transparent;padding:0;font-size:.875rem;color:var(--muted)}
    .verification summary {width:fit-content;max-width:100%;min-height:32px;padding:5px 0;line-height:1.5}
    .verification app-icon {color:#157257;vertical-align:middle;margin-right:5px}
    .verification time {font-variant-numeric:tabular-nums;white-space:nowrap}
    .verification-list {display:flex;gap:6px 24px;flex-wrap:wrap}
    .verification-list span {display:flex;gap:6px;flex-wrap:wrap}
    .review-rows .receipt {font-weight:550;font-variant-numeric:tabular-nums}
    .cursor-controls {justify-content:space-between;margin-top:10px}
    .cursor-controls .quiet {border:1px solid var(--line)}
    .history .historical-filters {padding:14px 16px;background:#f4f8fd;border-radius:12px}
    .bar-labels strong {color:var(--aqua);background:var(--selected);font-size:14px;padding:2px 10px;border-radius:8px}
    .history h3 {font-size:16px;margin:0 0 10px}
    .historical-filters {display:grid;grid-template-columns:repeat(auto-fit,minmax(min(218px,100%),1fr));align-items:end;gap:10px 14px;margin-block:16px}
    .historical-filters button {justify-self:start;min-height:44px}
    .compare-times {margin-block:16px}
    .work-amount {display:block;font-weight:600}
    .work-help {color:var(--muted);font-size:.9rem;line-height:1.5}
    .comparison small,.compare-times small {display:block;color:var(--muted);font-size:.82rem}
    @media (max-width:759px) {
      .comparison caption {display:block;width:100%}
      .comparison td[data-label] {display:grid;grid-template-columns:minmax(0,1fr);justify-items:start}
      .comparison td[data-label]::before {font-weight:600}
      .comparison tr th {border-radius:6px;background:var(--field);padding:8px}
    }
    .time-row {display:grid;grid-template-columns:5.5rem minmax(0,1fr);gap:10px;align-items:center;font-size:14px}
    .time-row .timeline-rail {margin-block:4px}
    .time-row .deadline {transform:translateX(-1px)}
    .time-row app-deadline-axis {margin-block-start:0}
    .note {padding:12px 0;border-top:1px solid var(--line)}
    .note:last-child {padding-bottom:0}
    .review-rows article {padding:10px 12px;border-radius:9px}
    .review-rows article + article {margin-top:8px}
    .review-rows article:not(.at-cursor) {background:var(--field)}
    .review-rows article p {margin:.35rem 0}
    .cursor {font-variant-numeric:tabular-nums;color:var(--blue)}
    .at {width:100%;accent-color:var(--blue);min-height:44px}
    .history {margin-top:1rem}
    @media (max-width:600px) {
      .history .history-grid > div {padding:8px}
      .review-rows article {padding:8px}
      .history .historical-filters {padding:10px}
      .cursor-controls .quiet {padding-inline:9px}
    }
    .history[open] {border-block-start:1px solid var(--line);padding-top:1rem}
  `,
})
export class ReviewPageComponent {
  readonly ws=new Workspace();
  private service=inject(DtReviewService);
  private decisions=inject(DtDecisionService);
  private simulation=inject(DtSimulationService);
  private stream=inject(DtStreamService);
  readonly exerciseTitle=computed(()=>{
    const item=this.stream.status.value();
    return item?.generation===this.ws.scope.generation?item.code+' · '+item.name:this.ws.scope.exercise;
  });
  private params=toSignal(inject(ActivatedRoute).queryParamMap,{requireSync:true});
  readonly history=new View(()=>this.decisions.list(),undefined,true);
  private pinned=signal('');
  readonly id=computed(()=>this.params().get('decision')??this.pinned());
  constructor(){
    // A newer decision must not silently replace a reviewer’s selected revision.
    effect(()=>{
      const explicit=this.params().get('decision');
      const current=this.history.value()?.find(d=>d.current)?.id;
      if(explicit)this.pinned.set(explicit);
      else if(!this.pinned() && current)this.pinned.set(current);
    });
  }
  readonly execution=computed(()=>this.params().get('execution')??'');
  readonly attempts=new View(()=>this.id()?this.decisions.attempts(this.id()):of([]),this.id,true);
  readonly review=new View(()=>this.id()?this.service.review(this.id(),this.execution()):of(null),()=>this.id()+'|'+this.execution(),true);
  readonly checking=computed(()=>this.history.busy() || this.attempts.busy() || this.review.busy());
  readonly verification=computed(()=>{
    if(!this.id() || this.review.value()?.decision.id!==this.id() ||
      [this.history,this.attempts,this.review].some(view=>view.state()!=='ready'))return null;
    const history=this.history.checked(),attempts=this.attempts.checked(),review=this.review.checked();
    if(!history || !attempts || !review)return null;
    const checks=[{label:'Decisions',at:history},{label:'Attempts',at:attempts},{label:'Review',at:review}];
    const sameTime=checks.every(check=>check.at.toUTCString()===history.toUTCString());
    return {checks,common:sameTime?history:null};
  });
  readonly manualStatus=computed(()=>{
    const status=this.stream.status.value();
    return status && status.generation===this.ws.scope.generation && status.id===this.ws.scope.exercise &&
      status.status==='open' && manualPackage(status) && this.ws.can('dt.update.apply') ? status : null;
  });
  readonly currentReview=computed(()=>this.review.state()==='ready' && this.stream.status.state()==='ready' &&
    this.history.state()==='ready' && !!this.history.value()?.some(d=>d.current && d.id===this.id()) &&
    this.attempts.state()==='ready' && !!this.attempts.value()?.some(a=>
      a.state==='active' && a.id===this.review.value()?.execution?.id));
  observationsSaved(){
    // The shared stream refreshes the attempts, review, timeline and evidence together.
    this.at.set(this.last());
    this.stream.refresh();
  }
  readonly primary=computed(()=>this.review.value()?.decision.primary_run_id??'');
  readonly projection=new View(()=>this.primary()?this.simulation.run(this.primary()):of(null),this.primary);
  readonly verifiedProjection=computed(()=>this.projection.state()==='ready'?this.projection.value()??null:null);
  readonly teams=computed(()=>plannedTeams(this.review.value(),this.verifiedProjection()));
  readonly teamTime=teamTime;
  readonly workChange=workChange;
  readonly notes=new View(()=>this.service.notes(),undefined,true);
  readonly visibleNotes=computed(()=>this.notes.value()?.filter(note=>!note.decision_id || note.decision_id===this.id()));
  readonly timeline=new View(()=>this.service.timeline(),undefined,true);
  readonly kind=signal('');
  readonly from=signal('');
  readonly to=signal('');
  readonly simulationRun=computed(()=>{
    if(this.history.state()!=='ready')return null;
    if(!this.id())return this.history.value()?.length?null:'';
    return this.review.state()==='ready' && this.review.value()?.decision.id===this.id()?this.primary()||null:null;
  });
  readonly at=signal<number|null>(null);
  readonly filterKinds=['report','event','decision','execution','outcome','assumption','note'];
  // The decision and timeline arrive independently. A range first rendered
  // with min=max=now clamps an earlier approval to "now". Expanding the
  // bounds later doesn't restore its unchanged bound value in the browser.
  private readonly firstReceipt=computed(()=>(this.timeline.value()??[]).reduce(
    (first,row)=>Math.min(first,Date.parse(row.receipt_xt)),this.last()));
  readonly first=computed(()=>Math.min(this.firstReceipt(),this.cursor()));
  readonly last=computed(()=>Date.parse(this.stream.status.value()?.clock_xt??''));
  private readonly calendar=inject(ExerciseCalendar);
  readonly bounds=computed(()=>timelineBounds(this.from(),this.to(),this.calendar.offset()));
  readonly filtered=computed(()=>{
    const bounds=this.bounds();
    if(!bounds)return [];
    return (this.timeline.value()??[]).filter(row=>(!this.kind() || row.kind===this.kind()) &&
      Date.parse(row.receipt_xt)>=bounds.first && Date.parse(row.receipt_xt)<=bounds.last);
  });
  clearFilters(){this.from.set('');this.to.set('');this.kind.set('');}
  readonly events=computed(()=>Array.from(new Set(this.filtered().map(row=>Date.parse(row.receipt_xt)))).sort((a,b)=>a-b));
  readonly cursor=computed(()=>this.at()??(this.review.value()?Date.parse(this.review.value()!.decision.decided_xt):this.last()));
  readonly instant=computed(()=>new Date(this.cursor()).toISOString());
  readonly picture=new View(()=>this.service.replay(this.instant()),this.instant,true);
  readonly totals=computed<PlanTotal[]>(()=>{
    const snapshot=this.picture.value();
    // Never label the previous cursor's counts with the newly selected time.
    if(!snapshot || Date.parse(snapshot.at)!==this.cursor())return [];
    const records=snapshot.records;
    return [
      {label:'Known records',count:records.length,icon:'layers'},
      {label:'Current',count:records.filter(row=>row['freshness']==='current').length,icon:'checkCircle',tone:'green'},
      {label:'Stale',count:records.filter(row=>row['freshness']==='stale').length,icon:'clock',tone:'amber'},
      {label:'Unreported',count:records.filter(row=>row['freshness']==='unreported').length,icon:'alertCircle',tone:'violet'},
    ];
  });
  readonly rows=computed(()=>this.picture.value()?.records.map(record=>({record,fields:sourceFields(record)}))??[]);
  readonly chartStart=computed(()=>Date.parse(this.projection.value()?.baseline_xt??''));
  readonly chartEnd=computed(()=>{
    const r=this.review.value();
    return axisEnd(this.projection.value()?.horizon_xt,r?.deadline_xt,r?.projected_finish_xt,r?.actual_finish_xt);
  });
  readonly projectedWidth=computed(()=>this.width(this.review.value()?.projected_finish_xt));
  readonly actualWidth=computed(()=>this.width(this.review.value()?.actual_finish_xt));
  readonly deadline=computed(()=>this.width(this.review.value()?.deadline_xt));
  readonly remaining=minutesRemaining;
  readonly time=timeChange;
  readonly newer=computed(()=>this.timeline.value()?.some(row=>Date.parse(row.receipt_xt)>this.cursor())??false);
  elapsed(start:string,end:string){return (Date.parse(end)-Date.parse(start))/60_000;}
  readonly string=String;
  readonly parse=Date.parse;
  readonly canWrite=computed(()=>this.ws.can('dt.review.write'));
  width(end?:string|null){
    return axisOffset(this.chartStart(),this.chartEnd(),end);
  }
  select(decision:string,execution=''){
    if (decision!==this.id())this.at.set(null);
    this.ws.go(['review'],{decision,...(execution?{execution}:{})});
  }
  event(direction:1|-1){return adjacent(this.events(),this.cursor(),direction);}
  step(direction:1|-1){
    const time=this.event(direction);
    if(time!==undefined)this.at.set(time);
  }
  report(id:unknown){
    if(typeof id==='string')this.ws.dialogs.open(OriginalReportDialogComponent,{data:id,width:'42rem',maxWidth:'96vw'});
  }
  note(target:NoteTarget){
    if(!this.canWrite())return;
    this.ws.dialogs.open(ReviewNoteDialogComponent,{data:target,width:'36rem',maxWidth:'96vw',autoFocus:'first-tabbable'})
      .afterClosed().pipe(takeUntilDestroyed(this.ws.destroy)).subscribe(saved=>{
        if(saved){this.notes.refresh();this.timeline.refresh();this.picture.refresh();}
      });
  }
  correct(note:Note){
    this.note({label:'Correction · '+(note.decision_id??note.event_entity_id),decision_id:note.decision_id??null,
      event_entity_id:note.event_entity_id??null,prior:note});
  }
  annotate(row:Entry){
    if(row.kind==='event' && row.entity_id)this.note({label:row.label,event_entity_id:row.entity_id});
  }
}
