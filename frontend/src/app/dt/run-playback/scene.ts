import { battles, type Battle, type Simulation, type Unit } from '../encounters/battles';
import type { Activity } from '../runs/service';
import type { Projection } from './projection';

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
