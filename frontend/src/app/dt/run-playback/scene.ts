import { battles, type Battle, type Simulation, type Unit } from '../encounters/battles';
import type { Activity } from '../runs/service';
import type { Projection } from './projection';
import type { Tag } from '../encounters/viewer';

// A projected point can be in frame while its text falls outside the canvas.
// Keep each label anchored to its own model. Crowded units stay in the legend.
export function replayTags(tags:readonly Tag[],rows:readonly Projection[],focus:number,width:number,height:number){
  const placed:{id:number;x:number;y:number;width:number;row:Projection;below:boolean}[]=[];
  if(width<80 || height<40)return placed;
  const obstacles=tags.flatMap(({bounds:b})=>b?[{
    l:b.left*width/100,r:b.right*width/100,t:b.top*height/100,b:b.bottom*height/100,
  }]:[]);
  for(const tag of [...tags].sort((a,b)=>Number(b.id===focus)-Number(a.id===focus))){
    const row=rows[tag.id];
    if(!row)continue;
    const x=tag.x*width/100;
    const span=Math.min(166,68+row.activity.activity_code.length*8,2*(Math.min(x,width-x)-4));
    if(!Number.isFinite(x) || span<76)continue;
    // y is the bottom edge of the 22px badge. Reserve its pointer, too.
    const options=tag.bounds?[tag.bounds.top*height/100-7,tag.bounds.bottom*height/100+29]:[tag.y*height/100];
    for(const [side,y] of options.entries()){
      if(!Number.isFinite(y) || y<30 || y>height-3)continue;
      if(placed.some(p=>Math.abs(p.x-x)<(span+p.width)/2+4 && Math.abs(p.y-y)<31))continue;
      if(obstacles.some(o=>o.l<x+span/2+2 && o.r>x-span/2-2 && o.t<y+6 && o.b>y-28))continue;
      placed.push({id:tag.id,x,y,width:span,row,below:side===1});
      break;
    }
  }
  return placed;
}

// Visual lanes only. Never create engagements, scores, hits or opponents from
// activity data. Keep the same stage geometry while comparing two plan versions.
export const groupSize=6;
export function defaultScene(id:string|null) {
  const preset=id==='cloud-field'?'runway':id==='blue-quay'?'harbour':id;
  return battles.find(b=>b.id===preset)??battles[0]!;
}

// A change to the order of execution must not swap two models on screen.
export function laneOrder(activities:Activity[]){
  return activities.map((_,i)=>i).sort((a,b)=>activities[a]!.activity_code.localeCompare(activities[b]!.activity_code));
}

export function activityScene(battle:Battle,activities:Activity[]):Simulation {
  const units:Unit[]=activities.map((a,i)=>({
    id:i,slot:i,kind:battle.blue[i%battle.blue.length]!,side:'Blue',
    name:a.activity_code,hull:100,lost:Infinity,lane:(i-(activities.length-1)/2)*16,
  }));
  return {battle,run:1,units,events:[],phases:[]};
}

export function sceneMotion(battle:Battle,rows:Projection[]){
  return rows.map(row=>({time:row.progress*battle.seconds,
    moving:row.state==='In progress' && (row.activity.status!=='incomplete' || row.progress<.99)}));
}

// Keep the last finished model in view during gaps and after completion.
// Derive it from the cursor so scrubbing backward gives the same camera.
export function followActivity(rows:Projection[]){
  let last=0,latest=-Infinity;
  for(const [index,row] of rows.entries()){
    if(row.state==='In progress')return index;
    if(row.finished && row.activity.end_xt){
      const end=Date.parse(row.activity.end_xt);
      if(end>latest){last=index;latest=end;}
    }
  }
  return last;
}
