import { describe, expect, it } from 'vitest';
import { axisEnd, axisOffset, clockLabel } from './timeline';

const at=(clock:string)=>'2026-12-25T'+clock+'Z';
const start=Date.parse(at('09:30:00'));

describe('projection and decision-review exercise time scale',()=>{
  it('keeps a 10:00 deadline halfway along 09:30–10:30',()=>{
    const end=axisEnd(at('10:30:00'),at('10:00:00'),at('09:50:00'),at('09:54:00'));
    expect(clockLabel(end,start)).toBe('10:30');
    expect(axisOffset(start,end,at('10:00:00'))).toBe(50);
    expect(axisOffset(start,end,at('09:50:00'))).toBeCloseTo(100/3);
    expect(axisOffset(start,end,at('09:54:00'))).toBe(40);
  });
  it('aligns each deadline to its own marker against the longest interval',()=>{
    const end=axisEnd(at('10:30:00'),at('10:40:00'),null,at('11:30:00'));
    expect(clockLabel(end,start)).toBe('11:30');
    expect(axisOffset(start,end,at('10:00:00'))).toBe(25);
    expect(axisOffset(start,end,at('11:00:00'))).toBe(75);
    expect(axisOffset(start,end,at('11:30:00'))).toBe(100);
  });
  it('extends to a late outcome or a later deadline and leaves absent bars empty',()=>{
    const end=axisEnd(at('10:30:00'),at('11:00:00'),undefined);
    expect(clockLabel(end,start)).toBe('11:00');
    expect(axisOffset(start,end,at('10:00:00'))).toBeCloseTo(100/3);
    expect(axisOffset(start,end,null)).toBe(0);
    expect(axisOffset(start,start,at('10:00:00'))).toBe(0);
    expect(axisOffset(start,end,at('08:00:00'))).toBe(0);
  });
  it('distinguishes an overnight ending from the same time on the start day',()=>{
    expect(clockLabel(start+86_400_000,start)).toBe('09:30 +1d');
    expect(clockLabel(start+86_401_000,start)).toBe('09:30:01 +1d');
  });
});
