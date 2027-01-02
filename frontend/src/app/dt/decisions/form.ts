import { Component, ElementRef, OnInit, inject, input, output, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, ValidatorFn, Validators } from '@angular/forms';
import { DtStreamService } from '../../core/stream';
import { FieldErrorComponent, requiredText } from '../../shared/validation';
import { Action, SubmitProblemComponent, Workspace, toggle } from '../planning/state';
import { XtPipe, LabelPipe } from '../api';
import { exerciseLabel } from '../exercise-time';
import { EffortPipe } from '../../shared/primitives';
import { ObjectiveOutcomePipe } from '../runs/objective';
import type { Run } from '../runs/service';
import type { Comparison, Member } from '../comparisons/service';
import { Decision, DtDecisionService } from './service';

type Evidence = Pick<Member, 'study_only'|'matched'|'status'>;
export function eligibleEvidence(r:Evidence) {return r.study_only===false && r.matched && r.status==='succeeded';}
export function eligiblePrimary(r:Evidence & Pick<Member, 'finish_xt'>) {return eligibleEvidence(r) && r.finish_xt!=null;}

export function consistentEvidence(member:Member,run:Run|undefined) {
  return eligibleEvidence(member) && !!run && run.status==='succeeded' && run.basis==='projected' &&
    run.id===member.run_id && run.option_version_id===member.option_version_id &&
    run.baseline_id===member.baseline_id && run.objective_id===member.objective_id &&
    run.completion_xt===member.finish_xt && run.case_id==null;
}

export function assumptionLines(text:string) {
  return text.split(/\r?\n/).map(line=>line.trim()).filter(Boolean);
}

function assumptionLimit(text:string) {
  const lines=assumptionLines(text);
  return lines.length>100 || lines.some(line=>Array.from(line).length>2000);
}

const checkAssumptions:ValidatorFn=control=>assumptionLimit(control.value)?{assumptions:true}:null;

@Component({
  selector:'app-decision-form',
  imports:[ReactiveFormsModule,FieldErrorComponent,SubmitProblemComponent,XtPipe,LabelPipe,EffortPipe,ObjectiveOutcomePipe],
  templateUrl:'./form.html',
  styleUrl:'./form.css',
})
export class DecisionFormComponent implements OnInit {
  readonly comparison=input.required<Comparison>();
  readonly runs=input.required<Run[]>();
  readonly head=input.required<Decision|null>();
  readonly ready=input.required<boolean>();
  readonly reload=output();
  readonly ws=new Workspace();
  readonly stream=inject(DtStreamService);
  readonly send=new Action();
  private api=inject(DtDecisionService);
  readonly form=inject(FormBuilder).nonNullable.group({
    primary_run_id:['',Validators.required],
    run_ids:[[] as string[]],
    rationale:['',[...requiredText,Validators.maxLength(2000)]],
    assumptions:['',checkAssumptions],reconsider_condition:['',[...requiredText,Validators.maxLength(2000)]],
    head:'',revision_reason:['',Validators.maxLength(2000)],
  });
  readonly changed=signal(false);
  private readonly host=inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly edits=toSignal(this.form.valueChanges);
  supporting(member:Member){return consistentEvidence(member,this.run(member.run_id));}
  eligible(member:Member){return eligiblePrimary(member) && this.supporting(member);}
  unavailable(){
    const selected=this.form.controls.run_ids.value;
    const primary=this.form.controls.primary_run_id.value;
    return [...new Set([...selected,...(primary?[primary]:[])])].filter(id=>
      !this.comparison().runs.some(member=>member.run_id===id && (primary===id?this.eligible(member):this.supporting(member))));
  }
  removeUnavailable(){
    const unavailable=new Set(this.unavailable());
    const {primary_run_id,run_ids}=this.form.getRawValue();
    this.form.patchValue({primary_run_id:unavailable.has(primary_run_id)?'':primary_run_id,
      run_ids:run_ids.filter(id=>!unavailable.has(id))});
    this.host.nativeElement.querySelector<HTMLSelectElement>('[formControlName="primary_run_id"]')?.focus();
  }
  private forget=()=>{};
  ngOnInit(){
    this.form.patchValue({head:this.head()?.id??'',run_ids:this.comparison().runs.filter(r=>this.supporting(r)).map(r=>r.run_id)});
    this.forget=this.ws.draft('decision-'+this.comparison().id,this.form);
  }
  primary(){
    return this.comparison().runs.find(m=>m.run_id===this.form.controls.primary_run_id.value && this.eligible(m));
  }
  run(id:string){return this.runs().find(r=>r.id===id);}
  choose(){
    const id=this.form.controls.primary_run_id.value;
    if(id && !this.form.controls.run_ids.value.includes(id))this.toggle(id);
  }
  pick(member:Member){
    if(!this.eligible(member)||!this.ready()||this.send.busy()||this.primary()?.run_id===member.run_id)return;
    const control=this.form.controls.primary_run_id;
    control.markAsDirty();
    control.setValue(member.run_id);
    this.choose();
  }
  toggle(id:string){
    const control=this.form.controls.run_ids;
    control.setValue(toggle(control.value,id));
  }
  stale(){return this.changed() || this.form.controls.head.value!==(this.head()?.id??'');}
  reconcile(){
    this.form.controls.head.setValue(this.head()?.id??'');
    this.changed.set(false);
    this.send.problem.set(null);
    this.host.nativeElement.querySelector<HTMLElement>(
      this.head()?'[formControlName="revision_reason"]':'[formControlName="primary_run_id"]'
    )?.focus();
  }
  valid(){
    const primary=this.primary();
    const ids=this.form.controls.run_ids.value;
    return !!primary && ids.includes(primary.run_id) && ids.length<=100 && new Set(ids).size===ids.length &&
      !this.unavailable().length &&
      (!this.head() || !!this.form.controls.revision_reason.value.trim());
  }
  save(){
    this.form.markAllAsTouched();
    const p=this.primary();
    const exercise=this.stream.status.value();
    if(!this.ws.can('dt.decision.record') || exercise?.status!=='open' || this.stale() || this.send.busy() || !this.ready())return;
    if(!p || this.form.invalid || !this.valid()){
      const invalid=this.host.nativeElement.querySelector<HTMLElement>('select.ng-invalid,textarea.ng-invalid,button[data-review-unavailable]');
      (invalid ?? this.host.nativeElement.querySelector<HTMLElement>(
        this.head() && !this.form.controls.revision_reason.value.trim()?
          '[formControlName="revision_reason"]':'[formControlName="primary_run_id"]'
      ))?.focus();
      return;
    }
    const values=this.form.getRawValue();
    const reviewed=this.edits();
    const run=this.run(p.run_id)!;
    const assumptions=assumptionLines(values.assumptions);
    const current=this.head();
    const body={comparison_id:this.comparison().id,primary_run_id:p.run_id,option_version_id:p.option_version_id,
      run_ids:values.run_ids,rationale:values.rationale.trim(),outstanding_assumptions:assumptions,
      reconsider_condition:values.reconsider_condition.trim(),...(current?{supersedes_decision_id:current.id,revision_reason:values.revision_reason.trim()}:{})};
    const title=current?'Record revised decision':'Record decision';
    const supporting=values.run_ids.filter(id=>id!==run.id).map(id=>{
      const item=this.run(id)!;
      const name=this.comparison().runs.find(member=>member.run_id===id)?.plan_name ?? item.option_name;
      return name+' v'+item.version_no+' · '+id;
    });
    const details={
      context:exercise.name+' · '+this.comparison().name,
      heading:p.plan_name+' v'+run.version_no+' · '+run.baseline_name,
      metrics:[
        {label:'Finish (EX)',value:exerciseLabel(p.finish_xt,exercise.feed?.calendar_offset_ms,false,exercise.feed?.calendar_offset_ms!=null)},
        {label:'Staff-minutes',value:String(p.staff_min??'—')},
        {label:'Objective',value:new ObjectiveOutcomePipe().transform(p.objective_met,true)},
      ],
      fields:[
        {label:'Rationale',value:body.rationale},
        {label:'Reconsider when',value:body.reconsider_condition},
        {label:'Assumptions',value:assumptions.join('\n')||'None declared'},
        ...(current?[{label:'Supersedes '+current.id,value:values.revision_reason.trim()}]:[]),
      ],
      evidence:['Primary run · '+run.id,...supporting],
    };
    this.ws.confirm(title+'?',details,title,()=>this.ws.can('dt.decision.record') && !this.stale() &&
      this.edits()===reviewed && this.form.valid && this.ready() && !this.send.busy() &&
      this.stream.status.value()?.status==='open' && this.primary()?.run_id===p.run_id &&
      this.primary()?.option_version_id===p.option_version_id && this.valid(),()=>{
        this.send.run(this.api.record(body),decision=>{
          this.forget();
          this.ws.go(['decisions',decision.id]);
        },problem=>{
          if(['VERSION_CONFLICT','ALREADY_SUPERSEDED','INVALID_EVIDENCE'].includes(problem.code))this.changed.set(true);
          this.reload.emit();
        });
      });
  }
}
