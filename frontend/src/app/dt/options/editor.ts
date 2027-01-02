import { Component, ElementRef, OnInit, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { DatePipe } from '@angular/common';
import { forkJoin, of } from 'rxjs';
import { FieldErrorComponent, requiredText } from '../../shared/validation';
import { Action, QueryStatusComponent, SubmitProblemComponent, View, Workspace } from '../planning/state';
import { ExerciseCalendar, exerciseInput, inputInstant } from '../exercise-time';
import { DtSimulationService, Template } from '../runs/service';
import { VersionActionsComponent, watchEvaluations } from './evaluation';
import { DtOptionService, Option, Step, Version } from './service';

export function planErrors(plan:Step[],library:Template[]){
  const errors:string[][]=plan.map(()=>[]);
  const index=new Map(plan.map((s,i)=>[s.code,i]));
  plan.forEach((step,i)=>{
    const template=library.find(t=>t.code===step.code);
    const row=errors[i]!;
    if(!template)row.push('Choose an activity from this package.');
    if(plan.filter(s=>s.code===step.code).length>1)row.push('Use each activity code only once.');
    if(!template?.modes.some(m=>m.staff===step.staff && m.duration_min===step.duration_min && m.staff>0 && m.duration_min>0))
      row.push('Choose a valid staffing mode and duration.');
    for(const prior of step.predecessors) if(!index.has(prior))row.push('Missing predecessor '+prior+'.');
    if(new Set(step.predecessors).size!==step.predecessors.length)row.push('Remove repeated predecessors.');
    for(const required of template?.predecessors??[])if(!step.predecessors.includes(required))row.push('Required predecessor '+required+' is missing.');
  });
  const done=new Set<number>(),stack:number[]=[];
  function visit(i:number){
    if(done.has(i))return;
    const pos=stack.indexOf(i);
    if(pos!==-1){
      const cycle=stack.slice(pos);
      const message='Dependency cycle · '+cycle.map(k=>plan[k]!.code).concat(plan[i]!.code).join(' → ');
      for(const k of cycle)errors[k]!.push(message);
      return;
    }
    stack.push(i);
    for(const code of plan[i]!.predecessors){
      const k=index.get(code);
      if(k!=null)visit(k);
    }
    stack.pop();
    done.add(i);
  }
  plan.forEach((_,i)=>visit(i));
  return errors;
}

@Component({
  selector:'app-plan-editor',imports:[ReactiveFormsModule,SubmitProblemComponent,FieldErrorComponent,RouterLink],
  templateUrl:'./editor.html',
})
export class PlanEditorComponent implements OnInit {
  private readonly calendar=inject(ExerciseCalendar);
  readonly item=input.required<Option|null>();
  readonly templates=input.required<Template[]>();
  readonly ws=new Workspace();
  private readonly host=inject<ElementRef<HTMLElement>>(ElementRef);
  private api=inject(DtOptionService);
  private fb=inject(FormBuilder).nonNullable;
  readonly submit=new Action();
  readonly expected=signal(0);
  readonly stale=computed(()=>!!this.item() && this.expected()!==this.item()?.version);
  readonly validation=signal<string[][]>([]);
  readonly form=this.fb.group({
    name:['',[...requiredText,Validators.maxLength(160)]],
    reason:['',[...requiredText,Validators.maxLength(1000)]],
    rows:this.fb.array<ReturnType<PlanEditorComponent['row']>>([]),
  });
  readonly rows=this.form.controls.rows;
  private key='';
  private owner=this.ws.api.store.revision;
  readonly saved=signal('');
  readonly changed=signal(false);
  readonly updated=output<void>();
  constructor(){
    // A reference change can advance the option without changing its plan.
    // Refresh an untouched form, while keeping a real draft for reconciliation.
    effect(()=>{
      const latest=this.item();
      if(this.key && latest && latest.version>this.expected() && !this.changed() && !this.submit.busy())
        untracked(()=>this.loadHead());
    });
  }
  ngOnInit(){
    const {exercise,generation}=this.ws.scope;
    this.key=JSON.stringify(['options',exercise,generation,this.item()?.id ?? 'new']);
    const note=this.ws.api.store.recall(this.key);
    if(note) {
      const draft=JSON.parse(note.text) as ReturnType<typeof this.form.getRawValue>;
      this.expected.set(note.version);
      for(const row of draft.rows) this.rows.push(this.row(row.code));
      this.form.setValue(draft);
      this.changed.set(true);
    } else this.loadHead();
    this.check();
    this.form.valueChanges.pipe(takeUntilDestroyed(this.ws.destroy)).subscribe(()=>{
      this.saved.set('');
      this.changed.set(true);
      this.check();
      this.remember();
    });
  }
  loadHead(){
    const item=this.item();
    this.expected.set(item?.version??0);
    this.rows.clear({emitEvent:false});
    this.form.patchValue({name:item?.name??'',reason:''},{emitEvent:false});
    const plan=item?.head.plan;
    if(plan)for(const step of plan)this.rows.push(this.row(step.code,step),{emitEvent:false});
    else for(const t of this.templates())this.rows.push(this.row(t.code),{emitEvent:false});
    this.submit.problem.set(null);
    this.changed.set(false);
    this.saved.set('');
    this.form.markAsPristine();
    this.form.markAsUntouched();
    this.ws.api.store.forget(this.key);
    this.check();
  }
  remember(){
    if(this.ws.api.store.revision!==this.owner)return;
    const {exercise,generation}=this.ws.scope;
    this.ws.api.store.remember({exercise,generation,key:this.key,version:this.expected(),text:JSON.stringify(this.form.getRawValue())});
  }
  template(code:string){return this.templates().find(t=>t.code===code);}
  private row(code:string,step?:Step) {
    const t=this.template(code);
    const mode=t?.modes.find(m=>m.staff===step?.staff && (step.duration_min==null || step.duration_min===m.duration_min)) ?? t?.modes[0];
    return this.fb.group({code,mode:mode?mode.staff+'/'+mode.duration_min:'',
      predecessors:(step?.predecessors??t?.predecessors??[]).join(', '),earliest:step?.earliest_xt?exerciseInput(step.earliest_xt,this.calendar.offset()):''});
  }
  change(i:number){
    const group=this.rows.at(i);
    const t=this.template(group.controls.code.value);
    const mode=t?.modes[0];
    group.patchValue({mode:mode?mode.staff+'/'+mode.duration_min:'',predecessors:t?.predecessors.join(', ')??''});
  }
  add(){const free=this.templates().find(t=>!this.rows.controls.some(g=>g.controls.code.value===t.code));this.rows.push(this.row(free?.code??''));}
  check(){
    const plan:Step[]=this.rows.getRawValue().map(row=>{
      const [staff,duration]=row.mode.split('/').map(Number);
      return {code:row.code,staff:staff??0,duration_min:duration??0,
        predecessors:row.predecessors.split(',').map(x=>x.trim()).filter(Boolean),
        earliest_xt:row.earliest?inputInstant(row.earliest,this.calendar.offset()):null};
    });
    const errors=planErrors(plan,this.templates());
    this.validation.set(errors);
    return errors.some(rows=>rows.length) ? [] : plan;
  }
  keep(){
    if(!this.item())return;
    this.expected.set(this.item()!.version);
    this.submit.problem.set(null);
    this.remember();
    this.focus('reason');
  }
  private focus(name:string,within:HTMLElement=this.host.nativeElement){
    within.querySelector<HTMLElement>('[formControlName="'+name+'"]')?.focus();
  }
  private focusError(){
    if(this.form.controls.name.invalid){this.focus('name');return;}
    const i=this.validation().findIndex(errors=>errors.length);
    if(i<0){this.focus('reason');return;}
    const row=this.host.nativeElement.querySelectorAll('fieldset')[i];
    if(!row)return;
    const {code,mode}=this.rows.at(i).getRawValue();
    const template=this.template(code);
    if(!template || this.rows.controls.some((item,j)=>j!==i && item.controls.code.value===code))
      this.focus('code',row);
    else if(!template.modes.some(m=>m.staff+'/'+m.duration_min===mode))this.focus('mode',row);
    else this.focus('predecessors',row);
  }
  save(){
    const item=this.item();
    if(this.stale() || this.submit.busy() || !this.changed() || !this.ws.can('dt.option.edit'))return;
    const plan=this.check();
    this.form.markAllAsTouched();
    if(!plan.length || this.form.invalid){this.focusError();return;}
    const {name,reason}=this.form.getRawValue();
    const body={plan,reason:reason.trim()};
    const request=item?this.api.revise(item.id,this.expected(),body):this.api.create({...body,name:name.trim()});
    this.submit.run(request,result=>{
      this.ws.api.store.forget(this.key);
      this.saved.set('Saved '+result.name+' v'+result.head.version_no+'.');
      this.changed.set(false);
      this.form.controls.reason.reset('',{emitEvent:false});
      this.form.markAsPristine();
      this.form.markAsUntouched();
      this.expected.set(result.version);
      if(item)this.updated.emit();
      this.ws.go(['options',result.id],{version:result.head.id});
    },problem=>{
      // The other writer's stream update may be delayed or lost during a disconnect.
      // Fetch the new head without replacing the draft or retrying a write.
      if(problem.code==='VERSION_CONFLICT')this.updated.emit();
      this.focus('reason');
    });
  }
}

@Component({
  selector:'app-option-editor',host:{class:'planning'},
  imports:[RouterLink,DatePipe,QueryStatusComponent,SubmitProblemComponent,PlanEditorComponent,VersionActionsComponent],
  templateUrl:'./history.html',
})
export class OptionEditorPageComponent {
  readonly ws=new Workspace();
  readonly api=inject(DtOptionService);
  private simulation=inject(DtSimulationService);
  private route=inject(ActivatedRoute);
  private params=toSignal(this.route.paramMap,{requireSync:true});
  private query=toSignal(this.route.queryParamMap,{requireSync:true});
  readonly id=computed(()=>this.params().get('oid')!);
  readonly requested=computed(()=>this.query().get('version'));
  readonly evaluations=watchEvaluations(this.ws,()=>this.id()!=='new');
  readonly submit=new Action();
  readonly data=new View(()=>{
    const id=this.id();
    return forkJoin({library:this.simulation.objectives(),item:id==='new'?of(null):this.api.get(id),
      history:id==='new'?of([] as Version[]):this.api.versions(id)});
  },this.id,true);
  readonly selected=computed(()=>this.requested()?this.data.value()?.history.find(v=>v.id===this.requested() && v.option_id===this.id()):this.data.value()?.item?.head);
  readonly pending=signal<{item:Option;action:'dismiss'|'reference'}|null>(null);
  readonly interrupted=signal(false);
  readonly locked=computed(()=>this.submit.busy() || !!this.pending() || !this.readable());

  constructor(){
    // A stream refresh can start between pressing Enter and Material's afterClosed.
    // Never write from the cached copy. Consume the confirmation once, after the
    // current read settles, or discard it if the reviewed target is no longer valid.
    effect(onCleanup=>{
      const approval=this.pending();
      if(!approval)return;
      const {item,action}=approval;
      if(!this.current(item)){
        this.cancelPending();
      } else if(this.data.state()==='refreshing'){
        const expiry=setTimeout(()=>this.cancelPending(),10_000);
        onCleanup(()=>clearTimeout(expiry));
      } else {
        this.pending.set(null);
        untracked(()=>this.submit.run(action==='dismiss'?this.api.dismiss(item):this.api.reference(item),
          ()=>this.data.refresh(),()=>this.data.refresh()));
      }
    });
  }
  private readable(){return this.data.state()==='ready' || this.data.state()==='refreshing';}
  private current(item:Option){
    const latest=this.data.value()?.item;
    return this.readable() && this.ws.can('dt.option.edit') && !this.submit.busy() && this.id()===item.id &&
      this.selected()?.id===item.head.id &&
      latest?.id===item.id && latest.version===item.version && latest.head.id===item.head.id &&
      latest.status==='candidate' && latest.is_reference===item.is_reference;
  }
  cancelPending(){
    this.pending.set(null);
    this.interrupted.set(true);
  }
  update(item:Option,action:'dismiss'|'reference'){
    const verb=action==='dismiss'?'Dismiss option':'Set as reference';
    const valid=()=>!this.pending() && this.current(item) && (action==='dismiss' || !item.is_reference);
    if (!valid())return;
    this.interrupted.set(false);
    const consequence=item.is_reference && action==='dismiss'?
      ' This removes the current reference. New alternatives will have no reference until you select another plan.':'';
    this.ws.confirm(verb+'?',item.name+' v'+item.head.version_no+'.'+consequence+' Earlier versions and their results remain available.',verb,valid,()=>
      this.pending.set({item,action}),()=>this.interrupted.set(true));
  }
}
