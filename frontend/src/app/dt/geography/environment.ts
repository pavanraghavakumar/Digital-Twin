/** Local lighting and motion samples. Never modifies the exercise clock or evidence. */
import type { Scene, State } from './playback';

export const daylights=['Daylight','Dusk','Night'] as const;
export const conditions=['Clear','Overcast','Light rain','Mist'] as const;
export type Daylight=typeof daylights[number];
export type Weather=typeof conditions[number];
export interface Appearance {daylight:Daylight;weather:Weather;reduced:boolean}
export const normal:Appearance={daylight:'Daylight', weather:'Clear',reduced:false};
export function environment({daylight,weather,reduced}:Appearance,time:number){
  const day=daylight==='Daylight', dusk=daylight==='Dusk', clear=weather==='Clear';
  const mist=weather==='Mist',wet=weather==='Light rain';
  const sky=day?(clear?'#c0d7d8':mist?'#bccdcc':'#96adbb'):dusk?(clear?'#d59578':'#967e81'):(clear?'#19354d':'#364456');
  return {sky,skyLight:day?'#f0ffff':dusk?'#f6d2b8':'#b0d7ff',sun:day?'#fff2ce':dusk?'#ffbb83':'#91bfff',
    ambient:day?1.75:dusk?1.44:1.24,intensity:(day?2.25:dusk?1.42:1.1)*(clear?1:.68),
    fogNear:mist?50:wet?90:157,fogFar:mist?222:wet?277:320,shadow:clear?(day?.22:.28):.12,
    roughness:wet?.41:.84,wet,wind:wet?1.5:clear?.65:1,water:day?(clear?'#317989':'#426b78'):dusk?'#6a6474':'#244964',
    phase:reduced?0:time};
}
export function drop(index:number,t:number):[number,number,number]{
  const y=26-((index*17.26+t*11)%26);
  return [((index*53)%148)+.13*y,y,-((index*37)%100)];
}
export function transportReturn(scene:Scene):Scene{
  const extra=scene.return_track;
  if(scene.id!=='cloud-field'||!extra?.length)throw new Error('Missing transport return');
  let next=scene.duration;
  for(const s of extra){
    if(s.at!==next||s.duration<=0||s.parent||!s.caption||!s.still)throw new Error('Invalid return cue');
    next+=s.duration;
  }
  return {...scene,duration:next,actors:scene.actors.map(actor=>{
    const last=actor.states.at(-1)!;
    const tail:State={...last,at:scene.duration,duration:next-scene.duration,start:last.end};
    return {...actor,states:[...actor.states,...(actor.actor_key==='LIFT'?extra:[tail])]};
  })};
}


/** Integrate each ramp in presentation time, keeping phase continuous across cue boundaries. */
export function rotorTime(states:State[],cursor:number):number{
  let phase=0;
  for(const state of states){
    if(cursor<=state.at)break;
    const elapsed=Math.min(state.duration,cursor-state.at);
    if(state.clip==='spinup')phase+=elapsed*elapsed/(2*state.duration);
    else if(state.clip==='shutdown')phase+=elapsed-elapsed*elapsed/(2*state.duration);
    else if(state.clip!=='parked'&&state.clip!=='idle')phase+=elapsed;
  }
  return phase;
}
