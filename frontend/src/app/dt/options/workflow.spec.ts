import { provideHttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject, of, Subject } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { SessionStore } from '../../core/session';
import { DtSimulationService, type Run } from '../runs/service';
import { OptionEditorPageComponent, PlanEditorComponent } from './editor';
import { OptionGeneratorComponent, OptionListPageComponent } from './list';
import { DtOptionService, type Option, type Search } from './service';

const template={code:'A',name:'First',predecessors:[],modes:[{staff:2,duration_min:15}],required_refs:[],accepts_limited:false};
const catalog={templates:[template],baselines:[{id:'b',name:'Ready',baseline_xt:'2026-12-25T09:30:00Z'}],
  objectives:[{id:'o',name:'Check',current:true,completion:['A'],deadline_xt:'2026-12-25T10:00:00Z',
    max_concurrent_staff:9,max_staff_min:150}]};
const item:Option={id:'a',name:'Fast',is_reference:true,generation_id:null,status:'candidate',version:2,
  head:{id:'v2',version_no:2,option_id:'a',content_sha256:'v2-hash',created_at:'2026-12-24T09:00:00Z',
    created_by:null,derived_from_id:'v1',plan:[{code:'A',staff:2,duration_min:15,predecessors:[]}],
    rationale:{reason:'Updated plan',assumptions:[],changes:[],completion_xt:null,staff_min:null,
      reference_version_id:null,delta_min:null,delta_staff_min:null}}};
const prior={...item.head,id:'v1',version_no:1,derived_from_id:null};
const completed={id:'projection',option_id:'a',option_version_id:'v1',version_no:1,run_generation:'g1',
  baseline_id:'ready',baseline_name:'Readiness',status:'succeeded',can_repeat:true,objective_met:true} as Run;

function planning(){
  const submitted=new Subject<Search>();
  const generate=vi.fn(()=>submitted);
  const revised=new Subject<Option>();
  const revise=vi.fn(()=>revised);
  const query=new BehaviorSubject(convertToParamMap({}));
  const runs=vi.fn(()=>of([completed]));
  TestBed.configureTestingModule({providers:[provideRouter([]),provideHttpClient(),
    {provide:ActivatedRoute,useValue:{paramMap:of(convertToParamMap({oid:'a'})),queryParamMap:query,
      snapshot:{queryParamMap:convertToParamMap({})}}},
    {provide:DtSimulationService,useValue:{runs,catalog:()=>of(catalog),objectives:()=>of({activity_templates:[template]})}},
    {provide:DtOptionService,useValue:{generate,revise,get:()=>of(item),versions:()=>of([item.head,prior]),
      list:()=>of([item,{...item,id:'b',name:'Lean',head:{...item.head,id:'v-b',option_id:'b'}}])}},
  ]});
  const session=TestBed.inject(SessionStore);
  session.establish({actor:'planner',csrf:'token',expiresAt:Date.now()+300000,permissions:[],
    grants:[{exercise:'north',generation:'g1',version:'1',options:[],decisions:[],links:{},
      permissions:['dt.exercise.read','dt.run.execute','dt.option.edit']}]});
  session.select('north','g1');
  return {query,submitted,generate,revised,revise,runs};
}

describe('Plan options workflow',()=>{
  it('uses one run history for all cards and keeps them visible when refreshing fails',()=>{
    const {runs}=planning();
    const fixture=TestBed.createComponent(OptionListPageComponent);
    fixture.detectChanges();
    const root=fixture.nativeElement as HTMLElement;
    expect(runs).toHaveBeenCalledTimes(1);
    expect(root.querySelectorAll('app-option-card')).toHaveLength(2);
    expect(root.querySelectorAll('[aria-label^="Evaluate "]')).toHaveLength(2);
    const next=new Subject<Run[]>();
    runs.mockReturnValueOnce(next);
    fixture.componentInstance.evaluations.view.refresh();
    fixture.detectChanges();
    expect(root.querySelector('.saved-options')?.textContent).toContain('Checking runs');
    next.error(new Error('read failed'));
    fixture.detectChanges();
    expect(root.querySelectorAll('app-option-card')).toHaveLength(2);
    expect(root.querySelector('[aria-label^="Evaluate "]')).toBeNull();
    expect(root.textContent).toContain('Retry run status');
    runs.mockReturnValueOnce(of([{...completed,option_version_id:'v2',version_no:2}]));
    fixture.componentInstance.evaluations.view.refresh();
    fixture.detectChanges();
    expect(root.querySelector('[aria-label="View results for Fast v2"]')?.getAttribute('href')).toContain('/runs/projection?');
    expect(root.querySelector('[aria-label="Evaluate Lean v2"]')).toBeTruthy();
  });

  it('shows results for an earlier version without presenting the latest version as editable',()=>{
    const {query}=planning();
    const fixture=TestBed.createComponent(OptionEditorPageComponent);
    fixture.detectChanges();
    const root=fixture.nativeElement as HTMLElement;
    expect(root.querySelector('app-plan-editor')).toBeTruthy();
    expect(root.querySelector('[aria-label="Evaluate Fast v2"]')).toBeTruthy();
    query.next(convertToParamMap({version:'v1'}));
    fixture.detectChanges();
    expect(root.querySelector('app-plan-editor')).toBeNull();
    expect(root.textContent).not.toContain('Dismiss option');
    expect(root.querySelector('[aria-label="View results for Fast v1"]')?.getAttribute('href')).toBe('/dt/exercises/north/runs/projection?generation=g1');
    expect(root.querySelector('.additional a')?.getAttribute('href')).toContain('option=a&version=v1&baseline=ready');
    query.next(convertToParamMap({version:'missing'}));
    fixture.detectChanges();
    expect(root.querySelector('app-version-actions')).toBeNull();
    expect(root.querySelector('app-plan-editor')).toBeNull();
  });

  it('requires revised inputs before generating again and blocks double submissions',()=>{
    const {generate,submitted}=planning();
    const fixture=TestBed.createComponent(OptionGeneratorComponent);
    fixture.componentRef.setInput('catalog',catalog);
    fixture.detectChanges();
    const form=fixture.componentInstance;
    form.generate();
    form.generate();
    fixture.detectChanges();
    expect(generate).toHaveBeenCalledTimes(1);
    expect(fixture.nativeElement.querySelector('fieldset').disabled).toBe(true);
    submitted.next({result:'feasible',options:[item],tested_count:3,search_exhaustive:true} as Search);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Generated and saved 1 option');
    expect(fixture.nativeElement.textContent).not.toContain('Generate options');
    form.generate();
    expect(generate).toHaveBeenCalledTimes(1);
    form.inputs()!.form.controls.effort.setValue('3');
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Generate options');
    expect(fixture.nativeElement.textContent).not.toContain('Generated and saved');
    form.generate();
    expect(generate).toHaveBeenCalledTimes(2);
  });

  it('recognises saved generation settings on return, including defaults and a changed reference',()=>{
    const {generate}=planning();
    const fixture=TestBed.createComponent(OptionGeneratorComponent);
    fixture.componentRef.setInput('catalog',catalog);
    const plan={...item,id:'choice',is_reference:false,generation_id:'search',head:{...item.head,id:'original',
      option_id:'choice',generated_inputs:{baseline_id:'b',objective_id:'o',deadline_xt:'2026-12-25T10:00:00Z',
        horizon_xt:'2026-12-25T10:30:00Z',max_concurrent_staff:9,max_staff_min:150},
      evidence:{baseline_id:'b',objective_id:'o',generation_id:'search',reference_version_id:'v2',baseline_sha256:'digest'}}};
    fixture.componentRef.setInput('options',[item,plan]);
    fixture.detectChanges();
    const form=fixture.componentInstance;
    const limits=form.inputs()!.form;
    limits.patchValue({effort:'',staff:null});
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Regenerate options');
    form.generate();
    expect(generate).not.toHaveBeenCalled();
    limits.patchValue({horizon:59});
    expect(form.alreadySaved()).toBe(false);
    limits.patchValue({horizon:60,effort:'150',unit:'minutes'});
    expect(form.alreadySaved()).toBe(true);
    fixture.componentRef.setInput('options',[{...item,head:{...item.head,id:'v3'}},plan]);
    fixture.detectChanges();
    expect(form.alreadySaved()).toBe(false);
    fixture.componentRef.setInput('options',[item,plan]);
    fixture.detectChanges();
    form.generate(true);
    expect(generate).toHaveBeenCalledTimes(1);
  });

  it('only saves a changed draft once and clears the explanation after saving',()=>{
    const {revise,revised}=planning();
    const fixture=TestBed.createComponent(PlanEditorComponent);
    fixture.componentRef.setInput('item',item);
    fixture.componentRef.setInput('templates',[template]);
    fixture.detectChanges();
    const form=fixture.componentInstance;
    vi.spyOn(form.ws,'go').mockImplementation(()=>{});
    const save=fixture.nativeElement.querySelector('button[type=submit]') as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    form.form.controls.reason.setValue('Check shift timing');
    fixture.detectChanges();
    expect(save.disabled).toBe(false);
    form.save();
    form.save();
    expect(revise).toHaveBeenCalledTimes(1);
    const updated={...item,version:3,head:{...item.head,id:'v3',version_no:3}};
    revised.next(updated);
    fixture.componentRef.setInput('item',updated);
    fixture.detectChanges();
    expect(form.form.controls.reason.value).toBe('');
    expect(save.disabled).toBe(true);
    expect(fixture.nativeElement.textContent).toContain('Saved Fast v3.');
    form.save();
    expect(revise).toHaveBeenCalledTimes(1);
  });

  it('accepts a reference refresh on a pristine form but preserves a competing draft',()=>{
    planning();
    const fixture=TestBed.createComponent(PlanEditorComponent);
    fixture.componentRef.setInput('item',item);
    fixture.componentRef.setInput('templates',[template]);
    fixture.detectChanges();
    const form=fixture.componentInstance;
    fixture.componentRef.setInput('item',{...item,version:3,is_reference:false});
    fixture.detectChanges();
    expect(form.stale()).toBe(false);
    expect(form.expected()).toBe(3);
    form.form.controls.reason.setValue('Keep this draft');
    fixture.componentRef.setInput('item',{...item,version:4,head:{...item.head,id:'new-version',version_no:3}});
    fixture.detectChanges();
    expect(form.stale()).toBe(true);
    expect(form.expected()).toBe(3);
    expect(form.form.controls.reason.value).toBe('Keep this draft');
  });
});
