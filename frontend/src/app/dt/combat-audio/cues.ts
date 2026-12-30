import type { Simulation } from '../encounters/battles';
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
export function battleMotion(scene:Simulation,time:number):Motion{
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
        const pace=advanceAt(scene,unit,time).pace;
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
export function battleCues(scene:Simulation):Cue[]{
  const events:Cue[]=[];
  for(const event of scene.events){
    const source=scene.units[event.source]!, target=scene.units[event.target]!;
    const pan=source.side==='Blue'?-.42:.42;
    const cannon=['tank','frigate'].includes(source.kind);
    const ship=['frigate','carrier','cutter'].includes(target.kind);
    const firing=cannon?'cannon':event.effect==='trail'?'sweep':'burst';
    events.push({at:event.at,clip:firing,pan,level:cannon?1:.93});
    if(event.lost)events.push({at:event.end,clip:'blast',pan:-pan,level:.95});
    else if(event.hit)events.push({at:event.end,clip:'hit',pan:-pan,level:.42});
    if(ship&&(event.lost||!event.hit))events.push({at:event.end,clip:'splash',pan:-pan,level:.68});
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
