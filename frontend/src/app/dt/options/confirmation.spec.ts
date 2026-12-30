import { provideHttpClient } from '@angular/common/http';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { NEVER, Subject, of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { SessionStore } from '../../core/session';
import { DtStreamService } from '../../core/stream';
import { DtSimulationService } from '../runs/service';
import { OptionEditorPageComponent } from './editor';
import { DtOptionService, Option } from './service';

function editor() {
  const answer=new Subject<boolean>(), changed=signal(0);
  const open=vi.fn(()=>({afterClosed:()=>answer}));
  const item={id:'lean',version:3,name:'Lean',status:'candidate',is_reference:false,
    head:{id:'version-one',version_no:1}} as Option;
  const reload=new Subject<Option>();
  const get=vi.fn().mockReturnValueOnce(of(item)).mockReturnValue(reload);
  const reference=vi.fn(()=>NEVER),dismiss=vi.fn(()=>NEVER);
  TestBed.configureTestingModule({providers:[provideRouter([]),provideHttpClient(),
    {provide:MatDialog,useValue:{open}},{provide:DtStreamService,useValue:{changed}},
    {provide:DtSimulationService,useValue:{objectives:()=>of({activity_templates:[]}),runs:()=>of([])}},
    {provide:DtOptionService,useValue:{get,versions:()=>of([item.head]),reference,dismiss}},
    {provide:ActivatedRoute,useValue:{paramMap:of(convertToParamMap({oid:item.id})),queryParamMap:of(convertToParamMap({}))}},
  ]}).overrideComponent(OptionEditorPageComponent,{set:{template:'',imports:[]}});
  const store=TestBed.inject(SessionStore);
  store.establish({actor:'planner',csrf:'token',expiresAt:Date.now()+300000,permissions:[],
    grants:[{exercise:'north',generation:'n1',version:'1',options:[],decisions:[],links:{},
      permissions:['dt.exercise.read','dt.option.edit']}]});
  store.select('north','n1');
  const fixture=TestBed.createComponent(OptionEditorPageComponent);
  const component=fixture.componentInstance;
  fixture.detectChanges();
  const refresh=()=>{
    changed.update(n=>n+1);
    fixture.detectChanges();
    expect(component.data.state()).toBe('refreshing');
  };
  const finish=(next:Option)=>{
    reload.next(next);
    reload.complete();
    fixture.detectChanges();
  };
  return {answer,open,item,reference,dismiss,store,fixture,component,refresh,finish,reload};
}

describe('option confirmation during a live refresh',()=>{
  for(const action of ['reference','dismiss'] as const) {
    it('rechecks the reviewed version and submits '+action+' once after a refresh',()=>{
      const context=editor();
      const {component,answer,open,refresh,finish,item,fixture}=context;
      component.update(item,action);
      expect(open).toHaveBeenCalledOnce();
      refresh();
      answer.next(true);
      fixture.detectChanges();
      expect(context[action]).not.toHaveBeenCalled();
      finish({...item});
      expect(context[action]).toHaveBeenCalledExactlyOnceWith(item);
      fixture.detectChanges();
      expect(context[action]).toHaveBeenCalledOnce();
    });
  }
  it('never submits after a version change, even if the original version appears again',()=>{
    const {component,answer,refresh,finish,item,reference,fixture}=editor();
    component.update(item,'reference');
    refresh();
    answer.next(true);
    finish({...item,version:4});
    component.data.value.update(data=>({...data!,item:{...data!.item!,version:3}}));
    fixture.detectChanges();
    expect(reference).not.toHaveBeenCalled();
    expect(component.interrupted()).toBe(true);
  });
  it('discards a confirmation if the operator leaves the exercise and returns',()=>{
    const {component,answer,refresh,finish,item,reference,store}=editor();
    component.update(item,'reference');
    refresh();
    answer.next(true);
    store.clearSelection();
    store.select('north','n1');
    finish(item);
    expect(reference).not.toHaveBeenCalled();
  });
  it('does not write when the operator cancels during a refresh',()=>{
    const {component,answer,refresh,finish,item,reference}=editor();
    component.update(item,'reference');
    refresh();
    answer.next(false);
    finish(item);
    expect(reference).not.toHaveBeenCalled();
    expect(component.interrupted()).toBe(false);
  });
  it('explains a version change between pressing Confirm and the dialog closing',()=>{
    const {component,answer,refresh,finish,item,reference}=editor();
    component.update(item,'reference');
    refresh();
    finish({...item,version:4});
    answer.next(true);
    expect(component.interrupted()).toBe(true);
    expect(reference).not.toHaveBeenCalled();
  });
  it('allows an in-flight confirmation to be cancelled and blocks a second dialog',()=>{
    const {component,answer,open,refresh,finish,item,reference,fixture}=editor();
    refresh();
    component.update(item,'reference');
    answer.next(true);
    fixture.detectChanges();
    expect(component.locked()).toBe(true);
    component.update(item,'dismiss');
    expect(open).toHaveBeenCalledOnce();
    component.cancelPending();
    finish(item);
    expect(component.locked()).toBe(false);
    expect(reference).not.toHaveBeenCalled();
  });
  it('rejects a failed refresh and cannot resurrect the change on retry',()=>{
    const {component,answer,refresh,reload,item,reference,fixture}=editor();
    component.update(item,'reference');
    refresh();
    answer.next(true);
    fixture.detectChanges();
    reload.error(new Error('read failed'));
    fixture.detectChanges();
    expect(component.data.state()).toBe('stale');
    expect(component.interrupted()).toBe(true);
    expect(component.pending()).toBeNull();
    expect(component.locked()).toBe(true);
    expect(reference).not.toHaveBeenCalled();
  });
  it('expires a confirmation if refreshes keep replacing the in-flight read',()=>{
    const {component,answer,refresh,finish,item,reference,fixture}=editor();
    vi.useFakeTimers();
    try {
      component.update(item,'reference');
      refresh();
      answer.next(true);
      fixture.detectChanges();
      vi.advanceTimersByTime(6_000);
      refresh();
      vi.advanceTimersByTime(4_000);
      expect(component.pending()).toBeNull();
      expect(component.interrupted()).toBe(true);
      finish(item);
      expect(reference).not.toHaveBeenCalled();
    } finally {vi.useRealTimers();}
  });
});
