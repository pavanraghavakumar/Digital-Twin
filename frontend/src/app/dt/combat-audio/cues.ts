import { airImpact, deckDelay, naval, type Simulation } from '../encounters/battles';
import { patrolFire, patrolRun } from '../encounters/patrol-fire';
import { advanceAt } from '../encounters/staging';
import { position, type Exchange } from '../combat/scenario';
import type { Board, Frame } from '../../shared/playback/fictional/story';

export const clips=['cannon','burst','sweep','hit','blast','splash','jet','engine'] as const;
export const motionClips=['engine','jet','rotor','steps'] as const;
export type MotionClip=typeof motionClips[number];
export type Clip=typeof clips[number]|MotionClip;
export interface Cue {at:number;clip:Clip;pan:number;level:number}

// One loop per moving group, regardless of formation size. Ground units
// use the same stop/start windows as their wheels, wakes and strides.
export type Motion=Partial<Record<MotionClip,number>>;
export function battleMotion(scene:Simulation,time:number,detailed=false):Motion{
  const motion:Motion={};
  for(const unit of scene.units){
    if(time>=unit.lost)continue;
    switch(unit.kind){
      case 'fighter':case 'interceptor':case 'bomber':
        motion.jet=.085;
        break;
      case 'helicopter':
        // Airborne rotors keep spinning during a hover.
        motion.rotor=.09;
        break;
      default:{
        let pace=advanceAt(scene,unit,time).pace;
        if(unit.kind==='patrol'&&detailed){
          const count=scene.battle.id==='orchard'||(unit.id+scene.run)%2===0?8:7;
          for(let i=5;i<count;i++)pace=Math.max(pace,patrolRun(scene,unit,i,time)?.pace??0);
        }
        if(!pace)break;
        if(unit.kind==='patrol')motion.steps=.15;
        else motion.engine=Math.max(motion.engine??0,.05+.055*pace);
      }
    }
  }
  return motion;
}

export function turnMotion(turn:Exchange,time:number):Motion{
  const moving=[0,3].some(i=>Math.abs(position(i,time+.02,turn).x-position(i,time,turn).x)>.0001);
  return moving?{engine:.105}:{};
}

export function storyMotion(frame:Frame|null|undefined):Motion{
  const motion:Motion={};
  for(const actor of frame?.actors??[]){
    if(actor.clip==='walk')motion.steps=.15;
    if(actor.clip==='drive')motion.engine=.105;
  }
  return motion;
}

/** All sounds are derived from existing simulated events. No new draws, hits or points. */
export function battleCues(scene:Simulation,includePatrols=false):Cue[]{
  const events:Cue[]=[];
  for(const event of scene.events){
    const source=scene.units[event.source]!, target=scene.units[event.target]!;
    const pan=source.side==='Blue'?-.42:.42;
    const cannon=['tank','frigate'].includes(source.kind);
    const ship=['frigate','carrier','cutter'].includes(target.kind);
    const firing=cannon?'cannon':event.effect==='trail'?'sweep':'burst';
    events.push({at:event.at,clip:firing,pan,level:cannon?1:.93});
    if(includePatrols&&scene.battle.elimination&&naval(source.kind)){
      for(const i of [0,2]){
        const at=event.at+deckDelay(i);
        if(at<source.lost)events.push({at,clip:'burst',pan,level:.4});
      }
    }
    if(event.lost)events.push({at:event.end,clip:'blast',pan:-pan,level:.95});
    else if(event.hit)events.push({at:event.end,clip:'hit',pan:-pan,level:.42});
    if(event.lost){
      const landing=airImpact(scene,target);
      if(landing&&landing.at>event.end)events.push({
        at:landing.at,clip:landing.water?'splash':'blast',pan:-pan,level:.87,
      });
    }
    if(ship&&(event.lost||!event.hit))events.push({at:event.end,clip:'splash',pan:-pan,level:.68});
  }
  if(includePatrols)for(const [id,volleys] of patrolFire(scene)){
    const pan=scene.units[id]!.side==='Blue'?-.54:.54;
    for(const {at} of volleys)events.push({at,clip:'burst',pan,level:.46});
  }
  return events.sort((a,b)=>a.at-b.at);
}

export function turnCues(turn:Exchange):Cue[]{
  const events:Cue[]=[];
  for(const [red,move] of [turn.action,turn.response].entries()){
    if(move!=='press')continue;
    const at=red?3.15:1.45, pan=red?.42:-.42;
    events.push({at,clip:'cannon',pan,level:1},{at:at+.55,clip:'blast',pan:-pan,level:.67});
  }
  return events;
}

// Version 1.1 reuses these action names for an amber safety beacon and
// maintenance checks. Only the original verified script describes firing.
export function storyCues(story:Board):Cue[]{
  if(story.saved.package_version!=='1.0.0')return [];
  const events:Cue[]=[];
  for(const {at,action,target} of story.script.branch.cues){
    if(action==='flash')events.push({at,clip:'cannon',pan:.32,level:1});
    if(action==='response')events.push({at,clip:'burst',pan:-.32,level:.93});
    if(action==='impact')events.push({at,clip:'hit',pan:target==='dusk-1'?.32:-.32,level:.5});
  }
  return events;
}

/** Only cross cues on continuous playback. A paused seek, jump or rewind
 * establishes a new cursor and must never emit the skipped exchanges. */
export function crossed(cues:readonly Cue[],from:number,to:number,rate:number){
  if(!Number.isFinite(from)||!Number.isFinite(to)||!Number.isFinite(rate)||rate<=0||
    from>=to||to-from>.36*rate+.02)return [];
  return cues.filter(e=>from<e.at&&e.at<=to);
}
