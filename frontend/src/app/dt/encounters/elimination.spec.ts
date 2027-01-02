import {describe, expect, it} from 'vitest';
import {battles, durationOf, extendedBattle, resultOf, shipCue, simulate, snapshot} from './battles';
import {createSampler} from './sampling';

describe('Last team active',()=>{
  const orders=[0,0,0,0];
  it('keeps playing after the first loss in all standard and extended scenes',()=>{
    for(const source of battles)for(const base of [source,extendedBattle(source)]){
      const scene=simulate({...base,elimination:true},1,orders);
      const final=scene.events.at(-1)!;
      const duration=durationOf(scene);
      expect(scene.events.find(e=>e.lost)!.end).toBeLessThan(final.end);
      expect(duration).toBeGreaterThan(base.seconds);
      expect(duration).toBeGreaterThan(final.end);
      expect(scene.events.every(e=>{
        const shooter=scene.units[e.source]!,target=scene.units[e.target]!;
        return shooter.lost>e.at&&target.lost>=e.end&&shooter.side!==target.side&&
          !['carrier','bomber','transport'].includes(shooter.kind);
      })).toBe(true);
      const alive=(time:number)=>{
        const {hp}=snapshot(scene,time);
        return new Set(scene.units.filter(u=>hp[u.id]!>0).map(u=>u.side));
      };
      expect(alive(final.end-.001).size).toBe(2);
      expect(alive(duration)).toEqual(new Set([resultOf(scene).outcome]));
    }
  });
  it('gives the win to the surviving team even when it has fewer points',()=>{
    const battle={...battles.find(b=>b.id==='ridge')!,elimination:true as const};
    const {blue,red,outcome}=resultOf(simulate(battle,1,orders));
    expect(blue).toBeGreaterThan(red);
    expect(outcome).toBe('Red');
  });
  it('replays the selected trial and its outcome from the same streams',()=>{
    const battle={...battles.find(b=>b.id==='strait')!,elimination:true as const};
    const sample=createSampler({battleId:battle.id,elimination:true,run:1,orders,locked:[],trials:1000});
    sample.step(1000);
    const result=sample.finish();
    const sim=simulate(battle,1,orders,result.streams);
    expect(result.counts.Draw).toBe(0);
    expect(result).toMatchObject(resultOf(sim));
    const cue=shipCue(sim,0)!;
    expect(['frigate','cutter']).toContain(sim.units[cue.source]!.kind);
    expect(shipCue(sim,durationOf(sim))).toBe(cue);
  });
});
