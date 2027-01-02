import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import type { GetBatchAnalysisResponse as Study } from '../../core/openapi';
import { ScopedApi } from '../api';
import { SampleReplayComponent } from './sample-replay';

function study(count:number){
  const cases=Array.from({length:count},(_,i)=>({id:'case-'+i,case_no:i+1,sample_id:'digest-'+i,name:'Draw '+i}));
  return {
    id:'study',case_set_id:'set',case_set:{id:'set',cases,method:'seeded',seed:8},
    horizon_xt:'2026-12-25T10:00:00Z',option_version_ids:['a','b'],finished:false,
    alternatives:[{option_version_id:'a',name:'One'},{option_version_id:'b',name:'Two'}],
    cells:cases.flatMap((c,i)=>['a','b'].map(plan=>({...c,case_id:c.id,option_version_id:plan,
      run_id:plan+i,status:'succeeded',completion_xt:new Date(Date.UTC(2026,11,25,9,10+i)).toISOString(),
      objective_met:true,staff_min:30,changes:[]}))),
  } as unknown as Study;
}

describe('Sample replay selection',()=>{
  it('keeps an explicitly chosen run through progress updates, and clears it for a different plan',()=>{
    TestBed.configureTestingModule({providers:[{provide:ScopedApi,useValue:{}}]});
    const fixture=TestBed.createComponent(SampleReplayComponent);
    fixture.componentRef.setInput('study',study(3));
    fixture.componentRef.setInput('initialVersion','b');
    fixture.detectChanges();
    const host=fixture.nativeElement as HTMLElement,component=fixture.componentInstance;
    expect(component.version()).toBe('b');
    expect(host.querySelector('app-playback-launcher')).toBeNull();
    host.querySelectorAll<HTMLButtonElement>('.pick')[1]!.click();
    fixture.detectChanges();
    expect(component.selected()?.cell.run_id).toBe('b1');
    expect(component.selected()?.rank).toBe('Typical');
    expect(host.querySelector('app-playback-launcher button')?.getAttribute('aria-label')).toContain('Two · Case 2');
    fixture.componentRef.setInput('study',study(7));
    fixture.detectChanges();
    expect(component.selected()?.cell.run_id).toBe('b1');
    expect(component.selected()?.rank).toBeUndefined();
    const plan=host.querySelector('select')!;
    plan.value='a';plan.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(component.selected()).toBeNull();
    expect(host.querySelector('app-playback-launcher')).toBeNull();
  });

  it('allows explicit partial playback and removes the launcher if the run no longer belongs to this plan',()=>{
    TestBed.configureTestingModule({providers:[{provide:ScopedApi,useValue:{}}]});
    const fixture=TestBed.createComponent(SampleReplayComponent);
    const partial=study(1);
    partial.cells[0]!.completion_xt=null;
    partial.cells[0]!.objective_met=false;
    fixture.componentRef.setInput('study',partial);
    fixture.componentRef.setInput('embedded',true);
    fixture.detectChanges();
    const host=fixture.nativeElement as HTMLElement;
    expect(host.querySelector('.pick')).toBeNull();
    expect(host.querySelector('app-playback-launcher')).toBeNull();
    const label=Array.from(host.querySelectorAll('label')).find(item=>item.textContent?.trim().startsWith('Saved sample'));
    const select=label!.querySelector('select')!;
    expect(select.options[1]?.textContent).toContain('Incomplete');
    select.value='a0';
    select.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(host.querySelector('app-playback-launcher')).not.toBeNull();
    expect(host.querySelector('.result')?.textContent).toContain('Objective missed');
    const refreshed=study(2);
    refreshed.cells[0]!.option_version_id='b';
    fixture.componentRef.setInput('study',refreshed);
    fixture.detectChanges();
    expect(host.querySelector('app-playback-launcher')).toBeNull();
    expect(host.textContent).toContain('This sample is unavailable.');
  });
});
