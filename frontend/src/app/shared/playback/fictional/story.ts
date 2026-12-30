import type { LanternRuns, LanternStoryboard } from '../../../core/openapi';
import { arrived, positionAt, reviewedInventory, sameOpening, validEvidence, type Coverage, type Story, type Team } from '../story-scorecard/score';

export type Vec=[number,number,number];
export type Pose=[number,number,number,number];
export interface Piece {at:Vec;size:Vec;color:string;shape:'box'|'ball'|'cone'|'wheel';joint:string;level:string}
export interface Model {model_key:string;anchors:Record<string,Vec>;parts:Piece[]}
export interface Cast {actor_key:string;model_key:string;label:string;parent:string|null;
  states:{at:number;start:Pose;clip:string;still:string}[]}
export interface Cue {at:number;caption:string;action:string;camera:string;target:string|null}
export interface Script {
  actors:Cast[];families:Model[];places:Record<string,[number,number]>;camera:Record<string,Vec>;
  opening:{forecast_at:number;forecast:string;cues:Cue[]};
  branch:{key:Story;verdict:string;cues:Cue[];tracks:Record<string,Pose[]>};
}
export interface Board {saved:LanternStoryboard;script:Script;cuts:number[];models:Map<string,Model>}
export interface Instance {actor:Cast;model:Model;pose:Pose;clip:string;damaged:boolean;wheels:boolean;
  smoke:number;impact:number;flash:number;distance:number}
export interface Frame {time:number;safetyDrill:boolean;actors:Instance[];caption:string;forecast:string|null;verdict:string|null;
  count:number|null;camera:Vec;places:Script['places'];reduced:boolean;cue:Cue}

export async function verifyBoard(saved:LanternStoryboard,runs:LanternRuns,story:Story,id:string):Promise<Board>{
  const pins=reviewedInventory(saved?.package_version);
  if(!pins||!sameOpening(saved,runs)||!validEvidence(saved,story)||saved.run_id!==id||
     saved.handoff_s!==18||saved.reveal_s!==22||saved.deadline_s!==40||saved.duration_s!==45||
     saved.script_sha256!==pins[story])throw Error('Invalid Lantern evidence');
  const raw=new TextEncoder().encode(saved.script_json);
  const checksum=await crypto.subtle.digest('SHA-256',raw);
  const hex=Array.from(new Uint8Array(checksum),n=>n.toString(16).padStart(2,'0')).join('');
  if(hex!==pins[story])throw Error('Unverified scene');
  return assemble(saved,JSON.parse(saved.script_json) as Script);
}

export function assemble(saved:LanternStoryboard,script:Script):Board {
  const times=[...script.opening.cues,...script.branch.cues].map(c=>c.at);
  const milestones=saved.milestones.flatMap(m=>m.completed_min===null?[]:[m.completed_min]);
  const cuts=[...new Set([...times,...milestones])].sort((a,b)=>a-b);
  return {saved,script,cuts,models:new Map(script.families.map(f=>[f.model_key,f]))};
}

/** Credit only intervals actually traversed or deliberately stepped, with no gap bridging on seek. */
export class Viewed {
  private readonly spans:Record<Story,[number,number][]>= {A:[],B:[]};
  credit(story:Story,from:number,to:number){
    if(!Number.isFinite(from)||!Number.isFinite(to)||from<0||to>45||to<=from)return;
    const merged:[number,number][]=[];
    const span:[number,number]=[from,to];
    for(const here of [...this.spans[story],span].sort((a,b)=>a[0]-b[0])){
      const prior=merged.at(-1);
      if(prior&&here[0]<=prior[1])prior[1]=Math.max(prior[1],here[1]);
      else merged.push(here);
    }
    this.spans[story]=merged;
  }
  seconds(story:Story){return this.spans[story].reduce((s,[a,b])=>s+b-a,0);}
  complete(story:Story){
    const items=this.spans[story];return items.length===1&&items[0]![0]===0&&items[0]![1]===45;
  }
  snapshot(){return {A:this.complete('A'),B:this.complete('B')};}
  clear(){this.spans.A=[];this.spans.B=[];}
}

/** Announce changes of state, never each frame or second of playback. */
export function nextStep(story:Story|null,viewed:Coverage,time:number,playing:boolean,comparing:boolean,results:boolean){
  if(results)return 'Compare the two maps at minute 40 below. Choose Replay A or Replay B to watch again, or Back to return.';
  if(comparing)return 'Checking both saved schedules before showing the comparison…';
  if(!story)return 'Choose Story A or Story B to begin. Each story starts paused.';
  if(viewed.A&&viewed.B)return 'Both stories viewed. Choose Compare endings to see which teams arrived by minute 40.';
  if(viewed[story])return 'Story '+story+' viewed. Choose Story '+(story==='A'?'B':'A')+', then use Play or Next event until it also says Viewed.';
  if(time>=45)return 'Some time was skipped. Choose Replay to watch from the start, or move back and use Play or Next event to cover the gap.';
  if(playing)return 'Playing Story '+story+'. Continue through the final hold at 45 seconds. Pause to inspect an event.';
  return 'Paused. Choose Play to '+(time>0?'resume':'start')+' or Next event to step forward. The slider skips time without viewing credit.';
}

const mix=(a:number,b:number,f:number)=>a+(b-a)*f;
function sample(points:Pose[],time:number){
  let before=points[0]!,distance=0;
  for(const after of points.slice(1)){
    const f=Math.max(0,Math.min(1,(time-before[0])/(after[0]-before[0])));
    const len=Math.hypot(after[1]-before[1],after[2]-before[2]);
    distance+=len*f;
    if(time<after[0])return {pose:[mix(before[1],after[1],f),mix(before[2],after[2],f),0,mix(before[3],after[3],f)] as Pose,
      moving:len>0,distance};
    before=after;
  }
  return {pose:[before[1],before[2],0,before[3]] as Pose,moving:false,distance};
}

export function frameAt(board:Board,cursor:number,reduced=false,fixed=false):Frame {
  const {saved,script}=board,branch=script.branch;
  // The two packages share timing keys. Only the original depicts impacts.
  const safetyDrill=saved.package_version==='1.1.0';
  const time=Math.max(0,Math.min(45,cursor));
  const t=reduced?board.cuts.reduce((last,c)=>c<=time?c:last,0):time;
  const cues=[...script.opening.cues,...branch.cues];
  const cue=t===18?{at:18,caption:'The stories share this view. Follow the two Dusk vehicles.',action:'hold',camera:'wide',target:null}:
    [...cues].reverse().find(c=>c.at<=t)!;
  const poses=new Map<string,Pose>();
  const actors=script.actors.map(actor=>{
    const model=board.models.get(actor.model_key)!;
    const key=actor.actor_key;
    const points:Pose[]=actor.states.map(({at,start})=>[at,start[0],start[1],start[3]]);
    if(t>18&&branch.tracks[key])points.push(...branch.tracks[key]!.slice(1));
    const animation=sample(points,t);
    let pose=animation.pose,distance=animation.distance;
    let clip=animation.moving?'drive':'stopped';
    const vehicle=actor.model_key==='Sunbird'||actor.model_key==='Dusk';
    const team=actor.model_key as Team;
    const member=team==='Luma'||team==='Vale';
    if(actor.parent){
      const parent=poses.get(actor.parent)!;
      const seat=board.models.get('Dusk')!.anchors['crew']!;
      const radians=parent[3]*Math.PI/180;
      pose=[parent[0]+seat[0]*Math.cos(radians)+seat[1]*Math.sin(radians),
        parent[1]+seat[1]*Math.cos(radians)-seat[0]*Math.sin(radians),seat[2],parent[3]];
      clip='ride';
    } else if(member){
      clip=animation.moving?'walk':'stand';
      if(t>=23&&t<30)clip=t<24||team==='Vale'&&saved.story==='B'?'shelter':'respond';
      if(t>=30){
        const m=saved.milestones.find(item=>item.team===team)!;
        const pos=positionAt(m,t);
        const offset=actor.states[0]!.start[1]-(team==='Luma'?21:13);
        pose=[pos.x,pos.y+offset,0,90];
        distance+=Math.hypot(pos.x-21,pos.y-(team==='Luma'?21:13));
        clip=pos.label==='In transit'&&t<40?'walk':'stand';
      }
    } else if(!vehicle)clip='idle';
    const hit=branch.cues.find(c=>c.action==='impact'&&c.target===key);
    const age=hit?t-hit.at:-1;
    const damaged=age>=0;
    const flashAt=key==='dusk-1'?22:!safetyDrill&&member&&clip==='respond'?24:-1;
    const flash=!reduced&&flashAt>=0&&t>=flashAt&&t<flashAt+.44?Math.sin(Math.PI*(t-flashAt)/.44):0;
    if(damaged)clip=safetyDrill?'maintenance':'damaged';
    poses.set(key,pose);
    return {actor,model,pose,clip,damaged,wheels:vehicle&&animation.moving&&!damaged&&!reduced,
      impact:!safetyDrill&&!reduced&&age>=0&&age<.55?Math.sin(age/.55*Math.PI):0,
      smoke:!safetyDrill&&!reduced&&age>=0&&age<1.85?age/1.85:0,flash,distance};
  });
  let caption=cue.caption;
  if(t>=30&&t<40){
    caption=saved.milestones.map(m=>m.team+' · '+positionAt(m,t).label).join(' / ');
  }
  const wide=script.camera['wide']!;
  const camera=fixed||reduced?wide:script.camera[cue.camera]??wide;
  return {time,safetyDrill,actors,caption,forecast:time>=12?script.opening.forecast:null,
    verdict:time>=22?branch.verdict:null,
    count:time<40?null:saved.milestones.filter(m=>arrived(m,40)).length,
    camera,places:script.places,reduced,cue};
}
