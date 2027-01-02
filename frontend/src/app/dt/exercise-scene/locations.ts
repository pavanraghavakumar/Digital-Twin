import type { BaselineDetail, CapturedRecord, GetRunPlaybackResponse, PictureRecord } from '../../core/openapi';
import type { Projection } from '../run-playback/projection';
import { activityKind, type ActivityKind } from '../run-playback/activity-kind';
import type { Run } from '../runs/service';

// Artwork is local and illustrative. Locations always come from a scoped area
// response or the sealed baseline of the selected projection. These environments
// are shared by old packages, readiness exercises and creator drafts, so the
// terrain label must never assign a new exercise title to saved evidence.
export const landscapes = {
  TRAIL: { title:'Mountain vehicle park', asset:'truck', feature:'Motor pool and mountain service road' },
  BRIDGE: { title:'Bridge grounds', asset:'shuttle', feature:'Engineer checkpoint and bridge approaches' },
  LIFT: { title:'Aviation valley', asset:'helicopter', feature:'Army aviation pads and hangars' },
  RUNWAY: { title:'Airfield', asset:'aircraft', feature:'Airbase runway and maintenance apron' },
  REEF: { title:'Coastal basin', asset:'launch', feature:'Naval training stations and launch berths' },
  DOCK: { title:'Dockyard', asset:'ferry', feature:'Naval supply berths and cargo cranes' },
  DEPOT: { title:'Supply depot', asset:'van', feature:'Defence stores and inspection bays' },
  FLOOD: { title:'Riverside grounds', asset:'rescue', feature:'Engineer pump stations and river channel' },
  FIRE: { title:'Fire service grounds', asset:'tanker', feature:'Airfield fire crews and equipment bays' },
  ISLAND: { title:'Island stations', asset:'skiff', feature:'Joint air station and naval landing' },
} as const;
export type Landscape = keyof typeof landscapes;
export type Asset = typeof landscapes[Landscape]['asset'];
export type MarkerTone = 'ready'|'pending'|'warning'|'working'|'unknown';
export interface Site {
  key:string; label:string; x:number; y:number; height:number; yaw:number|null;
  index:number; status:string; tone:MarkerTone; activity?:string; progress?:number; percent?:number;
  work?:{kind:ActivityKind;staff:number;active:boolean;finished:boolean;caption?:string};
  resource?:'team'|'transport'|'waypoint';
}

export function areaLandscape(exercise:string|undefined,area:string|undefined):Landscape|null {
  const generated=!!exercise && /^EX-AI-[A-Z0-9]{8}$/.test(exercise) &&
    !!area && ['TRAIL','LIFT','REEF','DEPOT','FLOOD','ISLAND'].includes(area);
  return area && Object.hasOwn(landscapes,area) && (generated || exercise==='EX-'+area+'-01') ? area as Landscape : null;
}

export function runLandscape(run:GetRunPlaybackResponse|undefined):Landscape|null {
  if(!run?.artwork_available || run.status!=='succeeded' || run.run_generation!==run.generation)return null;
  const bindings=run.activities.flatMap(a=>a.binding?[a.binding]:[]);
  const area=bindings[0]?.split('-')[0];
  if(!area || !Object.hasOwn(landscapes,area) || new Set(bindings).size!==bindings.length ||
      !bindings.every(b=>b.startsWith(area+'-') && /^L[1-4]$/.test(b.slice(area.length+1))))return null;
  return area as Landscape;
}

export function sameBaseline(run:Run,snapshot:BaselineDetail) {
  return snapshot.id===run.baseline_id && snapshot.package_id===run.package_id &&
    snapshot.generation===run.run_generation && snapshot.baseline_xt===run.baseline_xt &&
    snapshot.records.every(row=>row.baseline_id===run.baseline_id);
}

type RecordWithPosition = Pick<PictureRecord|CapturedRecord,'position'|'name'|'exercise_ref'|'area_code'|'record_type'>;
function site(area:Landscape,record:RecordWithPosition):Site|null {
  const p=record.position,key=record.exercise_ref;
  if(!p || record.area_code!==area || !key.startsWith(area+'-') ||
     !/^\d{2}$/.test(key.slice(area.length+1)) || ![p.x_m,p.y_m,p.z_m].every(Number.isFinite))return null;
  const index=Number(key.slice(-2));
  // The compiler allocates bounded, non-overlapping companion slots for the
  // generated roster. Only the three station bindings may acquire task timing.
  const resource=index>=7 && index<=21?'team':index>=22 && index<=60?'transport':
    index>=62 && index<=66?'waypoint':undefined;
  if(index<1 || (index>6 && (!resource || record.record_type!==resource)))return null;
  const bearing=p.orientation?.['yaw'];
  return {key,label:record.name,index,...(resource?{resource}:{}),x:p.x_m,y:p.y_m,height:p.z_m,
    yaw:typeof bearing==='number' && Number.isFinite(bearing)?bearing:null,status:'Baseline',tone:'unknown'};
}

export function recordedSites(area:Landscape,records:PictureRecord[]) {
  return records.flatMap((r):Site[]=>{
    const p=site(area,r);
    if(!p)return [];
    const warning=r.has_conflict?'Conflict':r.freshness==='stale'?'Stale':null;
    const status=warning??({known_available:'Available',known_limited:'Limited',
      known_unavailable:'Unavailable',unknown:'Unknown'} as const)[r.availability];
    return [{...p,status,tone:status==='Available'?'ready':status==='Unknown'?'unknown':'warning'}];
  });
}

export function projectedSites(area:Landscape,records:CapturedRecord[],rows:Projection[]) {
  const tasks=new Map(rows.map(r=>[r.activity.binding,r]));
  return records.flatMap((record):Site[]=>{
    const p=site(area,record);
    if(!p)return [];
    const task=p.resource?undefined:tasks.get(area+'-L'+p.index);
    if(!task)return [p];
    const a=task.activity;
    // Earlier creator packages also sealed "place · task" in each of their
    // three station records. A later live label must never drive this replay.
    const frozen=/^ACTION-[1-3]$/.test(a.activity_code)?p.label.split(' · ').slice(1).join(' · '):undefined;
    // Some older generated site names end partway through a duration. Use
    // the sealed full activity if it matches, retaining the original label.
    let caption:string|undefined;
    if(frozen&&/\d-$/.test(frozen)){
      const full=a.activity_name?.trim();
      caption=full&&full.length>frozen.length&&full.startsWith(frozen)
        ?p.label.slice(0,-frozen.length)+full
        :p.label.replace(/\s+(?:with (?:an? )?)?\d+-$/i,'…');
    }
    return [{...p,activity:task.activity.activity_code,status:task.state,progress:task.progress,percent:task.percent,
      work:{kind:activityKind(a.activity_code,a.activity_name??frozen),staff:a.staff,
        active:task.state==='In progress',finished:task.finished,caption},
      tone:task.finished?'ready':task.state==='In progress'?'working':task.state==='Waiting'?'pending':'warning'}];
  });
}

export function distinctSites(points:Site[],selected:string|null) {
  const sites=new Map<string,Site>();
  for(const p of points){
    const id=[p.x,p.y,p.height].join(',');
    if(!sites.has(id)||p.key===selected)sites.set(id,p);
  }
  return [...sites.values()].sort((a,b)=>a.index-b.index);
}

export interface Pin {key:string; index:number; x:number; y:number; height:number}
export interface Tag extends Pin {dx:number;dy:number}
/** Reserve screen space for the selected pin first. Keep the actual site fixed
 * and offset only its label. A crowded pin is still available in the list. */
export function arrangePins(items:Pin[],width:number,height:number,selected:string|null) {
  const result:Tag[]=[];
  const visible=items.filter(p=>p.x>=0&&p.x<=width&&p.y>=0&&p.y<=height);
  visible.sort((a,b)=>Number(b.key===selected)-Number(a.key===selected)||a.index-b.index);
  for(const p of visible){
    const preferred=Math.min(80,Math.max(24,p.height+17));
    const offsets=[-preferred,24,-preferred-33,57];
    const x=Math.min(width-17,Math.max(17,p.x));
    const clear=(x:number,y:number)=>result.every(q=>Math.abs(q.x+q.dx-x)>=35||Math.abs(q.y+q.dy-y)>=34);
    const slots=offsets.map(dy=>p.y+dy).filter(y=>y>=17&&y<=height-17&&clear(x,y));
    const y=slots.find(y=>!visible.some(q=>q!==p&&Math.abs(q.x-x)<22&&Math.abs(q.y-y)<20))??slots[0];
    if(y!==undefined)result.push({...p,dx:x-p.x,dy:y-p.y});
  }
  return result;
}
