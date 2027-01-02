import { ChangeDetectorRef, Component, ElementRef, OnInit, inject, input } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import type { Problem } from '../../core/api';
import { FieldErrorComponent } from '../../shared/validation';
import { XtPipe } from '../api';
import { Workspace } from '../planning/state';
import { ExerciseCalendar, exerciseInput, inputInstant } from '../exercise-time';
import { Catalog, Inputs } from './service';

const maxResource=2_147_483_647;

/** Compare whole staff-minutes. Reject fractional minutes instead of rounding budgets. */
export function parseEffort(value:string,unit:string) {
  const raw=value.trim();
  if ((unit!=='hours' && unit!=='minutes') || !/^\d+(?:\.\d{1,6})?$/.test(raw))return null;
  const [whole,frac='']=raw.split('.');
  const scale=10**frac.length;
  const n=(Number(whole)*scale+Number(frac))*(unit==='hours'?60:1);
  return Number.isSafeInteger(n) && n>0 && n%scale===0 && n/scale<=maxResource ? n/scale : null;
}

@Component({
  selector:'app-run-inputs',imports:[ReactiveFormsModule,FieldErrorComponent,XtPipe],
  template:`
    <div class="plan-form" [formGroup]="form">
      <label>Baseline
        <select formControlName="baseline_id" required>
          <option value="">Select evidence</option>
          @for(row of catalog().baselines;track row.id){
            @let time = row.baseline_xt | xt;
            <option [value]="row.id">{{row.name}}{{row.name.endsWith(' '+time) ? '' : ' · '+time}} EX</option>
          }
        </select>
        <app-field-error name="baseline_id" [problem]="problem()" [control]="form.controls.baseline_id" hint="Choose a saved baseline."/>
      </label>
      <label>Objective
        <select formControlName="objective_id" required (change)="defaults()">
          <option value="">Select objective</option>
          @for(row of catalog().objectives;track row.id){<option [value]="row.id">{{row.name}}{{row.current?'':' · Prior version'}}</option>}
        </select>
        <app-field-error name="objective_id" [problem]="problem()" [control]="form.controls.objective_id" hint="Choose a saved objective."/>
      </label>
      <label>Deadline · exercise time
        <input type="datetime-local" formControlName="deadline" step="0.001" required/>
        @if(form.controls.deadline.touched && earlyDeadline()){<span class="field-error" role="alert">The deadline cannot precede the selected baseline.</span>}
        <app-field-error name="deadline_xt" [problem]="problem()" [control]="form.controls.deadline" hint="Use the exercise date and time."/>
      </label>
      <label>Horizon · minutes from baseline
        @let horizon = form.controls.horizon;
        <input type="number" formControlName="horizon" min="1" max="5256000" step="1" required
          [attr.aria-invalid]="horizon.invalid && (horizon.dirty || horizon.touched) ? 'true' : null"/>
        <app-field-error name="horizon_xt" [problem]="problem()" [control]="horizon" [showWhileEditing]="true"
          hint="The horizon must be after the baseline. Enter 1 to 5,256,000 whole minutes."/>
      </label>
      <label>Concurrent staff limit
        <input type="number" formControlName="staff" step="1" min="1" max="2147483647" placeholder="Objective default"/>
        <app-field-error name="max_concurrent_staff" [problem]="problem()" [control]="form.controls.staff" hint="Use a whole number from 1 to 2,147,483,647."/>
      </label>
      <label>Effort limit
        <input inputmode="decimal" formControlName="effort" placeholder="Objective default"/>
        <app-field-error name="max_staff_min" [problem]="problem()" [control]="form.controls.effort" hint="Enter a positive limit in whole staff-minutes."/>
        @if(form.controls.effort.value.trim() && minutes()==null){<span class="field-error">Use 1 to 2,147,483,647 whole staff-minutes or the equivalent in hours.</span>}
      </label>
      <label>Effort units<select formControlName="unit"><option value="hours">Staff-hours</option><option value="minutes">Staff-minutes</option></select></label>
      <p class="muted full">Complete {{objective()?.completion?.join(', ') || 'the selected objective'}} ·
        {{effortDescription()}} · {{staffDescription()}} · Horizon {{end() | xt:true}}
      </p>
      @if(message){<p role="alert" class="field-error full">{{message}}</p>}
    </div>`,
})
export class RunInputsComponent implements OnInit {
  private readonly calendar=inject(ExerciseCalendar);
  readonly catalog=input.required<Catalog>();
  readonly problem=input<Problem|null>(null);
  readonly initial=input('');
  readonly preset=input<Inputs|null>();
  readonly draftKey=input('');
  readonly purpose=input.required<string>();
  private ws=new Workspace();
  private host=inject<ElementRef<HTMLElement>>(ElementRef);
  readonly form=inject(FormBuilder).nonNullable.group({
    baseline_id:['',Validators.required],objective_id:['',Validators.required],deadline:['',Validators.required],
    horizon:[60,[Validators.required,Validators.min(1),Validators.max(5256000),Validators.pattern(/^\d+$/)]],
    staff:[null as number|null,[Validators.min(1),Validators.max(maxResource),Validators.pattern(/^\d+$/)]],
    effort:'',unit:'hours',
  });
  private readonly edits=toSignal(this.form.valueChanges);
  private readonly detector=inject(ChangeDetectorRef);
  message='';
  forget=()=>{};
  constructor(){
    // The parent submits the nested form and restored drafts change controls outside DOM events.
    this.form.events.pipe(takeUntilDestroyed()).subscribe(()=>this.detector.markForCheck());
    this.form.valueChanges.pipe(takeUntilDestroyed()).subscribe(()=>{this.message='';});
  }
  ngOnInit(){
    const data=this.catalog();
    this.form.patchValue({baseline_id:this.initial() || data.baselines[0]?.id || '',
      objective_id:data.objectives.find(o=>o.current)?.id ?? data.objectives[0]?.id ?? ''});
    this.defaults();
    this.restoreGeneration(this.preset());
    this.forget=this.ws.draft(this.purpose()+'-inputs-'+this.initial()+this.draftKey(),this.form);
  }
  restoreGeneration(saved:Inputs|null|undefined,override=false){
    if(!saved || (!override && this.form.dirty))return;
    const baseline=this.catalog().baselines.find(b=>b.id===saved.baseline_id);
    if(!baseline || (!override && this.initial() && this.initial()!==baseline.id) ||
      !this.catalog().objectives.some(o=>o.id===saved.objective_id))return;
    const horizon=(Date.parse(saved.horizon_xt)-Date.parse(baseline.baseline_xt))/60000;
    if(!Number.isSafeInteger(horizon) || horizon<1 || horizon>5256000)return;
    this.form.patchValue({baseline_id:baseline.id,objective_id:saved.objective_id,horizon});
    this.defaults();
    const time=saved.deadline_xt && new Date(saved.deadline_xt).toISOString();
    if(time)this.form.controls.deadline.setValue(exerciseInput(time,this.calendar.offset()));
    if(saved.max_concurrent_staff!=null)this.form.controls.staff.setValue(saved.max_concurrent_staff);
    if(saved.max_staff_min!=null){
      const hours=saved.max_staff_min%3===0;
      this.form.patchValue({unit:hours?'hours':'minutes',effort:String(hours?saved.max_staff_min/60:saved.max_staff_min)});
    }
    this.detector.markForCheck();
  }
  baseline(){return this.catalog().baselines.find(b=>b.id===this.form.controls.baseline_id.value);}
  objective(){return this.catalog().objectives.find(o=>o.id===this.form.controls.objective_id.value);}
  defaults() {
    const objective=this.objective();
    if(!objective)return;
    const minutes=objective.max_staff_min;
    const hours=minutes!=null && minutes%3===0;
    const iso=new Date(objective.deadline_xt).toISOString();
    const deadline=exerciseInput(iso,this.calendar.offset());
    this.form.patchValue({deadline,staff:objective.max_concurrent_staff,
      unit:hours?'hours':'minutes',effort:minutes==null?'':String(hours?minutes/60:minutes)});
  }
  end(){
    const b=this.baseline();
    if(!b || !this.form.controls.horizon.valid)return null;
    const time=Date.parse(b.baseline_xt)+this.form.controls.horizon.value*60000;
    return Math.abs(time)<=8.64e15 ? new Date(time).toISOString() : null;
  }
  minutes(){const {effort,unit}=this.form.getRawValue();return parseEffort(effort,unit);}
  earlyDeadline(){
    const deadline=inputInstant(this.form.controls.deadline.value,this.calendar.offset());
    const baseline=this.baseline();
    return !!deadline && !!baseline && Date.parse(deadline)<Date.parse(baseline.baseline_xt);
  }
  effortDescription(){
    if(this.form.controls.effort.value.trim()){
      const value=this.minutes();
      return value==null?'Invalid effort':value+' staff-minutes';
    }
    const fallback=this.objective()?.max_staff_min;
    return fallback==null?'No effort limit':fallback+' staff-minutes (objective default)';
  }
  staffDescription(){
    const staff=this.form.controls.staff;
    if(staff.invalid)return 'Invalid staff limit';
    const value=staff.value??this.objective()?.max_concurrent_staff;
    return value==null?'No concurrent staff limit':value+' concurrent staff'+(staff.value==null?' (objective default)':'');
  }
  preview():Inputs|null {
    // A parent query can resolve before Angular binds the required catalog.
    // The initial form patch in ngOnInit also invalidates this dependency.
    if(!this.edits())return null;
    const {baseline_id,objective_id,deadline,staff,effort}=this.form.getRawValue();
    const deadline_xt=inputInstant(deadline,this.calendar.offset());
    const horizon_xt=this.end();
    const budget=this.minutes();
    if(!this.objective() || !horizon_xt || !deadline_xt || this.earlyDeadline() || this.form.invalid || (effort.trim() && budget==null))return null;
    return {baseline_id,objective_id,deadline_xt,horizon_xt,
      ...(staff!=null?{max_concurrent_staff:staff}:{}),...(budget!=null?{max_staff_min:budget}:{})};
  }
  read():Inputs|null {
    this.form.markAllAsTouched();
    this.detector.markForCheck();
    this.message='';
    const inputs=this.preview();
    if(!inputs){
      const missing=!this.baseline()?'baseline_id':!this.objective()?'objective_id':null;
      this.message=missing?'The saved selection is unavailable. Choose a listed baseline and objective.':
        'Check the baseline, objective, times and resource limits.';
      const selector=missing?'[formControlName="'+missing+'"]':
        this.earlyDeadline()?'[formControlName="deadline"]':'select.ng-invalid,input.ng-invalid,[formControlName="effort"]';
      this.host.nativeElement.querySelector<HTMLElement>(selector)?.focus();
    }
    return inputs;
  }
}
