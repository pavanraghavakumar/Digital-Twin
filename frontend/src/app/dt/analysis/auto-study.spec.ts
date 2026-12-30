import { Component, viewChild } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { type Observable, of, Subject } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import type { AutomaticStudy } from '../../core/openapi';
import { ScopedApi } from '../api';
import { AutoStudyComponent, rankStudies } from './auto-study';

function choice(met:number,median:number|null,evaluated=24,total=24){
  return {met,total,evaluated,effort_staff_min:{median,count:evaluated,mean:null,p05:null,p95:null,
    minimum:null,maximum:null,distribution:[]}};
}

describe('automatic study ranking',()=>{
  it('ranks paired outcomes by attainment and then effort, preserving equal ranks and source order',()=>{
    const plans=[choice(10,20),choice(21,120),choice(21,75),choice(21,75),choice(21,null)];
    const prior=[...plans];
    const ranked=rankStudies(plans);
    expect(ranked.map(row=>row.rank)).toEqual([1,1,3,4,5]);
    expect(ranked.map(row=>row.plan)).toEqual([plans[2],plans[3],plans[1],plans[4],plans[0]]);
    expect(plans).toEqual(prior);
  });
  it('withholds rank on mismatched, failed, incomplete or empty samples',()=>{
    const first=choice(3,100);
    for(const other of [choice(1,75,0),choice(0,null,0,0),choice(1,75,20,20),choice(22,40,23)]){
      expect(rankStudies([first,other])).toEqual([{plan:first,rank:null},{plan:other,rank:null}]);
    }
    expect(rankStudies([first])[0]?.rank).toBeNull();
    expect(rankStudies([])).toEqual([]);
  });
});

@Component({
  imports:[AutoStudyComponent],
  template:`<app-auto-study runId="ref" [offerComparison]="true">
    <ng-template><button type="button" class="matching-plan">Run alternative</button></ng-template>
  </app-auto-study>`,
})
class StudyHost {
  readonly panel=viewChild.required(AutoStudyComponent);
}

function openPanel(viewer=false,choiceId:string|null='b'){
  const status={run_id:'ref',option_version_id:'a',run_ids:[] as string[],state:'waiting',message:'Waiting for the projection.'};
  const alternatives=['a','b'].map((id,i)=>({
    ...choice(2-i,40+i,2,2),option_version_id:id,name:i?'Lean':'Fast',attainment:{frequency:1-i/2},
  }));
  const report={id:'batch',case_set_id:'set',total:4,evaluated:4,failed:0,cancelled:0,
    alternatives,option_version_ids:['a','b'],cells:[],case_set:{id:'set',method:'seeded',count:2,ranges:[]}};
  const model={id:'model',case_set_id:'set',recommended_option_version_id:choiceId,
    assumptions:[],explanation:'Detailed scoring explanation',candidates:alternatives.map(plan=>({
      ...plan,feasible:true,support:plan.option_version_id===choiceId?'synthetic_only':'insufficient_support',
      limitations:plan.option_version_id===choiceId?[]:['Outside the training window.'],reasons:[],
      score:0.7,score_min:0.6,score_max:0.8,staff_min:75,
    }))};
  const api={current:()=>({generation:'g',exercise:'x'}),store:{revision:1,session:()=>({})},allows:()=>!viewer,
    get:vi.fn((path:string):Observable<unknown>=>of(path.endsWith('/analysis')?report:path.startsWith('/recommendations/')?model:{...status})),
    post:vi.fn()};
  TestBed.configureTestingModule({providers:[provideRouter([]),{provide:ScopedApi,useValue:api}]});
  const fixture=TestBed.createComponent(StudyHost);
  fixture.detectChanges();
  const update=(patch:object)=>{
    Object.assign(status,patch);
    fixture.componentInstance.panel().progress.refresh();
    fixture.detectChanges();
  };
  const finish=()=>update({state:'complete',run_ids:['other','ref'],option_version_ids:['a','b'],
    study_key:'study',batch_id:'batch',recommendation_id:'model',case_set_id:'set',total:4,evaluated:4,failed:0,cancelled:0});
  return {host:fixture.nativeElement as HTMLElement,fixture,panel:fixture.componentInstance.panel(),update,finish,get:api.get,post:api.post};
}

describe('automatic study actions',()=>{
  it.each([
    {action:'start',label:'Start paired analysis',state:'ready',advice_status:'idle'},
    {action:'retry_advice',label:'Retry local AI',state:'partial',advice_status:'failed'},
  ] as const)('shows accepted progress during the follow-up read for $label',({action,label,state,advice_status})=>{
    const {host,fixture,panel,update,get,post}=openPanel();
    update({state,advice_status,run_ids:['ref','other'],study_key:'study'});
    const before=panel.progress.value()!;
    const request=new Subject<AutomaticStudy>(),check=new Subject<AutomaticStudy>();
    post.mockReturnValue(request);
    get.mockReturnValueOnce(check);
    const button=host.querySelector<HTMLButtonElement>('button')!;
    expect(button.textContent).toBe(label);
    button.click();
    fixture.detectChanges();
    expect(button.disabled).toBe(true);
    expect(post).toHaveBeenCalledWith('/runs/ref/automatic-study',{action,study_key:'study',run_ids:before.run_ids});
    const accepted:AutomaticStudy={...before,state:'running',advice_status:'queued',total:4,pending:4};
    request.next(accepted);
    fixture.detectChanges();
    expect(panel.progress.state()).toBe('refreshing');
    expect(host.querySelector('.badge')?.textContent).toBe('Running');
    expect(host.textContent).toContain('AI queued');
    expect(host.textContent).not.toContain(label);
    panel.start(before,action);
    check.next({...accepted,state:'complete',pending:0,evaluated:4,advice_status:'succeeded'});
    fixture.detectChanges();
    expect(host.querySelector('.badge')?.textContent).toBe('Complete');
    panel.start(before,action);
    expect(post).toHaveBeenCalledTimes(1);
  });
  it('rejects a different pair and waits for verified progress before enabling another start',()=>{
    const {host,fixture,panel,update,get,post}=openPanel();
    update({state:'ready',run_ids:['ref','other'],study_key:'study'});
    const before=panel.progress.value()!;
    const check=new Subject<AutomaticStudy>();
    post.mockReturnValue(of({...before,state:'running',run_ids:['ref','unrelated']}));
    get.mockReturnValueOnce(check);
    const button=host.querySelector<HTMLButtonElement>('button')!;
    button.click();
    fixture.detectChanges();
    expect(panel.submit.problem()?.code).toBe('INVALID_RESPONSE');
    expect(panel.progress.value()).toBe(before);
    expect(button.disabled).toBe(true);
    panel.start(before);
    expect(post).toHaveBeenCalledTimes(1);
    check.next({...before});
    fixture.detectChanges();
    expect(button.disabled).toBe(false);
  });
  it('mounts the additional plan control only for a single, completed reference, then pins both runs',()=>{
    const {host,update,finish,post}=openPanel();
    expect(host.querySelector('.matching-plan')).toBeNull();
    update({run_ids:['other']});
    expect(host.querySelector('.matching-plan')).toBeNull();
    update({run_ids:['ref']});
    expect(host.querySelector('.matching-plan')).not.toBeNull();
    finish();
    expect(host.querySelector('.matching-plan')).toBeNull();
    const link=host.querySelector<HTMLAnchorElement>('a[href*="/comparisons"]')!;
    const target=new URL(link.getAttribute('href')!,'https://example.test');
    expect(Object.fromEntries(target.searchParams)).toEqual({generation:'g',run:'ref',match:'plans',peers:'other'});
    expect(post).not.toHaveBeenCalled();
  });
  it('keeps the model choice separate from the best simulated result, with details initially collapsed',()=>{
    const {host,finish}=openPanel();
    finish();
    expect(host.querySelector('.advisory')?.textContent).toContain('AI suggestion · Lean');
    expect(host.querySelector('article')?.textContent).toContain('Fast');
    expect(host.querySelector('article')?.textContent).toContain('Outside model support');
    expect(host.querySelector('details:not([open]) .method')?.textContent).toContain('Detailed scoring explanation');
    expect(host.querySelector('.advisory')?.textContent).toContain('Independent human approval');
  });
  it('shows abstention and keeps replay available without offering planner controls to a viewer',()=>{
    const {host,update,finish}=openPanel(true,null);
    update({run_ids:['ref']});
    expect(host.querySelector('.matching-plan')).toBeNull();
    expect(host.textContent).toContain('A planner');
    finish();
    expect(host.querySelector('.advisory')?.textContent).toContain('No supported AI choice');
    expect(host.querySelector('.advisory')?.textContent).toContain('Outside the training window.');
    expect(host.querySelector('a[href*="/comparisons"]')).toBeNull();
    expect(host.querySelector('app-sample-replay')).not.toBeNull();
  });
});
