import type { ParamMap } from '@angular/router';
import type { GetExerciseJourneyResponse as Journey } from '../../core/openapi';

export const stages=[
  {path:'twin',label:'Workspace',pages:['twin']},
  {path:'picture',label:'Records',pages:['picture','information','geography','unresolved']},
  {path:'baselines',label:'Baseline',pages:['baselines']},
  {path:'options',label:'Plans',pages:['options']},
  {path:'runs',label:'Simulation',pages:['runs','analysis','adversary','batches','rehearsals','combat']},
  {path:'comparisons',label:'Compare',pages:['comparisons']},
  {path:'decisions',label:'Decision',pages:['decisions']},
  {path:'review',label:'Review',pages:['review']},
];

// Only one provenance link is needed. Resolve it on the server rather than
// trusting labels, related IDs or completion flags from a query string.
export function selection(page:string,id:string|undefined,q:ParamMap){
  if(id && page==='decisions')return {kind:'decision',key:id};
  if(id && page==='comparisons')return {kind:'comparison',key:id};
  if(id && page==='runs')return {kind:'run',key:id};
  const field=(kind:string,name=kind)=>q.has(name)?{kind,key:q.getAll(name).length===1?q.get(name)!:''}:null;
  if(page==='review' && q.has('decision'))return field('decision')!;
  if(['twin','combat','comparisons','analysis'].includes(page) && q.has('run'))return field('run')!;
  if(page==='options' && id && id!=='new')return field('version')??{kind:'option',key:id};
  if(page==='runs' && q.has('version'))return field('version')!;
  if(['baselines','options','runs','analysis'].includes(page) && q.has('baseline'))return field('baseline')!;
  return field('run','forRun')??{kind:'workspace',key:''};
}

export function destination(index:number,generation:string,context:Journey|undefined,from:number){
  const stage=stages[index]!;
  const path=[stage.path];
  const params:Record<string,string>={generation};
  const record=context?.available?context:undefined;
  const run=record?.run_id;
  const backward=index<from;
  if(record?.baseline && (index===2 || index===3 || index===4))params['baseline']=record.baseline.id;
  if(run){
    if(index===0)params['run']=run;
    if(index===1)params['forRun']=run;
    if(index===4 && backward)path.push(run);
    if(index===5 && !record?.comparison_id && record?.run_status==='succeeded'){
      params['run']=run;
      params['match']='plans';
    }
  }
  if(index===4 && !backward && record?.option && record.version_id){
    params['option']=record.option.id;
    params['version']=record.version_id;
  }
  if(index===5 && record?.comparison_id)path.push(record.comparison_id);
  if(record?.decision_id){
    if(index===6)path.push(record.decision_id);
    if(index===7)params['decision']=record.decision_id;
  }
  return {path,params};
}

export function stageState(index:number,x:Journey|undefined){
  if(index===0)return 'Open';
  if(index===1)return 'Inspect sources';
  if(!x?.available)return 'Check status';
  switch(index){
    case 2:return x.baseline?'Saved':'Choose evidence';
    case 3:return x.option?'Version saved':'Choose plan';
    case 4:return x.run_status==='succeeded'?'Result saved':x.run_status??'Choose inputs';
    case 5:return x.comparison_id?'Saved':'Choose results';
    case 6:return x.decision_id?'Recorded':'Check approvals';
    default:return x.review_notes?'Notes saved':x.execution_state??'View history';
  }
}
