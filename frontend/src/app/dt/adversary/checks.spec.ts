import {expect, it} from 'vitest';
import type { AdversaryResult } from '../../core/openapi';
import {checkedTrace} from './checks';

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
