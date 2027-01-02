import { Component, computed, inject, input, linkedSignal, ViewEncapsulation } from '@angular/core';
import { ExerciseCalendar, exerciseLabel } from '../exercise-time';
import type { Note, ReviewDecisionResponse, Run } from '../../core/openapi';
import { timeChange } from '../planning/state';
import { suggestedChecks } from './follow-ups';
import { plannedTeams, teamTime, workChange } from './team-time';

export function reportEvidence(review:ReviewDecisionResponse,notes:readonly Note[]) {
  const d=review.decision,a=review.execution;
  if(review.data_origin!=='synthetic' || !d.id || !review.generation ||
    (a && (a.decision_id!==d.id || a.option_version_id!==d.option_version_id || a.run_id!==d.primary_run_id)))return null;
  const gaps:string[]=[];
  if(!a)gaps.push('No execution attempt recorded.');
  else if(a.state!=='completed')gaps.push(a.state==='active'?'The execution is still active.':'This attempt was cancelled.');
  if(!review.projected_finish_xt || review.projected_staff_min==null)gaps.push('The projection lacks a finish or effort value.');
  if(!review.actual_finish_xt || review.actual_staff_min==null || review.objective_met==null)
    gaps.push('The recorded outcome is incomplete.');
  const pending=review.activities.filter(row=>!row.actual_finish_xt || row.actual_staff_min==null).map(row=>row.activity_code);
  if(pending.length)gaps.push('Missing activity outcomes for '+pending.join(', ')+'.');
  if(review.unlinked_count)gaps.push('Unlinked observations excluded from the comparison · '+review.unlinked_count);
  const related=notes.filter(n=>n.current && (n.decision_id===d.id || (!n.decision_id && !!n.event_entity_id)));
  return {gaps,related};
}

@Component({
  selector:'app-outcome-report',
  templateUrl:'./outcome-report.html',styleUrl:'./outcome-report.css',encapsulation:ViewEncapsulation.None,
})
export class OutcomeReportComponent {
  private readonly calendar=inject(ExerciseCalendar);
  clock(value:unknown) {
    const offset=this.calendar.offset();
    return typeof value!=='string' ? value : exerciseLabel(value,offset,true,true)+(offset==null?' UTC':' local');
  }
  readonly review=input.required<ReviewDecisionResponse>();
  readonly projection=input<Run|null>(null);
  readonly notes=input.required<readonly Note[]>();
  readonly exercise=input.required<string>();
  readonly stale=input(false);
  // A new selection, authorisation refresh or note correction retires the displayed report.
  readonly snapshot=computed(()=>{
    const exercise=this.exercise(),review=this.review(),notes=this.notes();
    const evidence=this.stale()?null:reportEvidence(review,notes);
    if(!exercise.trim() || !evidence)return null;
    const run=this.projection();
    return {exercise,review,...evidence,teams:plannedTeams(review,run),
      checks:suggestedChecks(review,run,evidence.gaps.length>0)};
  });
  readonly generated=linkedSignal(()=>{this.snapshot();return false;});
  readonly time=timeChange;
  readonly teamTime=teamTime;
  readonly workChange=workChange;
  print(){
    if(this.generated() && this.snapshot())window.print();
  }
}
