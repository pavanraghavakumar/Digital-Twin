import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { type Observable, of, Subject } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import type { AdversaryRun } from '../../core/openapi';
import { ScopedApi } from '../api';
import { DtSimulationService } from '../runs/service';
import { AdversaryPageComponent } from './adversary';

const hash='a'.repeat(64);
const run:AdversaryRun={
  id:'one',baseline_id:'sealed',created_at:'2026-12-25T14:00:00Z',finished_at:null,generation:'g',
  status:'running',version:2,seq:1,validation_status:'Unvalidated',error_code:null,
  input_sha256:hash,result_sha256:null,model_sha256:hash,model_version:'1',engine_version:'tree',
};
const other={...run,id:'two'};
const cancelled:AdversaryRun={...run,status:'cancelled',version:3,error_code:'CANCELLED',finished_at:'2026-12-25T14:01:00Z'};

function openRun(viewer=false){
  const reply=new Subject<AdversaryRun>();
  const post=vi.fn(()=>reply);
  const get=vi.fn((path:string):Observable<unknown>=>{
    if(path==='/adversary/model')return of({model:null});
    if(path==='/adversary/runs')return of({items:[run,other],total:2,next_cursor:null});
    return of(path.endsWith('/one')?run:other);
  });
  const api={current:()=>({generation:'g',exercise:'x'}),store:{revision:1,session:()=>({})},allows:()=>!viewer,get,post};
  TestBed.configureTestingModule({providers:[provideRouter([]),{provide:ScopedApi,useValue:api},
    {provide:DtSimulationService,useValue:{baselines:()=>of([])}}]});
  const fixture=TestBed.createComponent(AdversaryPageComponent),component=fixture.componentInstance;
  component.open(run.id);
  fixture.detectChanges();
  const trace=(fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('.trace')!;
  return {fixture,component,trace,get,post,reply};
}

describe('simulation cancellation',()=>{
  it('keeps the cancelled status when an earlier poll returns late',()=>{
    const {fixture,component,trace,get,post,reply}=openRun();
    const button=trace.querySelector<HTMLButtonElement>('.actions button')!;
    button.click();
    fixture.detectChanges();
    expect(button.disabled).toBe(true);
    expect(trace.textContent).toContain('Cancelling run');
    const poll=new Subject<AdversaryRun>();
    get.mockReturnValueOnce(poll);
    component.current.refresh();
    reply.next(cancelled);
    poll.next(run);
    fixture.detectChanges();
    expect(trace.textContent).toContain('Run · Cancelled');
    expect(trace.textContent).not.toContain('Cancel run');
    component.cancel(run);
    component.cancel(cancelled);
    expect(post).toHaveBeenCalledOnce();
    expect(post).toHaveBeenCalledWith('/adversary/runs/one/cancel',{version:2},2);
  });
  it('leaves a newly selected run alone when cancellation finishes',()=>{
    const {fixture,component,reply}=openRun();
    component.cancel(run);
    component.open(other.id);
    fixture.detectChanges();
    reply.next(cancelled);
    fixture.detectChanges();
    expect(component.row()).toBe(other);
  });
  it('waits for a verified status after an unsuccessful cancellation',()=>{
    const {fixture,component,trace,get,post,reply}=openRun();
    const check=new Subject<AdversaryRun>();
    get.mockReturnValueOnce(check);
    component.cancel(run);
    reply.error(new Error('Connection interrupted'));
    fixture.detectChanges();
    const button=trace.querySelector<HTMLButtonElement>('.actions button')!;
    expect(button.disabled).toBe(true);
    component.cancel(run);
    expect(post).toHaveBeenCalledOnce();
    check.next(run);
    fixture.detectChanges();
    expect(button.disabled).toBe(false);
  });
  it('does not allow a viewer to cancel a running simulation',()=>{
    const {component,trace,post}=openRun(true);
    expect(trace.textContent).toContain('Run · Running');
    expect(trace.textContent).not.toContain('Cancel run');
    component.cancel(run);
    expect(post).not.toHaveBeenCalled();
  });
});
