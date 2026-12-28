import {expect, it} from 'vitest';
import type { AdversaryResult, QueueHistoricalReview, QueueReviewSummary } from '../../core/openapi';
import {checkedHistoricalReview, checkedModel, checkedTrace} from './checks';

const hash='a'.repeat(64), at='2026-12-25T14:00:00Z';
const data={data_origin:'synthetic',id:'run',baseline_id:'sealed',baseline_xt:at,baseline_sha256:hash,
  status:'succeeded',version:3,validation_status:'Unvalidated',recorded_outcome:null,
  input_sha256:hash,result_sha256:hash,model_sha256:hash,model_version:'1',engine_version:'tree',
  model:{name:'Desk',method:'behaviour_tree',seed:null,origin:'Local',usage_rights:'Test',limitations:'Illustration',
    model_version:'1',engine_version:'tree',model_sha256:hash,validation_status:'Unvalidated'},
  observations:[{basis:'recorded',exercise_ref:'S1',availability:'known_available',observed_xt:at,received_xt:at,
    expires_xt:at,receipt_seq:3,conflicting:false}],
  config:{duration_min:1,waiting:1,arrivals_per_minute:0},trace:[{basis:'ai_simulation',instant_xt:at,waiting:1,
    available:1,excluded:0,served:1,remaining:0,action:'submit_one',reason:'Single slot'}]} as unknown as AdversaryResult;
it('keeps projected service actions separate and rejects future, mismatched or ineligible evidence',()=>{
  expect(checkedTrace(data,data)).toBe(data);
  for(const mutate of [
    (v:AdversaryResult)=>v.observations[0]!.received_xt='2026-12-25T14:01:00Z',
    (v:AdversaryResult)=>v.observations[0]!.conflicting=true,
    (v:AdversaryResult)=>v.trace[0]!.action='wait',
    (v:AdversaryResult)=>v.model.model_sha256='b'.repeat(64),
    (v:AdversaryResult)=>v.config.duration_min=61,
    (v:AdversaryResult)=>v.trace[0]!.remaining=1,
  ]){
    const bad=structuredClone(data);mutate(bad);
    expect(()=>checkedTrace(bad,data)).toThrow();
  }
});

// Synthetic DTOs exercise display checks only. No historical records or review credentials are used.
const summary:QueueReviewSummary={
  model_version:data.model_version,model_sha256:hash,engine_version:data.engine_version,
  reviewed_at:'2026-12-24T12:00:00.123Z',expires_at:'2026-12-26T12:00:00Z',
  episodes:240,macro_f1:.811,macro_f1_low:.771,macro_f1_high:.853,better_baseline:.65,
  improvement:.161,improvement_low:.082,improvement_high:.231,min_recall:.677,statistical_thresholds_met:true,
};
const report:QueueHistoricalReview={state:'reviewed',summary};
const now=Date.parse(at);
const unavailable={state:'unavailable',summary:null};

it('distinguishes a missing report from an invalid report and never displays unchecked numbers',()=>{
  const missing={state:'missing',summary:null} as const;
  expect(checkedHistoricalReview(missing,data.model,now)).toEqual(missing);
  for(const input of [undefined,null,{state:'unavailable',summary:null},{state:'unavailable',summary},
    {state:'missing',summary},{state:'reviewed',summary:null}] as const){
    expect(checkedHistoricalReview(input,data.model,now)).toEqual(unavailable);
  }
});

it('hides expired, premature, mismatched or malformed aggregate evidence',()=>{
  for(const change of [
    {model_version:'another'},{engine_version:'other'},{model_sha256:'b'.repeat(64)},
    {reviewed_at:'2026-12-26T09:00:00Z'},{reviewed_at:'2026-02-30T12:00:00Z'},
    {expires_at:'2026-12-26T12:00:00'},{expires_at:at},{expires_at:'invalid'},
    {episodes:119},{episodes:5001},{episodes:240.5},{macro_f1:NaN},{better_baseline:2},{min_recall:-.1},
    {macro_f1_low:.91},{improvement:Infinity},{improvement_low:.28},{improvement:.20},
  ]){
    expect(checkedHistoricalReview({state:'reviewed',summary:{...summary,...change}},data.model,now)).toEqual(unavailable);
  }
});

it('allows an unfavourable review without replacing the saved trace or its validation status',()=>{
  const before=structuredClone(data);
  expect(checkedHistoricalReview(report,data.model,now)).toEqual(report);
  const failed:QueueHistoricalReview={state:'reviewed',summary:{...summary,
    macro_f1:.54,macro_f1_low:.43,macro_f1_high:.61,improvement:-.11,improvement_low:-.22,
    improvement_high:-.01,min_recall:.35,statistical_thresholds_met:false}};
  expect(checkedHistoricalReview(failed,data.model,now)).toEqual(failed);
  expect(checkedTrace(data,data)).toEqual(before);
  expect(data.validation_status).toBe('Unvalidated');
  expect(()=>checkedModel({...data.model,validation_status:'Validated'} as unknown as typeof data.model)).toThrow();
});
