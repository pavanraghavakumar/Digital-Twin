import type { Objective, Run, Template } from '../runs/service';
import type { Site } from '../exercise-scene/locations';
import { newestFirst } from '../runs/selection';

// A review pins the exact approved run, even if the objective has since been
// revised. An unpinned map can only offer a run for a current objective.
export function exerciseSource(generation:string,objectives:Objective[],runs:Run[],pinned=''){
  const current=objectives.filter(o=>o.current);
  const ids=new Set(current.map(o=>o.id));
  const run=newestFirst(runs).find(r=>r.run_generation===generation &&
    r.status==='succeeded' && r.activities.length && (pinned?r.id===pinned:ids.has(r.objective_id)));
  if(run)return {run};
  if(pinned)return null;
  const objective=newestFirst(current)[0];
  return objective?{objective}:null;
}

// Walk the objective's prerequisites once. This is a presentation order,
// never an inferred schedule, resource assignment or completion time.
export function objectiveSteps(objective:Objective,templates:Template[]){
  const byCode=new Map(templates.map(t=>[t.code,t]));
  const visiting=new Set<string>(),ordered=new Map<string,Template>();
  function visit(code:string):boolean{
    if(ordered.has(code))return true;
    const step=byCode.get(code);
    if(!step || visiting.has(code))return false;
    visiting.add(code);
    if(!step.predecessors.every(visit))return false;
    visiting.delete(code);
    ordered.set(code,step);
    return true;
  }
  return objective.completion.every(visit)?[...ordered.values()]:[];
}

// A generated task can also require supply, team and transport records.
// Animate only its work site, leaving those resource markers in place.
export function taskSiteKeys(steps:Template[],sites:Site[],exerciseCode:string){
  // On creator packages, site 04 is the shared supply depot.
  const last=exerciseCode.startsWith('EX-AI-')?3:4;
  const work=new Set(sites.filter(s=>!s.resource && s.index>=1 && s.index<=last).map(s=>s.key));
  return steps.map(t=>t.required_refs.find(key=>work.has(key)));
}
