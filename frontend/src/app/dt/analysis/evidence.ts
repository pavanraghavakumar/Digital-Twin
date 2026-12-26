import type { Cell, GetBatchAnalysisResponse, GetBatchResponse } from '../../core/openapi';
import { duration } from '../planning/state';

type Progress=Pick<GetBatchResponse,'id'|'seq'|'finished'|'total'|'pending'|'failed'|'cancelled'>;

// The progress response is small. Bound downloads of the full case matrix to
// changes of 5% or more, except for exceptions, terminal changes and retries.
export function needsResults(progress:Progress,shown:Progress) {
  return progress.id===shown.id && progress.seq>shown.seq && (
    progress.finished!==shown.finished || progress.failed!==shown.failed ||
    progress.cancelled!==shown.cancelled ||
    Math.abs(progress.pending-shown.pending)>=Math.max(1,Math.ceil(progress.total/20))
  );
}

export function statusOf(cell:{status:string;completion_xt?:string|null}){
  return cell.status==='succeeded'&&cell.completion_xt===null?'incomplete':cell.status;
}

export function casePage(offset:number,count:number,pageSize:number){
  return Math.max(0,Math.min(offset,(Math.ceil(count/pageSize)-1)*pageSize));
}

function inspection(cell:Cell,minutes:number) {
  const [change]=cell.changes;
  return cell.changes.length===1 && change?.kind==='duration' && change.code==='INSPECT' &&
    change.minutes===minutes;
}

/** Compare only two common realised cases from the same submitted matrix. */
export function inspectionStudy(study:GetBatchAnalysisResponse|null) {
  if(!study || study.option_version_ids.length<2)return null;
  const original=study.cells.find(c=>inspection(c,0));
  const changed=study.cells.find(c=>inspection(c,6));
  if(!original || !changed || changed.case_id===original.case_id)return null;
  const rows=[];
  const ids:string[]=[];
  let ready=true;
  for(const version of study.option_version_ids){
    const before=study.cells.find(c=>c.case_id===original.case_id && c.option_version_id===version);
    const after=study.cells.find(c=>c.case_id===changed.case_id && c.option_version_id===version);
    if(!before || !after || before.sample_id!==original.sample_id || after.sample_id!==changed.sample_id ||
      !inspection(before,0) || !inspection(after,6))return null;
    const complete=[before,after].every(c=>c.status==='succeeded' && c.completion_xt &&
      c.staff_min!=null && c.objective_met!=null);
    if(!complete)ready=false;
    for(const cell of [before,after])if(cell.status==='succeeded')ids.push(cell.run_id);
    rows.push({version,before,after,
      time:complete && before.completion_xt && after.completion_xt?
        duration(before.completion_xt,after.completion_xt):null,
      effort:complete && before.staff_min!=null && after.staff_min!=null?after.staff_min-before.staff_min:null,
    });
  }
  return {rows,ids,ready,reference:original.run_id};
}
