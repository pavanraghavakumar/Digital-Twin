import { describe, expect, it } from 'vitest';
import type { BaselineDetail, CapturedRecord, GetRunPlaybackResponse, PictureRecord } from '../../core/openapi';
import type { Activity } from '../runs/service';
import { project } from '../run-playback/projection';
import { discard, Kit, Materials } from './kit';
import { rosterModel } from './models';
import { areaLandscape, arrangePins, distinctSites, landscapes, projectedSites, recordedSites, runLandscape, sameBaseline, type Landscape } from './locations';

const areas=Object.keys(landscapes) as Landscape[];
const rows=(area:Landscape)=>Array.from({length:6},(_,i)=>({
  exercise_ref:area+'-0'+(i+1),area_code:area,baseline_id:'frozen',name:'Site '+(i+1),
  position:{x_m:100+i*120,y_m:150+i*82,z_m:i===4?34:0,orientation:{yaw:0}},
  availability:'known_available',freshness:'current',has_conflict:false,
}));
const base=Date.parse('2026-12-25T08:00:00Z'),stamp=(min:number)=>new Date(base+min*60000).toISOString();
const run=(area:Landscape)=>({
  status:'succeeded',artwork_available:true,baseline_id:'frozen',package_id:'package',
  generation:'scope',run_generation:'scope',baseline_xt:stamp(0),
  activities:Array.from({length:4},(_,i)=>({
    binding:area+'-L'+(i+1),activity_code:'TASK'+(i+1),status:'completed',
    start_xt:stamp(i*10),end_xt:stamp((i+1)*10),
  })),
}) as unknown as GetRunPlaybackResponse;

describe('Exercise map and projected replay',()=>{
  it('completes a clipped caption only from the matching saved activity',()=>{
    const records=rows('TRAIL');
    const fragment='Assign teams to inspect five training vehicles with a 12-';
    const original=records[0]!.name='Falcon Yard · '+fragment;
    const draw=(activity_name:string|null)=>{
      const task={...run('TRAIL').activities[0]!,activity_code:'ACTION-1',activity_name,staff:3};
      return projectedSites('TRAIL',records as unknown as CapturedRecord[],
        [project(task,base+60000,base+3600000,base)])[0]!;
    };
    expect(draw(fragment+'minute delay').work?.caption).toBe(original+'minute delay');
    for(const name of [null,fragment,'Brief crews']){
      const site=draw(name);
      expect(site.label).toBe(original);
      expect(site.work?.caption).toBe('Falcon Yard · Assign teams to inspect five training vehicles…');
    }
  });
  it('prefers sealed activity names and uses frozen station labels for older generated runs',()=>{
    const records=rows('REEF');
    records[0]!.name='Marble Pier · Prepare safety kits';
    records[1]!.name='Eagle Pier · Drive a truck';
    const tasks=run('REEF').activities.slice(0,3).map((a,i)=>({
      ...a,activity_code:'ACTION-'+(i+1),activity_name:i===1?'Inspect safety kits':null,staff:2,
    }));
    const sites=projectedSites('REEF',records as unknown as CapturedRecord[],
      tasks.map(a=>project(a,base+900000,base+3600000,base)));
    expect(sites.map(p=>p.work?.kind)).toEqual(['prepare','inspect','progress',undefined,undefined,undefined]);
    expect(sites[1]!.work).toMatchObject({active:true,finished:false,staff:2});
    expect(sites[0]!.work?.finished).toBe(true);
  });
  it.each(['TRAIL','LIFT','REEF','DEPOT','FLOOD','ISLAND'] as const)('renders a bounded generated roster in %s without assigning extra tasks',area=>{
    expect(areaLandscape('EX-AI-ABCD1234',area)).toBe(area);
    expect(areaLandscape('EX-AI-invalid!',area)).toBeNull();
    const result=run(area);
    result.activities=result.activities.slice(0,3);
    expect(runLandscape(result)).toBe(area);
    const row=(id:number,record_type:string)=>({
      ...rows(area)[0]!,record_type,exercise_ref:area+'-'+String(id).padStart(2,'0'),
      position:{x_m:40+Math.floor(id/7)*25,y_m:100+id%7*25,z_m:0,orientation:{yaw:0}},
    });
    const sites=[...rows(area),...Array.from({length:15},(_,i)=>row(i+7,'team')),
      ...Array.from({length:39},(_,i)=>row(i+22,'transport')),...Array.from({length:5},(_,i)=>row(i+62,'waypoint')),
      row(61,'waypoint'),row(7,'transport'),row(67,'team'),row(22,'waypoint')];
    const points=recordedSites(area,sites as unknown as PictureRecord[]);
    expect(points).toHaveLength(65);
    expect(distinctSites(points,null)).toHaveLength(65);
    const replay=projectedSites(area,sites as unknown as CapturedRecord[],
      result.activities.map(a=>project(a,base+900000,base+3600000,base)));
    expect(replay.filter(p=>p.activity).map(p=>p.index)).toEqual([1,2,3]);
    expect(replay.filter(p=>p.resource).every(p=>p.status==='Baseline')).toBe(true);
    const materials=new Materials(),kit=new Kit(materials);
    for(const point of points.filter(p=>p.resource))
      expect(rosterModel(kit,area,point,1)).toBeGreaterThan(0);
    const group=kit.finish();
    try{
      expect(group.children.length).toBeGreaterThan(0);
      expect(group.children.length).toBeLessThanOrEqual(2);
    }finally{discard(group);materials.dispose();}
  });

  it.each(areas)('maps only the six scoped positions and four bound projection tasks in %s',area=>{
    const r=run(area);
    expect(areaLandscape('EX-'+area+'-01',area)).toBe(area);
    expect(runLandscape(r)).toBe(area);
    const live=recordedSites(area,rows(area) as unknown as PictureRecord[]);
    expect(live.map(p=>p.index)).toEqual([1,2,3,4,5,6]);
    expect(live[4]).toMatchObject({x:580,y:478,height:34,yaw:0,tone:'ready'});
    const at=(minute:number)=>projectedSites(area,rows(area) as unknown as CapturedRecord[],
      r.activities.map(a=>project(a,base+minute*60000,base+3600000,base)));
    const halfway=at(15);
    expect(halfway.map(p=>p.status)).toEqual(['Complete','In progress','Waiting','Waiting','Baseline','Baseline']);
    expect(halfway.map(p=>p.percent)).toEqual([100,50,0,0,undefined,undefined]);
    expect(at(60).filter(p=>p.tone==='ready')).toHaveLength(4);
    expect(at(15)).toEqual(halfway);
    expect(at(-1).every(p=>!p.progress)).toBe(true);
  });

  it('never substitutes a different scope, package, baseline or time',()=>{
    const r=run('TRAIL');
    const snapshot={id:'frozen',package_id:'package',generation:'scope',baseline_xt:stamp(0),
      records:rows('TRAIL')} as unknown as BaselineDetail;
    expect(sameBaseline(r,snapshot)).toBe(true);
    for(const key of ['id','generation','package_id','baseline_xt']){
      expect(sameBaseline(r,{...snapshot,[key]:'other'})).toBe(false);
    }
    expect(sameBaseline(r,{...snapshot,records:[{...snapshot.records[0]!,baseline_id:'other'}]})).toBe(false);
    expect(areaLandscape('EX-NORTH-01','TRAIL')).toBeNull();
    expect(areaLandscape('EX-TRAIL-01','BRIDGE')).toBeNull();
    expect(areaLandscape('EX-constructor-01','constructor')).toBeNull();
    expect(runLandscape({...r,generation:'other'})).toBeNull();
    expect(runLandscape({...r,artwork_available:false})).toBeNull();
    expect(runLandscape({...r,status:'failed'})).toBeNull();
    expect(runLandscape({...r,activities:[]})).toBeNull();
    for(const binding of ['TRAIL-L2','TRAIL-L5','TRAIL-L2-extra','BRIDGE-L1']){
      expect(runLandscape({...r,activities:[{...r.activities[0]!,binding},...r.activities.slice(1)]})).toBeNull();
    }
  });

  it('drops invalid and out-of-scope records and reflects the latest conflict and location',()=>{
    const source=rows('LIFT') as unknown as PictureRecord[];
    const recorded=recordedSites('LIFT',source);
    const updated=recordedSites('LIFT',[
      {...source[0]!,area_code:'BRIDGE'},{...source[1]!,position:null},
      {...source[2]!,position:{...source[2]!.position!,z_m:NaN}},
      {...source[3]!,freshness:'stale'},
      {...source[4]!,position:{...source[4]!.position!,x_m:780,z_m:95}},
      {...source[5]!,has_conflict:true},
    ]);
    expect(updated.map(p=>p.status)).toEqual(['Stale','Available','Conflict']);
    expect(updated[1]).toMatchObject({x:780,height:95});
    expect(recorded[4]).toMatchObject({x:580,height:34});
  });

  it('keeps incomplete and delayed work distinct from verified completion',()=>{
    const task={...run('FIRE').activities[0],planned_start_xt:stamp(0),planned_end_xt:stamp(5),
      end_xt:null,status:'incomplete'} as Activity;
    const draw=(a:Activity)=>projectedSites('FIRE',rows('FIRE') as unknown as CapturedRecord[],
      [project(a,base+3600000,base+3600000,base)])[0];
    expect(draw(task)).toMatchObject({status:'Incomplete at horizon',percent:99,tone:'warning'});
    expect(draw({...task,status:'not_started',start_xt:null})).toMatchObject({status:'Never started',percent:0});
  });

  it('respects selection at co-located sites and offsets crowded labels within a phone viewport',()=>{
    const [a,b]=recordedSites('ISLAND',rows('ISLAND') as unknown as PictureRecord[]);
    const same={...a!,key:b!.key};
    expect(distinctSites([a!,same],same.key)).toEqual([same]);
    const tags=arrangePins([{key:'one',index:1,x:4,y:105,height:26},{key:'two',index:2,x:7,y:105,height:26},
      {key:'outside',index:3,x:-1,y:2,height:24}],260,220,'two');
    expect(tags.map(t=>t.key)).toEqual(['two','one']);
    expect(tags.every(t=>t.x+t.dx>=17&&t.y+t.dy>=17)).toBe(true);
    expect(Math.abs(tags[0]!.dy-tags[1]!.dy)).toBeGreaterThanOrEqual(34);
  });
});
