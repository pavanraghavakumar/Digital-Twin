import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { By } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ExerciseMenu } from '../../core/exercise-menu';
import { ScopedApi } from '../api';
import { CombatComponent } from '../combat/combat';
import { battles, simulate, snapshot } from './battles';
import { practiceBattle } from './custom';
import { BattleHubComponent } from './hub';
import { BattlePlayerComponent } from './player';
import { createSampler, type SampleRequest, type SampleResult } from './sampling';

// The separate six-turn game below the library normally loads terrain on entry.
@Component({selector:'app-combat',template:''})
class SixTurnStub {}

// Keep the real sampler and verification path. Deliver each job only when
// the test is ready so the pending turn can be inspected before publication.
class TrialWorker {
  static jobs:TrialWorker[]=[];
  request!:SampleRequest;
  onmessage?:(event:{data:{completed:number;result:SampleResult}})=>void;
  postMessage(request:SampleRequest){this.request=request;TrialWorker.jobs.push(this);}
  terminate(){}
  finish(){
    const sampler=createSampler(this.request);
    const completed=sampler.step(this.request.trials);
    this.onmessage!({data:{completed,result:sampler.finish()}});
  }
}

const scroll=Object.getOwnPropertyDescriptor(HTMLElement.prototype,'scrollIntoView');
function stubPlayback(reduced:boolean){
  vi.stubGlobal('Worker',TrialWorker);
  vi.stubGlobal('matchMedia',()=>({matches:reduced}));
  vi.stubGlobal('requestAnimationFrame',()=>1);
  vi.stubGlobal('cancelAnimationFrame',vi.fn());
  vi.spyOn(document,'hidden','get').mockReturnValue(false);
  Object.defineProperty(HTMLElement.prototype,'scrollIntoView',{configurable:true,value:vi.fn()});
}
function openPlayer(guided=true,reduced=false){
  stubPlayback(reduced);
  const battle=reduced?practiceBattle({
    name:'Dawn crossing',setting:'harbour',light:'Day',seconds:65,key:'cutter',bonus:2,
    blue:['cutter','frigate'],red:['cutter','frigate'],chapters:['Start','Sail','Turn','End'],
  }):battles[0]!;
  const fixture=TestBed.createComponent(BattlePlayerComponent);
  fixture.componentRef.setInput('battle',battle);
  fixture.componentRef.setInput('run',1);
  fixture.componentRef.setInput('soundSession',{enabled:false,volume:55});
  if(guided)fixture.componentRef.setInput('context','Test plan v1');
  const player=fixture.componentInstance;
  player.trials.set(20);
  fixture.detectChanges();
  // Provide an existing surface so publishing a sample requires no WebGL context.
  player.scene.set(simulate(battle,1,player.orders()));
  player.ready.set(true);
  TrialWorker.jobs[0]!.finish();
  fixture.detectChanges();
  const host=fixture.nativeElement as HTMLElement;
  const choices=()=>host.querySelectorAll<HTMLButtonElement>('.turn .moves button');
  return {player,fixture,host,choices,duration:battle.seconds};
}

describe('guided battle turns',()=>{
  afterEach(()=>{
    TrialWorker.jobs=[];
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    if(scroll)Object.defineProperty(HTMLElement.prototype,'scrollIntoView',scroll);
    else Reflect.deleteProperty(HTMLElement.prototype,'scrollIntoView');
  });

  it('pauses before every new phase and continues without resampling an unchanged move',()=>{
    const {player,fixture,host,choices,duration}=openPlayer();
    const original=player.sample();
    expect(player.cinema()).toBe(true);
    expect(host.querySelector('header')?.textContent).toContain('Test plan v1');
    for(const phase of [1,2,3]){
      player.advance(duration);
      expect(player.turn()).toBe(phase);
      expect(player.time()).toBeCloseTo(duration*phase/4-.1);
      expect(player.index()).toBe(phase-1);
      expect(player.playing()).toBe(false);
      expect(host.querySelector<HTMLButtonElement>('.play')?.disabled).toBe(true);
      expect(choices()).toHaveLength(4);
      expect([...choices()].map(el=>el.dataset['move'])).toEqual(['0','1','2',String(phase+2)]);
      expect(host.querySelector('.view .turn')).toBeNull();
      expect(document.activeElement).toBe(choices()[0]);
      player.toggle();
      expect(player.playing()).toBe(false);
      choices()[0]!.click();
      fixture.detectChanges();
      expect(player.turn()).toBeNull();
      expect(player.time()).toBe(duration*phase/4);
      expect(player.playing()).toBe(true);
      expect(document.activeElement).toBe(host.querySelector('canvas'));
      expect(player.sample()).toBe(original);
    }
    player.advance(duration);
    fixture.detectChanges();
    expect(player.end()).toBe(true);
    expect(player.playing()).toBe(false);
    expect(choices()).toHaveLength(0);
    expect(host.querySelector('.result .finish')).not.toBeNull();
    expect(TrialWorker.jobs).toHaveLength(1);
  });

  it('resamples after a changed move while keeping all earlier events, scores and streams',()=>{
    const {player,fixture,choices,duration}=openPlayer();
    for(const phase of [1,2,3]){
      player.advance(duration/4);
      const stop=player.time(),before=player.sim(),sample=player.sample()!;
      const events=before.events.filter(event=>event.at<stop);
      const locked=sample.streams.slice(0,phase);
      const move=phase===2?2:1;
      choices()[move]!.click();
      const job=TrialWorker.jobs[phase]!;
      expect(job.request.locked).toEqual(locked);
      expect(job.request.orders[phase]).toBe(move);
      expect(player.blocked()).toBe(true);
      expect(player.time()).toBe(stop);
      player.commitChoice(0);
      expect(TrialWorker.jobs).toHaveLength(phase+1);
      job.finish();
      fixture.detectChanges();
      expect(player.turn()).toBeNull();
      expect(player.time()).toBe(duration*phase/4);
      expect(player.playing()).toBe(true);
      expect(player.sim().phases[phase]?.blue).toBe(move);
      expect(player.sample()?.streams.slice(0,phase)).toEqual(locked);
      expect(player.sim().events.filter(event=>event.at<stop)).toEqual(events);
      expect(snapshot(player.sim(),stop)).toEqual(snapshot(before,stop));
    }
  });

  it('allows only the unlocked move, keeps earlier phases and reports what happened',()=>{
    const {player,fixture,host,choices,duration}=openPlayer();
    for(const phase of [1,2,3]){
      player.advance(duration);
      const old=player.sim(),time=player.time();
      expect(choices()[3]!.textContent).toContain(['Escort','Refit','Surge'][phase-1]);
      player.commitChoice(phase===1?5:3);
      expect(player.turn()).toBe(phase);
      expect(TrialWorker.jobs).toHaveLength(phase);
      choices()[3]!.click();
      TrialWorker.jobs[phase]!.finish();
      fixture.detectChanges();
      expect(player.state().phase.blue).toBe(phase+2);
      expect(snapshot(player.sim(),time)).toEqual(snapshot(old,time));
      expect(host.querySelector('.order-cue')?.textContent).toContain(['Escort','Refit','Surge'][phase-1]);
    }
    player.advance(duration);
    fixture.detectChanges();
    expect(host.querySelector('.result-moves')?.textContent).toMatch(/Escort.*Refit.*Surge/);
  });

  it('omits unconfirmed defaults after seeking to the end or starting a replay',()=>{
    const {player,fixture,host,choices,duration}=openPlayer();
    player.advance(duration);
    choices()[0]!.click();
    player.seek(duration);
    fixture.detectChanges();
    expect(host.querySelector('.result-moves')?.textContent?.trim()).toBe('Pressure');
    player.toggle();
    player.seek(duration);
    fixture.detectChanges();
    expect(host.querySelector('.result-moves')).toBeNull();
  });

  it('starts Watch patrol inside the requested phase and still stops for the following orders',()=>{
    const {player,duration}=openPlayer();
    const phase=duration/4;
    player.scene.set(simulate(battles[0]!,1,[0,0,0,0]));
    player.seek(phase);
    const cue=player.patrolCue()!;
    expect(cue.at-phase).toBeLessThan(1.35);
    player.watchPatrol();
    expect(player.follow()).toBe(cue.source);
    expect(player.time()).toBe(phase);
    expect(player.playing()).toBe(true);
    player.advance(cue.at+.05-player.time());
    expect(player.current().movement).toBe('Firing');
    expect(player.turn()).toBeNull();
    player.advance(cue.end+.01-player.time());
    expect(player.current().movement).not.toBe('Firing');
    player.advance(phase);
    expect(player.turn()).toBe(2);
  });

  it('keeps the standalone library continuous across all four phases',()=>{
    const {player,fixture,host,choices,duration}=openPlayer(false);
    expect(player.cinema()).toBe(false);
    expect(host.querySelector('aside .actions')).not.toBeNull();
    player.advance(duration);
    fixture.detectChanges();
    expect(player.time()).toBe(duration);
    expect(player.turn()).toBeNull();
    expect(choices()).toHaveLength(0);
    expect(host.querySelector('.result .finish')).toBeNull();
  });

  it('starts a fresh variation in one click with the old scene queued for GPU cleanup',()=>{
    stubPlayback(true);
    TestBed.configureTestingModule({providers:[
      provideRouter([]),{provide:ExerciseMenu,useValue:{current:signal(null)}},
      {provide:ScopedApi,useValue:{}},{provide:MatDialog,useValue:{}},
    ]}).overrideComponent(BattleHubComponent,{
      remove:{imports:[CombatComponent]},add:{imports:[SixTurnStub]},
    });
    const fixture=TestBed.createComponent(BattleHubComponent);
    const host:HTMLElement=fixture.nativeElement;
    fixture.detectChanges();
    const dialog=host.querySelector('dialog')!;
    expect(host.querySelector('.practice')!.hasAttribute('inert')).toBe(false);
    dialog.showModal=()=>{dialog.open=true;};
    host.querySelector<HTMLButtonElement>('[aria-label="Open Dust ridge"]')!.click();
    fixture.detectChanges();
    expect(host.querySelector('.practice')!.hasAttribute('inert')).toBe(true);
    const first:BattlePlayerComponent=fixture.debugElement.query(By.directive(BattlePlayerComponent)).componentInstance;
    first.scene.set(simulate(first.battle(),1,first.orders()));
    first.ready.set(true);
    TrialWorker.jobs[0]!.finish();
    first.seek(12);
    first.choose(1);
    TrialWorker.jobs[1]!.finish();
    first.seek(first.battle().seconds);
    fixture.detectChanges();
    expect(first.orders()).toEqual([0,1,0,0]);
    expect(host.querySelector('.result')).not.toBeNull();
    const dispose=vi.fn();
    Object.assign(first,{viewer:{dispose}});
    const buttons=host.querySelectorAll<HTMLButtonElement>('app-battle-player header button');
    [...buttons].find(b=>b.textContent==='New variation')!.click();
    fixture.detectChanges();
    expect(dispose).toHaveBeenCalledWith(true);
    expect(host.querySelector('app-battle-player .title')?.textContent).toContain('Simulation 2');
    expect(host.querySelector('.result')).toBeNull();
    expect(TrialWorker.jobs).toHaveLength(3);
    expect(TrialWorker.jobs[2]!.request).toMatchObject({battleId:'ridge',run:2,orders:[0,0,0,0],locked:[]});
    fixture.destroy();
  });

  it('clears a pending decision on explicit seek and starts replay at the first phase',()=>{
    const {player,fixture,host,duration}=openPlayer();
    player.advance(duration);
    const slider=host.querySelector<HTMLInputElement>('input[aria-label="Simulation time"]')!;
    slider.valueAsNumber=duration/2;
    slider.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(player.turn()).toBeNull();
    expect(player.index()).toBe(2);
    expect(player.playing()).toBe(false);
    player.toggle();
    player.advance(duration);
    expect(player.turn()).toBe(3);
    player.replay();
    fixture.detectChanges();
    expect(player.turn()).toBeNull();
    expect(slider.valueAsNumber).toBe(0);
    expect(player.playing()).toBe(true);
    player.advance(duration);
    expect(player.turn()).toBe(1);
  });

  it('respects reduced motion on entry, a quarter-second authored boundary and replay',()=>{
    const {player,choices,duration}=openPlayer(true,true);
    expect(player.playing()).toBe(false);
    player.toggle();
    player.advance(duration);
    expect(player.time()).toBeCloseTo(duration/4-.05);
    choices()[0]!.click();
    expect(player.time()).toBe(duration/4);
    expect(player.turn()).toBeNull();
    expect(player.playing()).toBe(false);
    player.replay();
    expect(player.time()).toBe(0);
    expect(player.playing()).toBe(false);
  });
});
