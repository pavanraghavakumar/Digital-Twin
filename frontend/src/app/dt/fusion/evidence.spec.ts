import { describe, expect, it } from 'vitest';
import { evidenceValue } from './evidence';

describe('Recorded field values',()=>{
  it('labels known availability and keeps reference identifiers intact',()=>{
    expect(evidenceValue('availability','known_available','code')).toBe('Known Available');
    expect(evidenceValue('location','DEPOT-L1','m')).toBe('DEPOT-L1');
    expect(evidenceValue('area','north_Yard_03','code')).toBe('north_Yard_03');
  });
  it('preserves original notes and does not turn missing fields into measurements',()=>{
    const note='Weather delays unit_a by 10 minutes.';
    expect(evidenceValue('status_note',note,'text')).toBe(note);
    expect(evidenceValue('location',null,'m')).toBe('Unknown');
    expect(evidenceValue('availability','')).toBe('Unknown');
    expect(evidenceValue('distance','0','m')).toBe('0 m');
  });
});
