import { describe, expect, it } from 'vitest';
import type { LanternPair, LanternMilestone, LanternEnding } from '../../../core/openapi';
import { formatScore, musterReview, reviewed, reviewedInventory, type Story, type Team } from './score';

const iso=(n:number)=>new Date(Date.UTC(2026,0,1,9,n)).toISOString();
const identity={
  exercise:'EX-LANTERN-01',data_origin:'synthetic',scene_id:'lantern-basin',scene_revision:'1.0.0',
  package_version:'1.0.0',package_id:'p-'+'2'.repeat(64),generation:'example',content_review:'original-local-inventory-v1',
  manifest_sha256:reviewed.manifest,scene_sha256:reviewed.scene,baseline_id:'morning',objective_id:'both',
  baseline_xt:iso(0),deadline_xt:iso(40),horizon_xt:iso(45)
} as const;
const complete={A:true,B:true};
function milestone(team:Team,end:number|null):LanternMilestone{
  return {team,activity_code:team==='Luma'?'LUMA':'VALE',status:end===null?'incomplete':'completed',started_min:30,
    completed_min:end,start_xt:iso(30),end_xt:end===null?null:iso(end),staff_min:(end??45)-30};
}
function side(key:Story,end:number|null):LanternEnding{
  const arrived=end!==null&&end<=40;
  return {...identity,instant_xt:iso(40),story:key,run_id:'run-'+key,option_version_id:'ov-'+key,
    engine_version:'readiness-1',input_sha256:'a'.repeat(64),result_sha256:'b'.repeat(64),status:'succeeded',
    milestones:[milestone('Luma',37),milestone('Vale',end)],count:arrived?2:1,attained:arrived,
    projected:[{team:'Luma',x_m:68,y_m:24,label:'Lantern Hall'},
      end===null?{team:'Vale',x_m:21,y_m:13,label:'Glass Yard'}:arrived?
      {team:'Vale',x_m:68,y_m:19,label:'Lantern Hall'}:{team:'Vale',x_m:63.727273,y_m:18.454545,label:'In transit'}],
    scripted_damage:['sunbird-1'],scripted_verdict:'Scripted'};
}
function pair(a=39):LanternPair{return {...identity,left:side('A',a),right:side('B',null)};}

describe('Lantern score is exclusively determined by verified deadline milestones',()=>{
  it('requires matching reviewed package, scene and branch revisions for both schedules',()=>{
    const current=pair();
    const pins={package_version:'1.1.0',scene_revision:'1.1.0',manifest_sha256:musterReview.manifest,
      scene_sha256:musterReview.scene};
    for(const row of [current,current.left,current.right])Object.assign(row,pins);
    expect(formatScore(current,complete)?.sides.map(s=>s.count)).toEqual([2,1]);
    expect(formatScore({...current,left:side('A',39)},complete)).toBeNull();
    expect(formatScore({...current,scene_revision:'1.0.0'},complete)).toBeNull();
    expect(formatScore({...current,manifest_sha256:reviewed.manifest},complete)).toBeNull();
    expect(reviewedInventory('1.1.0')?.A).not.toBe(reviewed.A);
    expect(reviewedInventory('2.0.0')).toBeNull();
  });
  it('requires both complete viewings and compares originals with no recommendation',()=>{
    const original=pair();
    for(const known of [{A:false,B:false},{A:true,B:false},{A:false,B:true}])expect(formatScore(original,known)).toBeNull();
    const score=formatScore(original,complete);
    expect(score?.title).toBe('Story A has the higher fictional arrival score');
    expect(score?.explanation).toBe('Story A reached the deadline with both teams. Story B reached it with one. Difference of one point.');
    expect(score?.sides.map(s=>[s.count,s.attained])).toEqual([[2,true],[1,false]]);
    expect(formatScore(pair(40),complete)?.sides[0]?.count).toBe(2);
    expect(formatScore(pair(41),complete)?.title).toBe('Tie');
    expect(formatScore({...pair(41),right:side('B',39)},complete)?.title).toContain('Story B has');
  });
  it('never awards scripted damage or changes results for captions or camera',()=>{
    const fixture=pair();
    Object.assign(fixture.right,{scripted_damage:[],scripted_verdict:'Another caption',camera:'Fixed',speed:4});
    fixture.right.milestones.reverse();
    expect(formatScore(fixture,complete)?.explanation).toBe(formatScore(pair(),complete)?.explanation);
  });
  const invalid:Record<string,(v:LanternPair)=>unknown>={
    'duplicated run':p=>p.right.run_id=p.left.run_id,
    'duplicate option':p=>p.right.option_version_id=p.left.option_version_id,
    'unreviewed scene':p=>p.right.scene_sha256='1'.repeat(64),
    'unknown baseline':p=>p.left.baseline_id='other',
    'different generation':p=>p.left.generation='other',
    'wrong objective':p=>p.objective_id='other',
    'changed manifest':p=>p.manifest_sha256='',
    'missing identity':p=>p.package_id='',
    'package as a single-item array':p=>Object.assign(p,{package_id:[p.package_id]}),
    'digest as a single-item array':p=>Object.assign(p.right,{result_sha256:[p.right.result_sha256]}),
    'malformed input digest':p=>Object.assign(p.left,{input_sha256:{toString:0}}),
    'deadline as a single-item array':p=>Object.assign(p.left,{instant_xt:[iso(40)]}),
    'malformed observation time':p=>Object.assign(p.right.milestones[0]!,{end_xt:{toString:0}}),
    'non-ISO time':p=>p.left.milestones[0]!.start_xt='Thu, 01 Jan 2026 09:30:00 GMT',
    'foreign exercise':p=>Object.assign(p,{exercise:'EX-YARD-01'}),
    'failed status':p=>Object.assign(p.left,{status:'failed'}),
    'real input':p=>Object.assign(p,{data_origin:'real'}),
    'missing branch':p=>Object.assign(p,{right:null}),
    'duplicate team':p=>p.left.milestones[1]=p.left.milestones[0]!,
    'missing team':p=>p.left.milestones.pop(),
    'wrong start':p=>p.left.milestones[1]!.start_xt=iso(31),
    'mismatched time':p=>p.left.milestones[1]!.end_xt=iso(40),
    'wrong count':p=>p.right.count=2,
    'false attainment':p=>p.left.attained=false,
    'out of bounds':p=>p.left.milestones[1]=milestone('Vale',46),
    'incomplete with end':p=>p.right.milestones[1]!.completed_min=39,
    'wrong instant':p=>p.left.instant_xt=iso(41),
    'unknown position':p=>p.right.projected[0]!.x_m=NaN,
    'different map':p=>p.left.projected[1]!.x_m=23,
    'bad cast list':p=>Object.assign(p.left,{scripted_damage:null})
  };
  it.each(Object.keys(invalid))('withholds both sides on %s',name=>{
    const fixture=pair();invalid[name]!(fixture);
    expect(formatScore(fixture,complete)).toBeNull();
  });
});
