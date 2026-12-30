import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { battles, plans, simulate, snapshot } from './battles';
import { practiceBattle } from './custom';
import { BattlePlayerComponent } from './player';
import { createSampler, type SampleRequest, type SampleResult } from './sampling';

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
function openPlayer(guided=true,reduced=false){
  vi.stubGlobal('Worker',TrialWorker);
  vi.stubGlobal('matchMedia',()=>({matches:reduced}));
  vi.stubGlobal('requestAnimationFrame',()=>1);
  vi.stubGlobal('cancelAnimationFrame',vi.fn());
  vi.spyOn(document,'hidden','get').mockReturnValue(false);
  Object.defineProperty(HTMLElement.prototype,'scrollIntoView',{configurable:true,value:vi.fn()});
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
      expect(choices()).toHaveLength(plans.length);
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
