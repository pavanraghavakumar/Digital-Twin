import type { LanternRuns, LanternMilestone, LanternStoryboard, LanternPair, LanternEnding } from '../../../core/openapi';

export type Story = 'A'|'B';
export type Team = 'Luma'|'Vale';
type Identity = LanternRuns|LanternStoryboard|LanternPair|LanternEnding;
export const reviewed = {
  manifest:'bc7d5ad4555819c69bcd8f4c7f773f90e01038afd164fb9c86d80321abd65aff',
  scene:'ae8c0adec61f152a055fe86a1d51579d4fc0d95c7006937ed8d7f8f260fd1254',
  A:'07195122e3aef4ddd2d79a062cf901327bf4f995d761227739c5f884314c724e',
  B:'f5b02a6973bc5438809e236e4ceb73973b34649b9c2a900a3c46fdd263efc073',
} as const;
export const musterReview = {
  manifest:'d12d1ae0de3d1a4808c23fbcb22fe9754fdaa0eeee03e417fa3ab31c14acdb7f',
  scene:'e0b87ac2928fe2d0dc6a425ff2fe03bda58808d4440ff2211658e9374f5e1993',
  A:'6dd5a086b0f09d47c8f688a72ce420b64d9c327ea9d3e2319ba80a0fd52bcf43',
  B:'13681475cb8f121776677988e17d27842ef8873346c459e9a25f24bdff8e1341',
} as const;

/** Each package has one reviewed scene and two independently pinned scripts. */
export function reviewedInventory(version:string){
  return version==='1.1.0'?musterReview:version==='1.0.0'?reviewed:null;
}
export const label='Fictional demonstration · 100% synthetic data';
const hash=/^[0-9a-f]{64}$/;
const baseline=Date.parse('2026-01-01T09:00:00Z');
// The wire format is UTC with millisecond precision. Date.parse and RegExp.test
// coerce arrays or objects, so never use implicit coercion to verify evidence.
const at=(minutes:number)=>new Date(baseline+minutes*60000).toISOString();
const validText=(s:unknown):s is string=>typeof s==='string'&&s.trim().length>0;

export function isReviewed(value:Identity) {
  const pins=reviewedInventory(value?.package_version);
  return !!pins&&value?.data_origin==='synthetic'&&value.exercise==='EX-LANTERN-01'&&
    value.content_review==='original-local-inventory-v1'&&value.manifest_sha256===pins.manifest&&
    value.scene_sha256===pins.scene&&value.scene_revision===value.package_version&&
    value.scene_id==='lantern-basin'&&typeof value.package_id==='string'&&/^p-[0-9a-f]{64}$/.test(value.package_id)&&
    [value.baseline_id,value.objective_id,value.generation].every(validText)&&
    value.baseline_xt===at(0)&&value.deadline_xt===at(40)&&value.horizon_xt===at(45);
}
export function sameOpening(a:Identity,b:Identity) {
  return isReviewed(a)&&isReviewed(b)&&a.package_version===b.package_version&&
    a.package_id===b.package_id&&a.generation===b.generation&&
    a.baseline_id===b.baseline_id&&a.objective_id===b.objective_id;
}
export function validMilestones(items:LanternMilestone[]) {
  return Array.isArray(items)&&items.length===2&&items.every(m=>{
    if(!m||!(m.team==='Luma'||m.team==='Vale')||m.activity_code!==m.team.toUpperCase()||
      m.started_min!==30||m.start_xt!==at(30))return false;
    if(m.status==='incomplete')return m.completed_min===null&&m.end_xt===null&&m.staff_min===15;
    return m.status==='completed'&&m.completed_min!==null&&Number.isInteger(m.completed_min)&&
      m.completed_min>30&&m.completed_min<=45&&m.end_xt===at(m.completed_min)&&
      m.staff_min===m.completed_min-30;
  })&&new Set(items.map(m=>m.team)).size===2;
}
export function validEvidence(value:LanternStoryboard|LanternEnding,story:Story) {
  return isReviewed(value)&&value.story===story&&value.status==='succeeded'&&value.engine_version==='readiness-1'&&
    validText(value.run_id)&&validText(value.option_version_id)&&
    [value.input_sha256,value.result_sha256].every(digest=>typeof digest==='string'&&hash.test(digest))&&
    validMilestones(value.milestones);
}

export function arrived(m:LanternMilestone,minute:number) {
  return m.status==='completed'&&m.completed_min!==null&&m.completed_min<=minute;
}
export function positionAt(m:LanternMilestone,time:number) {
  const y=m.team==='Luma'?21:13;
  const f=m.completed_min===null?0:Math.max(0,Math.min(1,(Math.min(time,40)-m.started_min)/(m.completed_min-m.started_min)));
  return {x:21+47*f,y:y+((m.team==='Luma'?24:19)-y)*f,
    label:f===1?'Lantern Hall':f===0?'Glass Yard':'In transit'};
}

function points(frame:LanternEnding,story:Story) {
  if(!validEvidence(frame,story)||frame.instant_xt!==at(40)||
      !Array.isArray(frame.scripted_damage)||!frame.scripted_damage.every(validText)||!validText(frame.scripted_verdict)||
      !Array.isArray(frame.projected)||frame.projected.length!==2)return null;
  for(const m of frame.milestones){
    const pose=frame.projected.find(p=>p?.team===m.team);
    const expected=positionAt(m,40);
    if(!pose||pose.label!==expected.label||!Number.isFinite(pose.x_m)||!Number.isFinite(pose.y_m)||
        Math.abs(expected.x-pose.x_m)>.000001||Math.abs(expected.y-pose.y_m)>.000001)return null;
  }
  const count=frame.milestones.filter(m=>arrived(m,40)).length;
  return frame.count===count&&frame.attained===(count===2)?count:null;
}

export interface Coverage { A:boolean; B:boolean }
export function formatScore(pair:LanternPair,coverage:Coverage) {
  if(coverage?.A!==true||coverage.B!==true||!isReviewed(pair)||!sameOpening(pair,pair.left)||
    !sameOpening(pair,pair.right)||pair.left.run_id===pair.right.run_id||
    pair.left.option_version_id===pair.right.option_version_id)return null;
  const a=points(pair.left,'A'),b=points(pair.right,'B');
  if(a===null||b===null)return null;
  const counts=['neither team','one team','both teams'];
  const difference=Math.abs(a-b);
  return {
    title:a===b?'Tie':'Story '+(a>b?'A':'B')+' has the higher fictional arrival score',
    explanation:a===2&&b===1?'Story A reached the deadline with both teams. Story B reached it with one. Difference of one point.':
      'Story A reached the deadline with '+counts[a]+'. Story B reached it with '+counts[b]+'. '+
        (difference===0?'Both earned the same number of points.':'Difference of '+(difference===1?'one point.':'two points.')),
    sides:[pair.left,pair.right],
  };
}
