import type {AdversaryResult, AdversaryStatus, ContentionPackage, QueueHistoricalReview} from '../../core/openapi';
import { InvalidPayload } from '../../core/identity';

const hash=(s:unknown)=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const natural=(n:number)=>Number.isSafeInteger(n)&&n>=0;
const nonempty=(s:unknown)=>typeof s==='string'&&s.trim().length>0;
const checks=(condition:unknown)=>{if(!condition)throw new InvalidPayload();};

export function checkedModel(m:ContentionPackage){
  checks(m?.validation_status==='Unvalidated'&&m.method==='behaviour_tree'&&m.seed===null&&hash(m.model_sha256)&&
    [m.name,m.model_version,m.engine_version,m.origin,m.usage_rights,m.limitations].every(nonempty));
  return m;
}

const fraction=(n:number)=>Number.isFinite(n)&&n>=0&&n<=1;
const signedFraction=(n:number)=>Number.isFinite(n)&&n>=-1&&n<=1;
function instant(value:string){
  if(typeof value!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(value))return NaN;
  const parsed=Date.parse(value);
  return Number.isFinite(parsed)&&new Date(parsed).toISOString().startsWith(value.slice(0,19)) ? parsed : NaN;
}

// The service verifies the independent signature. A stale, incompatible or
// malformed summary can never supply evidence for the displayed package.
export function checkedHistoricalReview(
  review:QueueHistoricalReview|null|undefined,model:ContentionPackage,now=Date.now(),
):QueueHistoricalReview {
  const unavailable:QueueHistoricalReview={state:'unavailable',summary:null};
  if(review?.state==='missing' && review.summary===null)return {state:'missing',summary:null};
  if(review?.state!=='reviewed' || !review.summary)return unavailable;
  const s=review.summary;
  if(s.model_version!==model.model_version || s.model_sha256!==model.model_sha256 ||
    s.engine_version!==model.engine_version || !(instant(s.reviewed_at)<=now && now<instant(s.expires_at)) ||
    !Number.isSafeInteger(s.episodes) || s.episodes<120 || s.episodes>5000 || typeof s.statistical_thresholds_met!=='boolean' ||
    ![s.macro_f1,s.macro_f1_low,s.macro_f1_high,s.better_baseline,s.min_recall].every(fraction) ||
    ![s.improvement,s.improvement_low,s.improvement_high].every(signedFraction) ||
    s.macro_f1_low>s.macro_f1_high || s.improvement_low>s.improvement_high ||
    Math.abs(s.improvement-(s.macro_f1-s.better_baseline))>1e-12)return unavailable;
  return {state:'reviewed',summary:s};
}

export function checkedStatus<T extends AdversaryStatus>(s:T){
  checks(s?.validation_status==='Unvalidated'&&nonempty(s.id)&&nonempty(s.baseline_id)&&
    Number.isSafeInteger(s.version)&&s.version>0&&hash(s.input_sha256)&&hash(s.model_sha256)&&
    ['succeeded','cancelled','failed','queued','running'].includes(s.status)&&
    (s.status==='succeeded'?hash(s.result_sha256):s.result_sha256===null));
  return s;
}

export const actionNames={idle:'Idle', wait:'Wait', submit_one:'Request one slot',submit_pair:'Request two slots'} as const;

export function checkedTrace(value:AdversaryResult,expected:AdversaryStatus){
  checkedStatus(value);const model=checkedModel(value.model);
  checks(value.data_origin==='synthetic'&&value.id===expected.id&&value.status==='succeeded'&&
    value.baseline_id===expected.baseline_id&&value.input_sha256===expected.input_sha256&&
    value.result_sha256===expected.result_sha256&&value.model_sha256===expected.model_sha256&&
    value.model_version===expected.model_version&&model.model_version===value.model_version&&
    model.model_sha256===value.model_sha256&&model.engine_version===value.engine_version&&
    value.recorded_outcome===null&&hash(value.baseline_sha256));
  const start=Date.parse(value.baseline_xt),config=value.config;
  checks(Number.isFinite(start)&&Array.isArray(value.trace)&&natural(config.waiting)&&config.waiting<=1000&&natural(config.arrivals_per_minute)&&config.arrivals_per_minute<=100&&
    config.duration_min>=1&&config.duration_min<=60&&value.trace.length===config.duration_min&&
    Array.isArray(value.observations)&&value.observations.length>0);
  const refs=new Set<string>();const receipts=new Set<number>();
  for(const item of value.observations){
    checks(item.basis==='recorded'&&nonempty(item.exercise_ref)&&!refs.has(item.exercise_ref));
    refs.add(item.exercise_ref);
    if(item.received_xt===null)checks(item.observed_xt===null&&item.expires_xt===null&&item.receipt_seq===null&&item.availability==='unknown');
    else {
      checks(item.observed_xt&&item.expires_xt&&item.receipt_seq&&natural(item.receipt_seq)&&item.receipt_seq>0&&!receipts.has(item.receipt_seq)&&
      Date.parse(item.observed_xt)<=Date.parse(item.received_xt)&&Date.parse(item.received_xt)<=start&&
      Date.parse(item.observed_xt)<=Date.parse(item.expires_xt));
      receipts.add(item.receipt_seq!);
    }
  }
  checks(receipts.size>0);
  let waiting=config.waiting;
  for(const [i,item] of value.trace.entries()){
    const available=value.observations.filter(o=>o.availability==='known_available'&&!o.conflicting&&
      o.expires_xt&&Date.parse(o.expires_xt)>=start+i*60000).length;
    checks(item.available===available&&item.basis==='ai_simulation'&&Date.parse(item.instant_xt)===start+i*60000&&nonempty(item.reason)&&
      Object.hasOwn(actionNames,item.action)&&[item.served,item.available,item.excluded,item.remaining].every(natural)&&
      item.available+item.excluded===refs.size&&item.served<=item.available&&item.waiting===waiting&&
      item.served===({idle:0,wait:0,submit_one:1,submit_pair:2} as const)[item.action]&&item.remaining===waiting-item.served);
    waiting=item.remaining+config.arrivals_per_minute;
  }
  return value;
}
