import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { provideRouter } from '@angular/router';
import { NEVER, Subject, of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import type { PreparedUpdate } from '../../core/openapi';
import { DtStreamService } from '../../core/stream';
import { ScopedApi } from '../api';
import { UpdateQueueComponent } from './queue';

function setup(legacy=false){
  const answer=new Subject<boolean>(),open=vi.fn(()=>({afterClosed:()=>answer}));
  const head:PreparedUpdate={id:'u',version:3,sequence_no:legacy?2:1,name:'Reviewed report',
    summary:'Staff availability',applied_at:null,report_count:1,validation_status:'verified',
    effective_xt:'2026-12-25T09:00:00Z'};
  const state=signal('ready'),connection=signal('online');
  const value=signal({id:'north',code:legacy?'EX-AI-DEMO':'EX-NORTH-01',generation:'g1',status:'open',feed:{state:'paused',pending:false}});
  const history:{id:string}[]=[];
  const attempts:{id:string;state:string}[]=[];
  const allowed=signal(true);
  const api={store:{revision:1,session:()=>({forced:false})},allows:allowed,
    current:()=>({exercise:'north',generation:'g1'}),
    get:vi.fn((path:string)=>of({items:path==='/updates'?[head]:path==='/decisions'?history:attempts,next_cursor:null})),post:vi.fn(()=>NEVER)};
  TestBed.configureTestingModule({providers:[provideRouter([]),
    {provide:ScopedApi,useValue:api},{provide:MatDialog,useValue:{open}},
    {provide:DtStreamService,useValue:{changed:signal(0),connection,status:{value,state}}},
  ]}).overrideComponent(UpdateQueueComponent,{set:{template:'',imports:[]}});
  const fixture=TestBed.createComponent(UpdateQueueComponent);
  fixture.detectChanges();
  return {component:fixture.componentInstance,api,head,state,value,connection,open,answer,allowed,history,attempts};
}

describe('Confirming a prepared update',()=>{
  it('recovers generated field prerequisites when a running server predates binding metadata',()=>{
    const {component,api,history,attempts,head}=setup(true);
    const first=()=>component.pending()[0]!;
    expect(first().apply_blocker).toBe('approval_required');
    history.push({id:'d'});
    component.queue.refresh();
    expect(first().apply_blocker).toBe('execution_required');
    attempts.push({state:'active',id:'first-attempt'});
    component.queue.refresh();
    expect(first().execution_id).toBe('first-attempt');
    expect(component.ready(first())).toBe(true);
    attempts[0]!.state='cancelled';
    component.queue.refresh();
    expect(first().apply_blocker).toBe('new_attempt_required');
    Object.assign(head,{apply_blocker:null,execution_id:null});
    api.get.mockClear();
    component.queue.refresh();
    expect(api.get).toHaveBeenCalledTimes(1);
    expect(first()).toEqual(head);
  });
  it('keeps reports on hold until the approved execution is available and pins the reviewed attempt',()=>{
    const {component,api,head,open,answer}=setup();
    for(const apply_blocker of ['approval_required','execution_required','new_attempt_required','window_passed'] as const){
      const held={...head,apply_blocker};
      component.queue.value.set([held]);
      component.apply(held);
      component.apply(head);
      expect(open).not.toHaveBeenCalled();
      expect(api.post).not.toHaveBeenCalled();
    }
    const active={...head,execution_id:'attempt1'};
    component.queue.value.set([active]);
    component.apply(active);
    expect(open).toHaveBeenCalledOnce();
    answer.next(true);
    expect(api.post).toHaveBeenCalledExactlyOnceWith('/updates/u/apply',{execution_id:'attempt1'},3);
    component.apply(active);
    answer.next(true);
    expect(api.post).toHaveBeenCalledTimes(1);
  });
  it('requires a ready snapshot to open, then retains a confirmed target during an online reread',()=>{
    const {component,api,head,state,open,answer}=setup();
    state.set('refreshing');
    component.apply(head);
    expect(open).not.toHaveBeenCalled();
    state.set('ready');
    component.apply(head);
    expect(open).toHaveBeenCalledOnce();
    state.set('refreshing');
    component.queue.state.set('refreshing');
    answer.next(true);
    expect(api.post).toHaveBeenCalledExactlyOnceWith('/updates/u/apply',null,3);
  });
  const invalidate:Record<string,(test:ReturnType<typeof setup>)=>void>={
    'queue failure':t=>t.component.queue.state.set('stale'),
    'failed status':t=>t.state.set('error'),
    'permission loss':t=>t.allowed.set(false),
    'session replacement':t=>t.api.store.revision++,
    'disconnection':t=>t.connection.set('retrying'),
    'changed scope':t=>t.value.update(v=>({...v,id:'yard'})),
    'new generation':t=>t.value.update(v=>({...v,generation:'g2'})),
    'feed resume':t=>t.value.update(v=>({...v,feed:{...v.feed,state:'running'}})),
    'pending transfer':t=>t.value.update(v=>({...v,feed:{...v.feed,pending:true}})),
    'changed version':t=>t.component.queue.value.set([{...t.head,version:4}]),
    'new execution':t=>t.component.queue.value.set([{...t.head,execution_id:'attempt2'}]),
    'new approval hold':t=>t.component.queue.value.set([{...t.head,apply_blocker:'approval_required'}]),
    'different target':t=>t.component.queue.value.set([{...t.head,id:'replacement'}]),
    'already applied':t=>t.component.queue.value.set([{...t.head,applied_at:t.head.effective_xt}]),
  };
  for(const [label,change] of Object.entries(invalidate)){
    it('prevents submission after '+label,()=>{
      const test=setup();
      test.component.apply(test.head);
      expect(test.open).toHaveBeenCalledOnce();
      change(test);
      test.answer.next(true);
      expect(test.api.post).not.toHaveBeenCalled();
      expect(test.component.invalidated()).toBe(true);
    });
  }
});
