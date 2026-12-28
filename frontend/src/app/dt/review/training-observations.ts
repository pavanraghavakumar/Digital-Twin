import { Component, ElementRef, Injector, afterNextRender, computed, inject, input, linkedSignal, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { ExerciseStatus, ReviewDecisionResponse, TrainingObservation } from '../../core/openapi';
import { Action, SubmitProblemComponent, Workspace } from '../planning/state';
import { DtReviewService } from './service';
import { checkEntry, emptyEntry, exerciseTime, observationWindow, type ObservationFields } from './observation';

@Component({
  selector:'app-training-observations',imports:[RouterLink,SubmitProblemComponent],
  templateUrl:'./training-observations.html',styleUrl:'./training-observations.css',
})
export class TrainingObservationsComponent {
  readonly status=input.required<ExerciseStatus>();
  readonly review=input.required<ReviewDecisionResponse>();
  readonly current=input.required<boolean>();
  readonly saved=output<void>();
  readonly ws=new Workspace();
  readonly action=new Action();
  private readonly service=inject(DtReviewService);
  private readonly element=inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector=inject(Injector);
  readonly time=exerciseTime;
  readonly receipt=signal('');
  readonly target=computed(()=>observationWindow(this.status(),this.review()));
  readonly authorized=computed(()=>this.ws.can('dt.update.apply') &&
    this.status().id===this.ws.scope.exercise && this.status().generation===this.ws.scope.generation);
  // A new attempt or clock window invalidates both the draft and its approval.
  private readonly identity=computed(()=>JSON.stringify(this.target()));
  readonly phase=linkedSignal<'idle'|'editing'|'confirm'>(()=>{this.identity();return 'idle';});
  readonly rows=linkedSignal<ObservationFields[]>(()=>{this.identity();return [];});
  readonly confirmed=linkedSignal(()=>{this.identity();return false;});
  readonly enabled=computed(()=>this.authorized() && this.current() && !!this.target() && !this.action.busy() &&
    this.receipt()!==this.target()?.execution);
  readonly checked=computed(()=>{
    const target=this.target();
    if(!target)return [];
    return target.activities.map(({code,label},i)=>{
      const fields=this.rows()[i]??emptyEntry();
      return {code,label,fields,...checkEntry(target,code,fields)};
    });
  });
  readonly ready=computed(()=>this.checked().length>0 && this.checked().every(row=>!!row.observation));

  start(){
    const target=this.target();
    if(!target || !this.enabled() || this.phase()!=='idle')return;
    this.rows.set(target.activities.map(()=>emptyEntry()));
    this.edit();
  }

  change(index:number,field:keyof ObservationFields,value:string){
    if(!this.enabled() || this.phase()!=='editing')return;
    this.rows.update(rows=>rows.map((row,i)=>i===index?{...row,[field]:value}:row));
    this.action.problem.set(null);
  }

  preview(){
    if(!this.enabled() || !this.ready() || this.phase()!=='editing')return;
    this.phase.set('confirm');
    this.confirmed.set(false);
    this.focus('#observations-preview');
  }

  edit(){
    if(!this.enabled())return;
    this.action.problem.set(null);
    this.confirmed.set(false);
    this.phase.set('editing');
    this.focus('input[type=datetime-local]');
  }

  cancel(){
    if(this.action.busy())return;
    this.action.problem.set(null);
    this.confirmed.set(false);
    this.phase.set('idle');
    this.rows.set([]);
    this.focus('.start');
  }

  save(){
    const target=this.target();
    if(!target || !this.enabled() || !this.ready() || !this.confirmed() || this.phase()!=='confirm')return;
    const observations:TrainingObservation[]=this.checked().map(row=>row.observation!);
    this.action.run(this.service.recordObservations(target.execution,{
      decision_id:target.decision,run_id:target.run,observations,
    }),receipt=>{
      this.receipt.set(receipt.execution_id);
      this.confirmed.set(false);
      this.phase.set('idle');
      this.rows.set([]);
      this.saved.emit();
      this.focus('[role=status]');
    },problem=>{
      this.confirmed.set(false);
      const recovery:Record<string,string>={
        CLOCK_ACTIVE:'Pause the exercise clock and feed before recording observations.',
        PENDING_WORK:'Wait for pending projections to finish, then check and confirm your observations again.',
        STALE_EXECUTION:'This attempt changed. Select the active attempt for the current approval.',
        OBSERVATIONS_UNAVAILABLE:'This package uses its own recorded evidence workflow.',
        SOURCE_CONFLICT:'The exercise control source is already in use. Ask an administrator to check the package.',
      };
      if(Object.hasOwn(recovery,problem.code))this.action.problem.set({...problem,message:recovery[problem.code]!});
      this.focus('app-submit-problem');
    });
  }

  private focus(selector:string){
    afterNextRender(()=>this.element.nativeElement.querySelector<HTMLElement>(selector)?.focus(),{injector:this.injector});
  }
}
