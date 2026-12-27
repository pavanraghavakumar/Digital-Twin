import type { Run } from './service';

export function newestFirst<T extends {created_at:string}>(rows:readonly T[]) {
  return [...rows].sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at));
}

// A saved link pins one run. Never substitute another result for a missing one.
export function selectedRun(sorted:Run[], ids:string[]) {
  if(!ids.length)return sorted[0];
  return ids.length===1 ? sorted.find(run=>run.id===ids[0]) : undefined;
}

// Propose one result per plan version. The server still verifies the frozen
// conditions and determines eligibility and ranking when saving a comparison.
export function matchingPlans(rows:Run[], anchor:Run|undefined) {
  if(!anchor || anchor.status!=='succeeded')return [];
  const matches=[anchor];
  if(!anchor.conditions_sha256)return matches;
  const versions=new Set([anchor.option_version_id]);
  for(const row of newestFirst(rows)){
    if(row.status!=='succeeded' || row.baseline_id!==anchor.baseline_id ||
        row.objective_id!==anchor.objective_id || row.conditions_sha256!==anchor.conditions_sha256 ||
        row.run_generation!==anchor.run_generation || versions.has(row.option_version_id))continue;
    matches.push(row);
    versions.add(row.option_version_id);
  }
  return matches;
}
