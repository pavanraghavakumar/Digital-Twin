import { describe, expect, it } from 'vitest';
import { battles, phaseAt, pose, simulate, snapshot, trajectory } from './battles';
import { comparePlans, picture, relief } from './picture';

describe('multi-domain 3D simulations',()=>{
  it('includes eight playable scenarios per domain, distinct titles, objectives and equipment',()=>{
    for(const field of ['id','name','objective'] as const){
      expect(new Set(battles.map(b=>b[field])).size).toBe(24);
    }
    for(const domain of ['Land','Sea','Air']){
      expect(battles.filter(b=>b.domain===domain)).toHaveLength(8);
    }
    for(const b of battles){
      expect(b.blue).toContain(b.key);
      expect(new Set(b.chapters).size).toBe(4);
      expect(relief(b).every(path=>!path.includes('NaN'))).toBe(true);
      const a=simulate(b,1,[0,1,2,1]);
      expect(simulate(b,1,[0,1,2,1])).toEqual(a);
      expect(simulate(b,2,[0,1,2,1]).events).not.toEqual(a.events);
      expect(pose(a,a.units[0]!,0)).not.toEqual(pose(a,a.units[0]!,5));
    }
  });

  it('keeps the same earlier exchanges when the next order changes and forecasts the actual result',()=>{
    for(const b of battles){
      const orders=[0,0,0,0];
      const source=simulate(b,3,orders);
      for(const chapter of [1,2,3]){
        const start=b.seconds*chapter/4, stop=chapter===3?b.seconds:start+b.seconds/4-.00001;
        const alternatives=comparePlans(source,chapter);
        expect(alternatives).toHaveLength(4);
        expect(alternatives.map(a=>a.index).sort()).toEqual([0,1,2,chapter+2]);
        const enabled=alternatives.filter(a=>!a.plan.disabled);
        expect(alternatives[0]!.value).toBe(Math.max(...(enabled.length?enabled:alternatives).map(v=>v.value)));
        for(const option of alternatives){
          const branch=simulate(b,3,orders.map((v,j)=>j===chapter?option.index:v));
          expect(snapshot(branch,start-.01)).toEqual(snapshot(source,start-.01));
          const result=snapshot(branch,stop);
          expect([result.blue,result.red]).toEqual([option.blueScore,option.redScore]);
          expect(result.phase.blue).toBe(option.index);
          expect(phaseAt(b,start)).toBe(chapter);
        }
      }
      expect(comparePlans(source,4)).toEqual([]);
    }
  });

  it('keeps scores, strength and surviving units consistent across all 1,536 branches',()=>{
    for(const b of battles)for(let i=0;i<64;i++){
      const sim=simulate(b,1,[0,i%4,[0,1,2,4][Math.floor(i/4)%4]!,[0,1,2,5][Math.floor(i/16)]!]);
      const state=snapshot(sim,b.seconds);
      const score={Blue:0,Red:0};
      const lost=new Set<number>();
      for(const event of sim.events){
        const a=sim.units[event.source]!,target=sim.units[event.target]!;
        if(a.side===target.side||event.at>=event.end||event.end>b.seconds||lost.has(a.id)||lost.has(target.id)){
          throw new Error('Inconsistent event in '+b.id+' branch '+i);
        }
        if(event.lost)lost.add(target.id);
        if(event.hit)score[a.side]+=event.lost?3:1;
      }
      const survivors=sim.units.filter(u=>u.kind===b.key&&u.side==='Blue'&&!lost.has(u.id)).length;
      expect(state.hp.every((h,j)=>h>=0&&h<=sim.units[j]!.hull&&(h===0)===lost.has(j))).toBe(true);
      expect(state.blue).toBe(score.Blue+survivors*b.bonus);
      expect(state.red).toBe(score.Red);
      expect(state.phase).toEqual(sim.phases[3]);
      expect(state.impacts).toHaveLength(sim.events.length);
    }
  });

  it('uses the same aircraft, ships, ground units and exchange times in the blueprint as the 3D view',()=>{
    for(const b of battles){
      const sim=simulate(b,2,[0,1,2,0]);
      const first=sim.events[0]!;
      for(const t of [0,first.at,(first.at+first.end)/2,first.end,b.seconds/2,b.seconds]){
        const state=snapshot(sim,t),map=picture(sim,t,state.hp);
        for(const v of map.units){
          const p=pose(sim,v.unit,t);
          expect(v.x).toBeCloseTo(180+1.83*p.x-.76*p.z);
          expect(v.y).toBeCloseTo(114+.37*p.x+.93*p.z-.99*p.y);
          expect(v.alive).toBe(t<v.unit.lost);
        }
        if(t>=first.at&&t<=first.end){
          const f=(t-first.at)/(first.end-first.at),pt=trajectory(sim,first,f);
          const head=map.exchanges.find(e=>e.at===first.at)!.head;
          expect(head.x).toBeCloseTo(180+1.83*pt.x-.76*pt.z);
          expect(head.y).toBeCloseTo(114+.37*pt.x+.93*pt.z-.99*pt.y);
        }
        expect(map.sides.reduce((total,s)=>total+s.active,0)).toBe(state.hp.filter(v=>v>0).length);
      }
    }
  });
});
