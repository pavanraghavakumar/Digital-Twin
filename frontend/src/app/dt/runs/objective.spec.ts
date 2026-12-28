import { describe,expect,it } from 'vitest';
import { ObjectiveOutcomePipe } from './objective';

describe('objective in run history, projection and review',()=>{
  const outcome=new ObjectiveOutcomePipe();
  it('keeps missing evaluations separate from failures',()=>{
    for(const result of [undefined,null]){
      expect(outcome.transform(result)).toBe('Not evaluated');
      expect(outcome.transform(result,true)).toBe('Objective not evaluated');
    }
  });
  it('identifies an evaluated miss',()=>{
    expect(outcome.transform(false)).toBe('Missed');
    expect(outcome.transform(false,true)).toBe('Objective missed');
  });
  it('identifies an evaluated success',()=>{
    expect(outcome.transform(true)).toBe('Met');
    expect(outcome.transform(true,true)).toBe('Objective met');
  });
});
