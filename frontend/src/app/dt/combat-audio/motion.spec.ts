import { describe, expect, it } from 'vitest';
import fixture from '../../../../../fixtures/EX-LANTERN-01/scene.json';
import type { LanternStoryboard } from '../../core/openapi';
import { assemble, frameAt, type Script } from '../../shared/playback/fictional/story';
import { battles, deckDelay, shipCue, simulate, type Setting } from '../encounters/battles';
import { exchange, opening } from '../combat/scenario';
import { battleCues, battleMotion, crossed, storyCues, storyMotion, turnMotion } from './cues';
import { movementSamples, prepareSamples } from './effects';

function trial(id:Setting){
  return simulate(battles.find(b=>b.id===id)!,1,[0,1,0,2]);
}

it('synchronizes deck sound to the visible crew while retaining the main ship cue',()=>{
  const scene=simulate({...battles.find(b=>b.id==='strait')!,elimination:true},1,[0,0,0,0]);
  const shot=shipCue(scene,0)!;
  const cues=battleCues(scene,true);
  expect(cues.some(e=>e.at===shot.at)).toBe(true);
  expect(cues.some(e=>e.at===shot.at+deckDelay(0)&&e.clip==='burst')).toBe(true);
  expect(battleCues(scene).some(e=>e.at===shot.at+deckDelay(0))).toBe(false);
});
function lantern(story:'A'|'B',version:string){
  const script={...fixture,branch:fixture.branches.find(b=>b.key===story)} as unknown as Script;
  const saved={story,package_version:version,milestones:[
    {team:'Luma',started_min:30,completed_min:37},
    {team:'Vale',started_min:30,completed_min:story==='A'?39:null},
  ]} as LanternStoryboard;
  return assemble(saved,script);
}

describe('Sound follows moving groups',()=>{
  it('keeps engines, rotor and footfalls quiet, stops walking at cover and idles at the chapter hold',()=>{
    const scene=trial('ridge'),original=structuredClone(scene);
    const moving=battleMotion(scene,.35);
    expect(moving.engine).toBeGreaterThan(0);
    expect(moving.rotor).toBeGreaterThan(0);
    expect(moving.steps).toBeGreaterThan(0);
    expect(moving.jet).toBeUndefined();
    expect(battleMotion(scene,1).steps).toBeUndefined();
    expect(battleMotion(scene,17).engine).toBeUndefined();
    const shots=battleCues(scene).filter(c=>['cannon','burst','sweep'].includes(c.clip));
    expect(shots).toHaveLength(scene.events.length);
    expect(Math.min(...shots.map(c=>c.level))).toBeGreaterThan(5*Math.max(...Object.values(moving)));
    expect(scene).toEqual(original);
  });
  it('handles mixed formations and lost units, including seeking back before a loss',()=>{
    const scene=trial('flagship');
    for(const unit of scene.units)unit.lost=4;
    expect(battleMotion(scene,4)).toEqual({});
    const moving=battleMotion(scene,1);
    expect(moving.jet).toBeGreaterThan(0);
    expect(moving.rotor).toBeGreaterThan(0);
    expect(moving.engine).toBeGreaterThan(0);
    expect(Object.keys(battleMotion(trial('canyon'),3))).toEqual(['jet']);
  });
  it('does not run an engine during a stationary hold in a six-turn exchange',()=>{
    const turn=exchange(opening,'hold');
    expect(turnMotion(turn,.5)).toEqual({});
    expect(turnMotion(turn,2).engine).toBeGreaterThan(0);
    expect(turnMotion(turn,6)).toEqual({});
  });
  it.each(['A','B'] as const)('uses only the cast in motion in safety drill %s, with no firing or parked rotor',story=>{
    const board=lantern(story,fixture.version);
    expect(storyCues(board)).toEqual([]);
    const sounds=(time:number)=>Object.keys(storyMotion(frameAt(board,time))).sort();
    expect(sounds(1)).toEqual(['engine','steps']);
    expect(sounds(23)).toEqual(['engine']);
    expect(sounds(29)).toEqual([]);
    expect(sounds(32)).toContain('steps');
    expect(sounds(40)).toEqual([]);
    expect(sounds(45)).toEqual([]);
  });
  it('gates the shared action names by version, including during high speed playback and jumps',()=>{
    const cues=storyCues(lantern('B','1.0.0'));
    expect(cues.map(c=>[c.at,c.clip])).toEqual([[22,'cannon'],[24,'burst'],[25.5,'hit'],[28,'hit']]);
    expect(crossed(cues,21,22.15,4)).toEqual([cues[0]]);
    expect(crossed(cues,21,29,4)).toEqual([]);
    expect(crossed(cues,24,21,1)).toEqual([]);
    expect(storyCues(lantern('B','unreviewed'))).toEqual([]);
  });
});

describe('Local effect levels',()=>{
  const rate=24000;
  const peak=(samples:Float32Array)=>samples.reduce((result,v)=>Math.max(result,Math.abs(v)),0);
  it.each(['blast','hit'] as const)('keeps the %s rumble bounded, repeatable and tapered',clip=>{
    const samples=new Float32Array(rate),repeat=samples.slice();
    prepareSamples(clip,samples,rate);prepareSamples(clip,repeat,rate);
    expect(peak(samples)).toBeLessThan(.95);
    expect(peak(samples.subarray(rate*.15,rate*.32))).toBeGreaterThan(.02);
    expect(samples.at(-1)).toBe(0);
    expect(samples.every((v,i)=>v===repeat[i])).toBe(true);
  });
  it.each(['rotor','steps'] as const)('fades both ends of the %s loop and limits peaks',kind=>{
    const samples=movementSamples(kind,rate);
    prepareSamples(kind,samples,rate);
    expect(peak(samples)).toBeCloseTo(.32,2);
    expect(samples[0]).toEqual(0);
    expect(Math.abs(samples.at(-1)!)).toEqual(0);
  });
  it.each(['cannon','burst','sweep'] as const)('adds a bounded attack to %s and preserves its original tail',clip=>{
    const samples=new Float32Array(rate);
    samples[rate-1]=.2;
    prepareSamples(clip,samples,rate);
    expect(peak(samples)).toBeGreaterThan(.25);
    expect(peak(samples)).toBeLessThanOrEqual(.95);
    expect(samples.at(-1)).toBeCloseTo(.2);
    expect(peak(samples.subarray(rate/2,rate-1))).toBe(0);
  });
});
