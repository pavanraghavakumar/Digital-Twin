import { provideHttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { NEVER, of } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { InvalidPayload } from '../../core/identity';
import { SessionStore } from '../../core/session';
import { ScopedApi } from '../api';
import { DtOptionService, type Option, type Version } from '../options/service';
import { DtSimulationService, type Run } from '../runs/service';
import { AnalysisPageComponent, studyChoices } from './analysis';

const time=(minute:number)=>new Date(Date.UTC(2026,11,25,9,minute)).toISOString();
const version={id:'fast-1',option_id:'fast',version_no:1} as Version;
const options=[
  {id:'fast',name:'Fast',head:{id:'fast-3',version_no:3}},
  {id:'lean',name:'Lean',head:{id:'lean-4',version_no:4}},
] as Option[];
function saved(option_id:string,version_no:number,changes:Partial<Run>={}):Run{
  const id=option_id+'-'+version_no;
  return {id:'run-'+id,option_id,option_version_id:id,version_no,option_name:option_id,
    run_generation:'g',status:'succeeded',baseline_id:'b',objective_id:'obj',conditions_sha256:'same',
    created_at:time(0),baseline_xt:time(30),horizon_xt:time(105),deadline_xt:time(60),
    resources:{max_staff_min:120,max_concurrent_staff:8},...changes} as Run;
}
const reference=saved('fast',1);

function openStudy(viewer=false,anchor=reference,available=options){
  vi.stubGlobal('ResizeObserver',class {observe(){} disconnect(){}});
  const params=convertToParamMap({});
  const query=convertToParamMap({option:'fast',version:'fast-1',baseline:'b',run:reference.id,
    study:'alternatives',consider:['lean-1','fast-2','fast-1','lean-1','unavailable']});
  const route={paramMap:of(params),queryParamMap:of(query),
    snapshot:{routeConfig:{path:'analysis'},paramMap:params,queryParamMap:query}};
  const catalog={baselines:[{id:'b',name:'Ready',baseline_xt:time(30)}],templates:[],
    objectives:[{id:'obj',name:'Ready',current:true,completion:['REPORT'],deadline_xt:time(70),
      max_concurrent_staff:9,max_staff_min:150}]};
  const runs=vi.fn(()=>of([saved('fast',2),saved('lean',1),saved('lean',4)]));
  TestBed.configureTestingModule({providers:[provideRouter([]),provideHttpClient(),
    {provide:ActivatedRoute,useValue:route},
    {provide:DtSimulationService,useValue:{catalog:()=>of(catalog),run:()=>of(anchor),runs}},
    {provide:DtOptionService,useValue:{list:()=>of(available),version:()=>of(version)}},
  ]});
  const session=TestBed.inject(SessionStore);
  session.establish({actor:'operator',csrf:'token',expiresAt:Date.now()+300000,permissions:[],
    grants:[{exercise:'x',generation:'g',version:'1',options:[],decisions:[],links:{},
      permissions:['dt.exercise.read',...(viewer?[]:['dt.run.execute'])]}]});
  session.select('x','g');
  const api=TestBed.inject(ScopedApi);
  vi.spyOn(api,'get').mockImplementation((path:string)=>{
    if(path==='/case-sets')return of({items:[{id:'prepared',count:5,method:'fixed',ranges:[],cases:[]}],
      next_cursor:null,total:1,generation:'g'});
    return of({items:[],next_cursor:null,total:0,generation:'g'});
  });
  const post=vi.spyOn(api,'post').mockReturnValue(NEVER);
  const fixture=TestBed.createComponent(AnalysisPageComponent);
  fixture.detectChanges();
  fixture.detectChanges();
  const host=fixture.nativeElement as HTMLElement;
  function openPicker(){
    host.querySelector<HTMLButtonElement>('#choose-versions')!.click();
    fixture.detectChanges();
    return document.querySelector<HTMLElement>('#version-picker-panel')!;
  }
  return {component:fixture.componentInstance,host,post,runs,fixture,openPicker};
}

describe('saved Digital Twin alternatives',()=>{
  afterEach(()=>vi.unstubAllGlobals());
  it('shows and submits the pinned revisions in link order, warning when a match is unavailable',()=>{
    const {component,host,post,openPicker}=openStudy();
    const ids=['fast-1','lean-1','fast-2'];
    expect(component.selected).toEqual(ids);
    expect(host.querySelector('#choose-versions')?.getAttribute('aria-expanded')).toBe('false');
    expect(host.querySelector('.version-summary strong')?.textContent).toBe('Fast · v1');
    const labels=Array.from(openPicker().querySelectorAll('input:checked'),
      input=>input.closest('label')?.textContent?.replace(/\s+/g,' '));
    expect(labels).toHaveLength(3);
    expect(labels).toEqual(expect.arrayContaining([expect.stringMatching(/Fast .*v1.*Reference/),
      expect.stringMatching(/Fast .*v2/),expect.stringMatching(/Lean .*v1/)]));
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('1 requested version is unavailable');
    component.launch('recommendations');
    expect(post).toHaveBeenCalledWith('/recommendations',expect.objectContaining({
      option_version_ids:ids,case_set_id:'prepared',baseline_id:'b',objective_id:'obj',deadline_xt:time(60),
    }));
  });
  it('does not load the additional history or allow a viewer to launch a study',()=>{
    const {component,host,post,runs}=openStudy(true);
    expect(runs).not.toHaveBeenCalled();
    expect(host.querySelector('app-selection-picker')).toBeNull();
    component.launch('recommendations');
    expect(post).not.toHaveBeenCalled();
  });
  it('rejects a reference whose saved version number disagrees with the option record',()=>{
    const {component,host}=openStudy(false,saved('fast',1,{version_no:2}));
    expect(component.catalogue.problem()?.code).toBe('INVALID_RESPONSE');
    expect(host.querySelector('app-selection-picker')).toBeNull();
  });
  it('keeps filtered selections in order and promotes the next reference when the first is removed',()=>{
    const {component,openPicker,fixture,host}=openStudy();
    const panel=openPicker();
    const search=panel.querySelector<HTMLInputElement>('input[type=search]')!;
    search.value=' FAST v1 ';
    search.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(panel.querySelectorAll('input:checked')).toHaveLength(1);
    expect(component.selected).toEqual(['fast-1','lean-1','fast-2']);
    panel.querySelector<HTMLInputElement>('input:checked')!.click();
    fixture.detectChanges();
    expect(component.selected).toEqual(['lean-1','fast-2']);
    expect(host.querySelector('.version-summary strong')?.textContent).toBe('Lean · v1');
  });
  it('prevents a ninth selection until one version is removed',()=>{
    const extra=Array.from({length:6},(_,i)=>({id:'plan-'+i,name:'Plan '+i,head:{id:'p-'+i,version_no:1}} as Option));
    const {component,openPicker,fixture}=openStudy(false,reference,[...options,...extra]);
    const panel=openPicker();
    const rows=Array.from(panel.querySelectorAll<HTMLInputElement>('input[type=checkbox]:not(:checked)'));
    for(const row of rows.slice(0,5)){row.click();fixture.detectChanges();}
    expect(component.selected).toHaveLength(8);
    expect(rows[5]?.disabled).toBe(true);
    expect(panel.textContent).toContain('8 versions selected');
    rows[0]!.click();
    fixture.detectChanges();
    expect(rows[5]?.disabled).toBe(false);
    rows[5]!.click();
    fixture.detectChanges();
    expect(component.selected).toHaveLength(8);
    expect(component.selected[0]).toBe('fast-1');
  });
  it('never preselects a current head without a matching successful, authorised projection',()=>{
    const history=[saved('lean',4,{conditions_sha256:'other'}),saved('lean',3,{run_generation:'old'}),
      saved('lean',2,{status:'failed'}),saved('lean',1,{baseline_id:'other'}),saved('hidden',1)];
    const result=studyChoices(options,version,reference,history,history.map(row=>row.option_version_id));
    expect(result.selected).toEqual(['fast-1']);
    expect(result.unavailable).toBe(5);
    expect(result.options.map(o=>o.head.id)).toEqual(['fast-1','lean-4']);
  });
  it('caps unique selections at eight including the reference and retains exact same-option revisions',()=>{
    const history=Array.from({length:8},(_,i)=>saved('fast',i+2));
    const ids=history.map(row=>row.option_version_id);
    const result=studyChoices(options,version,reference,history,['fast-1','fast-2',...ids]);
    expect(result.selected).toEqual(['fast-1',...ids.slice(0,7)]);
    expect(result.excess).toBe(1);
    expect(new Set(result.options.map(o=>o.head.id)).size).toBe(result.options.length);
    expect(options[0]?.head.id).toBe('fast-3');
  });
  it('rejects a catalogue collision instead of submitting an ambiguously labelled revision',()=>{
    expect(()=>studyChoices(options,version,reference,[saved('lean',4,{version_no:3})],['lean-4']))
      .toThrow(InvalidPayload);
  });
});
