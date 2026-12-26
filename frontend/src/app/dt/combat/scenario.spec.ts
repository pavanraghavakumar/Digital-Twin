import { describe, expect, it } from 'vitest';
import { actions, cues, duration, exchange, heightField, moves, opening, position, rounds, scoreLabel, suggestions, turnSummary, units, type State } from './scenario';

describe('3D combat simulation',()=>{
  it('checks all playable paths, exact energy bounds, replay continuity and available advice',()=>{
    const seen=new Set<number>();
    function visit(state:State) {
      const choices=suggestions(state);
      if(state.turn===rounds) {
        expect(choices).toEqual([]);
        expect(()=>exchange(state,'rest')).toThrow();
        seen.add(Math.sign(state.score));
        return;
      }
      expect(choices.length).toBeGreaterThan(0);
      for(const move of actions) {
        if(moves[move].cost>state.blue) {
          expect(()=>exchange(state,move)).toThrow();
          continue;
        }
        const turn=exchange(state,move);
        expect(choices).toContainEqual(turn);
        expect(choices[0]!.after.score).toBeGreaterThanOrEqual(turn.after.score);
        expect(turn.after.blue).toBeGreaterThanOrEqual(0);
        expect(turn.after.red).toBeGreaterThanOrEqual(0);
        expect(Math.max(turn.after.blue,turn.after.red)).toBeLessThanOrEqual(4);
        for(let i=0;i<units.length;i++) {
          const next=turn.after.turn===rounds ? undefined : exchange(turn.after,'rest');
          if(next)expect(position(i,duration,turn)).toEqual(position(i,0,next));
        }
        visit(turn.after);
      }
    }
    visit(opening);
    expect(seen).toEqual(new Set([-1,0,1]));
  });
  it('responds to the last move, the current choice and remaining energy',()=>{
    expect(exchange(opening,'press').response).toBe('press');
    expect(exchange({...opening,last:'press'},'press').response).toBe('hold');
    expect(exchange({...opening,last:'press'},'rest').response).toBe('press');
    expect(exchange({...opening,red:0},'rest').response).toBe('rest');
  });
  it('explains the exact change and the score after each kind of exchange',()=>{
    expect(turnSummary(exchange(opening,'press'))).toBe('No points this turn.');
    expect(turnSummary(exchange(opening,'hold'))).toMatch(/^Blue earned 1 point/);
    expect(turnSummary(exchange(opening,'rest'))).toMatch(/^Red earned 2 points/);
    expect(turnSummary(exchange({...opening,red:0},'press'))).toMatch(/^Blue earned 2 points/);
    expect(turnSummary(exchange({...opening,last:'press'},'press'))).toMatch(/^Red earned 1 point/);
    expect([-3,0,2].map(scoreLabel)).toEqual(['Red +3','Even','Blue +2']);
  });
  it('keeps each effect on its own clock with a fixed endpoint across replay and seeking',()=>{
    const turn=exchange(opening,'press');
    expect(cues(turn,1)).toEqual([]);
    const before=cues(turn,2.35),both=cues(turn,3.25);
    expect(both.map(effect=>effect.red)).toEqual([false,true]);
    expect(before[0]!.to).toEqual(both[0]!.to);
    expect(cues(turn,5).map(effect=>effect.red)).toEqual([true]);
    expect(cues(turn,2.35)).toEqual(before);
    expect(cues(exchange({...opening,red:0},'rest'),3.25)).toEqual([]);
  });
  it('rejects a missing tile, samples the corners and centres the mesh',()=>{
    expect(()=>heightField(new Uint8Array())).toThrow();
    const grid=new Uint8Array(161*161).fill(10);
    grid[0]=20;grid[grid.length-1]=30;
    const height=heightField(grid);
    expect(height(0,0)).toBe(0);
    expect(height(-230,-230)).toBeCloseTo(.4);
    expect(height(230,230)).toBeCloseTo(.8);
  });
});
