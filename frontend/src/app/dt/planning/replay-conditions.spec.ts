import { describe, expect, it } from 'vitest';
import { replayConditions } from '../run-playback/player';

describe('Frozen projection names in the replay chooser',()=>{
  it('keeps explicit zero changes, sampled changes and independent events distinct',()=>{
    const duration=(minutes:number)=>({kind:'duration',code:'INSPECT',minutes});
    const label=(conditions:Record<string,unknown>,case_id:string|null=null)=>replayConditions({conditions,case_id});
    expect(label({changes:[]})).toBe('Base case');
    expect(label({changes:[duration(0)]},'first')).toBe('INSPECT +0 min');
    expect(label({changes:[duration(6)]},'fourth')).toBe('INSPECT +6 min');
    expect(label({injection_id:'evt',injection_xt:'2026-12-25T09:35:00.000Z',
      changes:[{kind:'delay_activity',code:'INSPECT',minutes:7}]})).toBe('Event 09:35 · INSPECT +7 min');
    expect(label({changes:[{kind:'headcount',people:3}]})).toBe('3 staff');
    expect(label({changes:[null,duration(-1)]},'older-case-id')).toBe('Case older-ca');
    expect(label({injection_id:'old'})).toBe('Prepared event');
    expect(label({changes:[{kind:'unrecognised'}]})).toBe('Changed conditions');
  });
});
