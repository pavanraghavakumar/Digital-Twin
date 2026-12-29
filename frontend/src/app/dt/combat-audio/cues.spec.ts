import { describe, it, expect } from 'vitest';
import { battles, simulate } from '../encounters/battles';
import { exchange, opening } from '../combat/scenario';
import { battleCues, crossed, turnCues } from './cues';

describe('Practice sound clock',()=>{
  it('matches the selected trial without changing a score, hit or position',()=>{
    for(const board of battles){
      const scene=simulate(board,1,[0,1,0,2],[25,36,44,3]);
      const original=structuredClone(scene);
      const cues=battleCues(scene);
      expect(cues.map(c=>c.at)).toEqual(cues.map(c=>c.at).sort((a,b)=>a-b));
      expect(cues.every(c=>c.at>=0&&c.at<board.seconds)).toBe(true);
      for(const ev of scene.events){
        expect(cues.some(c=>c.at===ev.at)).toBe(true);
        if(ev.hit)expect(cues.some(c=>c.at===ev.end&&c.clip===(ev.lost?'blast':'hit'))).toBe(true);
        if(!ev.hit)expect(cues.some(c=>c.at===ev.end&&c.clip==='hit')).toBe(false);
      }
      expect(scene).toEqual(original);
    }
  });
  it('ignores repeats, jumps and backwards seeks, and replays only newly crossed events',()=>{
    const cues=turnCues(exchange(opening,'press'));
    expect(crossed(cues,1.3,1.45,1)).toHaveLength(1);
    expect(crossed(cues,1.45,1.45,1)).toEqual([]);
    expect(crossed(cues,0,3,4)).toEqual([]);
    expect(crossed(cues,2.5,0,1)).toEqual([]);
    expect(crossed(cues,1.45,2.01,2).map(c=>c.clip)).toEqual(['blast']);
    expect(crossed(cues,0,2,0)).toEqual([]);
  });
  it('keeps the sound timing tied to the side that advances in six-turn practice',()=>{
    const events=turnCues(exchange(opening,'hold'));
    expect(events.map(c=>c.clip)).toEqual(['cannon','blast']);
    expect(events[0]?.at).toBe(3.15);
    expect(events[0]?.pan).toBeGreaterThan(0);
  });
});
