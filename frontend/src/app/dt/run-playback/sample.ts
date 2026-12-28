import type { Cell, GetBatchAnalysisResponse as Study, GetRunPlaybackResponse } from '../../core/openapi';

export type Rank='Favourable'|'Typical'|'Delayed';
const cutoffs=[['Favourable',5],['Typical',50],['Delayed',95]] as const;

/** Use the nearest *observed rank*. Never interpolate two saved timelines. */
export function rankedSamples(study:Study,version:string){
  const evaluated=study.cells.filter(c=>c.option_version_id===version && c.status==='succeeded' && !!c.run_id);
  const finishes=evaluated.filter(c=>c.completion_xt && Date.parse(c.completion_xt)<=Date.parse(study.horizon_xt))
    .sort((a,b)=>Date.parse(a.completion_xt!)-Date.parse(b.completion_xt!) || a.case_no-b.case_no);
  const picks=cutoffs.flatMap(([label,percentile])=>{
    const cell=finishes[Math.round((finishes.length-1)*percentile/100)];
    return cell?[{label,percentile,cell}]:[];
  });
  return {evaluated,picks,count:finishes.length,
    tied:new Set(picks.map(p=>p.cell.completion_xt)).size<picks.length};
}

/** Capture only the matched case, even when the study has thousands of runs. */
export function sampleSource(study:Study,id:string,rank?:Rank){
  const cell=study.cells.find(c=>c.run_id===id && c.status==='succeeded');
  if(!cell || !cell.sample_id || study.case_set_id!==study.case_set.id)return null;
  const source=study.case_set.cases.find(c=>c.id===cell.case_id);
  if(!source || source.case_no!==cell.case_no || source.sample_id!==cell.sample_id)return null;
  const members=study.cells.filter(c=>c.case_id===cell.case_id && c.case_no===cell.case_no &&
    c.sample_id===cell.sample_id && c.status==='succeeded' && study.option_version_ids.includes(c.option_version_id));
  if(!members.includes(cell))return null;
  const plan=study.alternatives.find(a=>a.option_version_id===cell.option_version_id);
  return {studyId:study.id,caseSet:study.case_set_id,title:study.case_set.name,seed:study.case_set.seed,
    method:study.case_set.method,baseline:study.baseline_id,objective:study.objective_id,
    horizon:study.horizon_xt,generation:study.generation,rank,plan:plan?.name,cell,members};
}
export type SampleSource=NonNullable<ReturnType<typeof sampleSource>>;

// A case's display digest is distinct from the frozen draw descriptor in run.conditions.
// Verify the identity and the current attempt before showing either plan.
export function matchesSample(sample:SampleSource,run:GetRunPlaybackResponse){
  const cell=sample.members.find(c=>c.run_id===run.id);
  if(!cell || run.status!=='succeeded' || run.basis!=='projected' ||
    run.generation!==sample.generation || run.run_generation!==sample.generation ||
    run.baseline_id!==sample.baseline || run.objective_id!==sample.objective ||
    run.horizon_xt!==sample.horizon || run.case_id!==cell.case_id || run.option_version_id!==cell.option_version_id ||
    run.conditions['case_set_id']!==sample.caseSet || run.conditions['injection_id']!=null ||
    run.completion_xt!==cell.completion_xt || run.objective_met!==cell.objective_met || run.staff_min!==cell.staff_min)return false;
  const draw=run.conditions['sample_id'] as Record<string,unknown>|undefined;
  if(!draw || draw['case_no']!==cell.case_no || draw['method']!==sample.method || draw['seed']!==sample.seed)return false;
  const attempt=cell.attempts.at(-1);
  return !!attempt && attempt.id===run.id && attempt.status==='succeeded' &&
    attempt.input_sha256===run.input_sha256 && attempt.result_sha256===run.result_sha256;
}
