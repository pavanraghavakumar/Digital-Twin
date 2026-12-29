import type { Simulation } from '../encounters/battles';
import type { Exchange } from '../combat/scenario';

export const clips=['cannon','burst','sweep','hit','blast','splash','jet','engine'] as const;
export type Clip=typeof clips[number];
export interface Cue {at:number;clip:Clip;pan:number;level:number}

/** All sounds are derived from existing simulated events. No new draws, hits or points. */
export function battleCues(scene:Simulation):Cue[]{
  const events:Cue[]=[];
  const air=scene.battle.domain==='Air';
  if(air)for(const [index,phase] of scene.phases.entries())
    events.push({at:phase.at+.15,clip:'jet',pan:index%2?.28:-.28,level:.4});
  for(const event of scene.events){
    const source=scene.units[event.source]!, target=scene.units[event.target]!;
    const pan=source.side==='Blue'?-.42:.42;
    const cannon=['tank','frigate'].includes(source.kind);
    const ship=['frigate','carrier','cutter'].includes(target.kind);
    const firing=cannon?'cannon':event.effect==='trail'?'sweep':'burst';
    events.push({at:event.at,clip:firing,pan,level:cannon?.75:.55});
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
    events.push({at,clip:'cannon',pan,level:.8},{at:at+.55,clip:'blast',pan:-pan,level:.67});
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
