/** Local lighting and motion samples. Never modifies the exercise clock or evidence. */
import type { Point, Pose, Scene, State } from './playback';

export const daylights=['Daylight','Dusk','Night'] as const;
export const conditions=['Clear','Overcast','Light rain','Mist'] as const;
export type Daylight=typeof daylights[number];
export type Weather=typeof conditions[number];
export interface Appearance {daylight:Daylight;weather:Weather;reduced:boolean}
export const normal:Appearance={daylight:'Daylight', weather:'Clear',reduced:false};
export function environment({daylight,weather,reduced}:Appearance,time:number){
  const day=daylight==='Daylight', dusk=daylight==='Dusk', clear=weather==='Clear';
  const mist=weather==='Mist',wet=weather==='Light rain';
  const sky=day?(clear?'#b7d8ed':mist?'#c6d4d6':'#a6bac7'):dusk?(clear?'#e5a17f':'#a4888b'):(clear?'#19354d':'#364456');
  // Diffuse skylight fills the shadows under cloud cover. The lower hemisphere
  // reflects the colour of the ground rather than a constant green at night.
  const sunPosition:Point=[-48,dusk?39:90,60];
  return {sky,skyLight:day?(clear?'#e2f2ff':'#f0f6ff'):dusk?'#e7dcf4':'#b0d7ff',
    groundLight:day?(wet?'#889599':'#c4b89e'):dusk?'#ca947b':'#70819a',
    sunPosition,sun:day?'#fff1d6':dusk?'#ffbb83':'#91bfff',
    ambient:(day?1.7:dusk?1.44:1.24)*(clear?1:1.18),intensity:(day?2.48:dusk?1.75:1.1)*(clear?1:mist?.44:.56),
    fogNear:mist?50:wet?90:clear?132:108,fogFar:mist?222:wet?277:clear?350:316,shadow:clear?(day?.44:dusk?.4:.31):mist?.21:.27,
    roughness:wet?.47:clear?.79:.89,wet,wind:wet?1.5:clear?.65:1,water:day?(clear?'#25788d':'#426b78'):dusk?'#6a6474':'#244964',
    phase:reduced?0:time};
}

// Project onto the display floor in world space. Applying the actor's local
// transform to this offset makes the shadow turn with the vehicle and causes
// a scaled aircraft's shadow to rise above or sink below the ground.
export function groundShadow(pose:Pose,sun:Point):Point {
  const distance=Math.max(0,pose[2])/sun[1];
  return [pose[0]-sun[0]*distance,.075,-pose[1]-sun[2]*distance];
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
