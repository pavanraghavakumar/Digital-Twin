import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatDialogRef } from '@angular/material/dialog';
import { describe, expect, it, vi } from 'vitest';
import { ExerciseMenu } from '../../core/exercise-menu';
import type { Run } from '../../core/openapi';
import { ScopedApi } from '../api';
import { scenario, type Practice } from '../encounters/custom';
import { BattlePreviewComponent, WorkflowBattleComponent, workflowBattle } from './workflow-battle';

function projection(area='TRAIL'):Run {
  return {id:'original',status:'succeeded',generation:'current',run_generation:'current',package_version:'v1',
    scene_id:'blue-quay',artwork_available:true,activities:[{binding:area+'-L1'},{binding:area+'-L2'}]} as unknown as Run;
}

const authored:Practice={
  name:'Breakwater',setting:'harbour',light:'Night',seconds:83,key:'cutter',bonus:3,
  blue:['cutter','frigate'],red:['frigate','cutter'],chapters:['Depart','Approach','Turn','Finish'],
};

describe('fictional practice from a run',()=>{
  it.each([
    ['TRAIL','ridge','Land'],['BRIDGE','town','Land'],['LIFT','glacier','Air'],['RUNWAY','runway','Air'],
    ['REEF','reef','Sea'],['DOCK','harbour','Sea'],['DEPOT','snow','Land'],['FLOOD','town','Land'],
    ['FIRE','runway','Air'],['ISLAND','strait','Sea'],
  ])('matches %s to the %s setting in the %s domain',(area,setting,domain)=>{
    const game=workflowBattle(projection(area))!;
    expect(game).toMatchObject({id:setting,domain});
    expect(scenario(game)).toBeUndefined();
  });

  it('uses the saved scene when bindings are ambiguous and rejects unavailable or historical projections',()=>{
    const run=projection();
    run.activities[1]!.binding='LIFT-L2';
    expect(workflowBattle(run)?.id).toBe('harbour');
    expect(workflowBattle({...run,scene_id:'cloud-field'})?.id).toBe('runway');
    for(const patch of [{status:'failed'},{status:'running'},{run_generation:'historical'}] as const){
      expect(workflowBattle({...run,...patch})).toBeNull();
      expect(workflowBattle({...run,...patch},authored)).toBeNull();
    }
  });

  it('uses an authored game in preference to the scenery and rejects an invalid authored game',()=>{
    const run=projection();
    expect(scenario(workflowBattle(run,authored)!)).toEqual(authored);
    expect(workflowBattle(run,{...authored,seconds:4})).toBeNull();
  });
});

function openGame(entry:Partial<Record<'id'|'generation'|'package_version',string>>={}){
  const scope=signal({exercise:'ex',generation:'current'});
  const current=signal({id:'ex',generation:'current',package_version:'v1',combat:authored,...entry});
  const session=signal({forced:false}),read=signal(true),execute=signal(true);
  const store={scope,session,revision:1};
  const dialog={disableClose:false,close:vi.fn()};
  TestBed.configureTestingModule({providers:[
    {provide:MatDialogRef,useValue:dialog},{provide:ExerciseMenu,useValue:{current}},
    {provide:ScopedApi,useValue:{store,allows:(permission:string)=>permission==='dt.exercise.read'?read():permission==='dt.run.execute'&&execute()}},
  ]});
  const fixture=TestBed.createComponent(WorkflowBattleComponent);
  fixture.componentRef.setInput('plan',projection());
  return {fixture,game:fixture.componentInstance.game,scope,current,session,read,execute,store,dialog};
}

describe('exercise battle scope',()=>{
  it('uses a local setting preview without canvas and hides all artwork on loss of read access',()=>{
    const {read,execute}=openGame();
    execute.set(false);
    const preview=TestBed.createComponent(BattlePreviewComponent);
    preview.componentRef.setInput('plan',projection());
    vi.stubGlobal('CanvasRenderingContext2D',undefined);
    try{
      preview.detectChanges();
      preview.detectChanges();
    }finally{vi.unstubAllGlobals();}
    const root:HTMLElement=preview.nativeElement;
    expect(root.querySelector('img')?.getAttribute('src')).toBe('/battles/harbour.webp');
    expect(root.textContent).toContain('Setting preview');
    read.set(false);
    preview.detectChanges();
    expect(root.querySelector('img')).toBeNull();
    expect(root.querySelector('canvas:not(.source):not([hidden])')).toBeNull();
    expect(root.textContent).not.toContain(authored.name);
    preview.destroy();
  });
  it('stops interactive trials and prevents new variations when run access is removed',()=>{
    const {fixture,game,execute}=openGame();
    expect(game()).toBeTruthy();
    execute.set(false);
    expect(game()).toBeNull();
    fixture.componentInstance.another();
    expect(fixture.componentInstance.variation()).toBe(1);
    fixture.destroy();
  });
  it.each([{id:'other'},{generation:'older'},{package_version:'v2'}])('ignores another exercise or package (%o)',entry=>{
    const {game,fixture}=openGame(entry);
    expect(game()?.id).toBe('ridge');
    expect(game()?.practiceSeed).toBeUndefined();
    fixture.destroy();
  });

  it('pins the game at entry and stops showing it on access or session changes',()=>{
    const {game,fixture,scope,current,session,read,store,dialog}=openGame();
    expect(dialog.disableClose).toBe(true);
    expect(scenario(game()!)).toEqual(authored);
    current.update(row=>({...row,combat:{...authored,name:'New definition'}}));
    fixture.componentRef.setInput('plan',projection('DEPOT'));
    expect(game()?.name).toBe(authored.name);
    read.set(false);
    expect(game()).toBeNull();
    read.set(true);
    session.set({forced:true});
    expect(game()).toBeNull();
    session.set({forced:false});
    scope.set({exercise:'ex',generation:'older'});
    expect(game()).toBeNull();
    store.revision++;
    scope.set({exercise:'ex',generation:'current'});
    expect(game()).toBeNull();
    fixture.destroy();
    expect(dialog.disableClose).toBe(false);
  });
});
