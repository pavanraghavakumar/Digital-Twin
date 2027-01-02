import { MathUtils, Vector3 } from 'three';
import { duration, flightTime, position, volley, type Exchange } from './scenario';

// Derive every moving part from the replay cursor. No integration, so
// pausing, changing speed or rewinding always restores the same pose.
export function tankMotion(index:number,time:number,turn:Exchange|undefined,reduced:boolean){
  const red=index>=3,sign=red?-1:1;
  const {x,z}=position(index,time,turn);
  const origin=position(index,0,turn).x;
  const far=position(index,Math.min(time,4),turn).x;
  const distance=(x-origin)*sign;
  const velocity=(position(index,time+.04,turn).x-position(index,time-.04,turn).x)*sign/.08;
  const pace=reduced?0:Math.min(1,Math.abs(velocity)*.19)*MathUtils.smoothstep(time,0,.16)*
    (1-MathUtils.smoothstep(time,duration-.2,duration));
  let aim=0,recoil=0;
  if(turn && (red?turn.response:turn.action)==='press' && index%3===turn.before.turn%3){
    const shot=volley(turn,red),age=time-shot.start;
    aim=shot.angle*MathUtils.smoothstep(age,-1,-.16)*(1-MathUtils.smoothstep(age,.52,1.56));
    if(!reduced&&age>0&&age<.42)recoil=.32*Math.sin(Math.PI*Math.sqrt(age/.42));
  }
  const pitch=pace*(.009*Math.sin(distance*2.9+index)+.006*Math.sin(distance*4.76))+.045*recoil;
  return {x,z,sign,pace,velocity,distance,aim,recoil,pitch,
    west:Math.min(x,origin,far),east:Math.max(x,origin,far)};
}

// Keep the camera on one side of the line between the teams. Match cuts
// take place in flight, so the eye follows the shell into the next shot.
export function valleyCamera(turn:Exchange|undefined,time:number,aspect:number,ground:(x:number,z:number)=>number){
  const lane=(turn?.before.turn??0)%3;
  const scale=Math.max(1,Math.min(2.2,1.42/aspect));
  const viewSide=lane===2?-1:1;
  const blue=turn?.action==='press',red=turn?.response==='press';
  const first=turn?volley(turn,false):undefined,second=turn?volley(turn,true):undefined;
  const cut1=first?first.start+flightTime*.65:Infinity;
  const cut2=second?second.start+flightTime*.65:Infinity;
  const other=!!red&&time<cut2&&(!blue||time>=cut1)||!!blue&&!red&&time>=cut1;
  const incoming=blue&&time>=cut1&&(!red||time<cut2)?first:red&&time>=cut2?second:undefined;
  const start=incoming?(other?cut1:cut2):0;
  const end=red&&other?cut2:blue&&!other&&time<cut1?cut1:duration;
  const progress=MathUtils.clamp((time-start)/(end-start),0,1);
  const sign=other?-1:1;
  const {x,z}=position(lane+(other?3:0),time,turn);
  const target=new Vector3(x+sign*1.48,ground(x,z)+1.58,z);
  const age=incoming?time-incoming.start-flightTime:-1;
  if(incoming){
    const hit=new Vector3(incoming.to.x,ground(incoming.to.x,incoming.to.z)+2.4,incoming.to.z);
    target.lerp(hit,.52*(1-MathUtils.smoothstep(age,.16,.94)));
  }
  const lift=incoming?3.65+progress*2.3:3.42-1.18*progress;
  const eye=new Vector3(sign*(incoming?4.8-progress*8:-11+progress*5),lift,
    viewSide*(incoming?12.6+progress*2:9.8+progress*1.8)).multiplyScalar(scale).add(target);
  if(age>0&&age<.54)eye.y+=.16*Math.sin(age*46)*Math.exp(-age*7);
  return {eye,target};
}

// A high pass along the clearing. The horizontal axis stays consistent
// across turns and the next pass starts where the previous one finishes.
export function forestCamera(turn:Exchange|undefined,time:number,aspect:number){
  const phase=turn?(turn.before.turn+time/duration)*Math.PI:0;
  const target=new Vector3(0,1,0);
  const eye=new Vector3(-29*Math.cos(phase),57-3*Math.sin(phase),86)
    .multiplyScalar(Math.min(1.63,Math.max(1,1.26/aspect)));
  return {eye,target};
}
