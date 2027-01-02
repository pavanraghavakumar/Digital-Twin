import { battles, pose, type Battle, type Simulation, type Unit } from '../encounters/battles';
import type { Activity } from '../runs/service';
import type { Projection } from './projection';
import type { Tag } from '../encounters/viewer';
import type { Site } from '../exercise-scene/locations';
import { activityKind, type ActivityKind } from './activity-kind';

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
    // The projected box can still touch the frame when the model has left it.
    // Keep the route and task in the blueprint without a floating canvas label.
    if(tag.bounds){
      const center=(tag.bounds.top+tag.bounds.bottom)/2;
      if(center<0 || center>100)continue;
    }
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

export interface WorkPad {x:number;z:number;kind:Exclude<ActivityKind,'travel'>;staff:number}
type ProjectedScene=Simulation & {pads?:readonly (WorkPad|null)[]};

export function activityScene(battle:Battle,activities:Activity[]){
  const units:Unit[]=activities.map((a,i)=>({
    id:i,slot:i,kind:battle.blue[i%battle.blue.length]!,side:'Blue',
    name:a.activity_code,hull:100,lost:Infinity,lane:(i-(activities.length-1)/2)*16,
  }));
  const kinds=activities.map(a=>activityKind(a.activity_code,a.activity_name));
  const count=kinds.filter(kind=>kind!=='travel').length;
  // Keep the workstations beside any transport corridors. The blueprint
  // consumes the very same fixed anchors as the 3D camera and actors.
  let n=0;
  const pads=kinds.map((kind,i):WorkPad|null=>kind==='travel'?null:{
    kind,staff:activities[i]!.staff,x:(n++-(count-1)/2)*17,z:count===kinds.length?0:32,
  });
  return {battle,run:1,units,events:[],phases:[],pads} satisfies ProjectedScene;
}

export function sceneMotion(battle:Battle,rows:Projection[]){
  return rows.map(row=>({time:row.progress*battle.seconds,
    moving:row.state==='In progress' && (row.activity.status!=='incomplete' || row.progress<.99)}));
}

// Top-down view of the same local model paths used by the renderer. There is
// deliberately no geographic scale or recorded position implied by this chart.
export function mapPoint(sim:ProjectedScene,unit:Unit,time:number){
  const point=sim.pads?.[unit.id]??pose(sim,unit,time);
  return {x:160+point.x*2.2,y:78+point.z*1.4};
}

export function mapPaths(sim:ProjectedScene){
  return sim.units.map(unit=>sim.pads?.[unit.id]?'':Array.from({length:33},(_,i)=>{
    const p=mapPoint(sim,unit,sim.battle.seconds*i/32);
    return p.x.toFixed(2)+','+p.y.toFixed(2);
  }).join(' '));
}

const shifts=[0,-24,24,-48,48,-72,72];
const badgeOffsets=shifts.flatMap(dx=>shifts.map(dy=>({dx,dy,distance:Math.hypot(dx,dy)})))
  .sort((a,b)=>a.distance-b.distance);

interface MapPoint {id:number;x:number;y:number;done:boolean;progress:number;selected:boolean}
export interface MapMarker extends MapPoint {cx:number;cy:number;compact?:boolean;label?:string}
function placeMarkers(points:MapPoint[]){
  const markers:MapMarker[]=[];
  for(const point of points.sort((a,b)=>Number(b.selected)-Number(a.selected))){
    // Offset only the number badge, never the model or the saved location.
    for(const {dx,dy} of badgeOffsets){
      const cx=point.x+dx,cy=point.y+dy;
      if(cx<11 || cy<11 || cx>309 || cy>145 || markers.some(m=>Math.hypot(m.cx-cx,m.cy-cy)<21))continue;
      markers.push({...point,cx,cy});
      break;
    }
  }
  return markers;
}

export function mapMarkers(sim:ProjectedScene,rows:Projection[],focus:number){
  const times=sceneMotion(sim.battle,rows);
  return placeMarkers(sim.units.map(unit=>({
    ...mapPoint(sim,unit,times[unit.id]!.time),id:unit.id,done:rows[unit.id]!.finished,
    progress:rows[unit.id]!.progress,selected:unit.id===focus,
  })));
}

/** Fit the authorised baseline positions in local metres with north up. */
export function siteMarkers(sites:Site[],selected:string|null){
  if(!sites.length)return [];
  const xs=sites.map(p=>p.x),ys=sites.map(p=>p.y);
  const west=Math.min(...xs),east=Math.max(...xs),north=Math.max(...ys),south=Math.min(...ys);
  const scale=Math.min(284/Math.max(1,east-west),120/Math.max(1,north-south));
  const points=sites.map(site=>({
    id:site.index-1,x:160+(site.x-(east+west)/2)*scale,y:78+((north+south)/2-site.y)*scale,
    done:site.tone==='ready',progress:site.progress??0,selected:selected===site.key,label:site.label,
    compact:site.index>6 && !site.activity && selected!==site.key,
  }));
  // Match the terrain overview. Keep every roster coordinate, but only number
  // stations, projected work and the selected resource. Never offset the dots.
  return [
    ...placeMarkers(points.filter(p=>!p.compact)),
    ...points.filter(p=>p.compact).map(p=>({...p,cx:p.x,cy:p.y})),
  ];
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
