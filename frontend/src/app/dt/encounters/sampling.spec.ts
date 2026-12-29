import { describe, expect, it } from 'vitest';
import { battles, extendedBattle, pose, seedOf, simulate, snapshot } from './battles';
import { replaySample } from './sampling-job';
import { comparePlans, picture } from './picture';
import { createSampler, trialStreams, type SampleRequest } from './sampling';

const request=(overrides:Partial<SampleRequest>={}):SampleRequest=>({
  battleId:'ridge',run:1,orders:[0,1,2,1],locked:[],trials:128,...overrides,
});
function sample(input:SampleRequest,limit=10000){
  const sampler=createSampler(input);
  while(sampler.step(limit)<input.trials){ /* consume bounded chunks */ }
  return sampler.finish();
}

describe('fictional practice Monte Carlo',()=>{
  it.each(battles)('$id has a separate, reproducible full-speed extended cut',b=>{
    const long=extendedBattle(b),input=request({battleId:b.id,trials:37,extended:true});
    const result=sample(input,7),scene=replaySample(long,input,result);
    const standard=simulate(b,input.run,input.orders);
    expect(long.seconds).toBe(b.seconds*2);
    expect(seedOf(long,1)).not.toBe(seedOf(b,1));
    expect(sample(input,37)).toEqual(result);
    expect(()=>replaySample(b,input,result)).toThrow();
    expect(scene.phases.map(p=>p.at)).toEqual([0,b.seconds/2,b.seconds,b.seconds*1.5]);
    expect(scene.events.length).toBeGreaterThan(standard.events.length);
    expect(scene.events.at(-1)!.end).toBeGreaterThan(b.seconds);
    expect(scene.events.at(-1)!.end).toBeLessThan(long.seconds);
    const changed=simulate(long,scene.run,[0,1,2,0],result.streams);
    expect(changed.events.filter(e=>e.at<long.seconds*.75)).toEqual(scene.events.filter(e=>e.at<long.seconds*.75));
  });
  it('reconciles every scenario against separately replayed trials, including ties and the objective bonus',()=>{
    for(const b of battles){
      const input=request({battleId:b.id,trials:37});
      const result=sample(input,7);
      expect(result.seed).toBe(seedOf(b,input.run));
      const trials=Array.from({length:input.trials},(_,i)=>{
        const streams=trialStreams(result.seed,i+1,[]);
        const sim=simulate(b,input.run,input.orders,streams);
        const {blue,red}=snapshot(sim,b.seconds);
        return {blue,red,margin:blue-red,outcome:blue===red?'Draw':blue>red?'Blue':'Red',streams};
      });
      for(const side of ['Blue','Draw','Red'] as const){
        expect(result.counts[side]).toBe(trials.filter(t=>t.outcome===side).length);
      }
      expect(result.meanBlue).toBe(trials.reduce((n,t)=>n+t.blue,0)/37);
      expect(result.meanRed).toBe(trials.reduce((n,t)=>n+t.red,0)/37);
      const ordered=trials.map(t=>t.margin).sort((a,b)=>a-b);
      expect(result.lead90).toEqual([ordered[1],ordered[35]]);
      expect(result.blue95[0]).toBeLessThanOrEqual(result.counts.Blue/37);
      expect(result.blue95[1]).toBeGreaterThanOrEqual(result.counts.Blue/37);
      const chosen=trials[result.chosen-1]!;
      expect([chosen.blue,chosen.red,chosen.outcome,chosen.streams])
        .toEqual([result.blue,result.red,result.outcome,result.streams]);
      const group=trials.filter(t=>t.outcome===result.outcome).map(t=>t.margin).sort((a,b)=>a-b);
      expect(chosen.margin).toBe(group[Math.floor((group.length-1)/2)]);
    }
  });

  it('repeats across chunk sizes, samples minority outcomes and preserves the selected score',()=>{
    const input=request({orders:[0,0,0,0],trials:1000});
    const result=sample(input);
    expect(sample(input,13)).toEqual(result);
    expect(result).toMatchObject({counts:{Blue:976,Draw:7,Red:17},meanBlue:25.505,meanRed:11.524,
      lead90:[3,23],chosen:664,blue:28,red:13,outcome:'Blue'});
    expect(result.blue95[0]).toBeCloseTo(.9645370944,9);
    expect(result.blue95[1]).toBeCloseTo(.9838198315,9);
    const variations=[1,2,4].map(run=>sample(request({battleId:'canyon',run})));
    expect(variations.map(v=>v.outcome)).toEqual(['Red','Draw','Blue']);
    expect(variations[0]!.counts.Red).toBeLessThan(variations[0]!.counts.Blue);
    expect(variations[1]!.blue).toBe(variations[1]!.red);
    expect(new Set(variations.map(v=>v.seed)).size).toBe(3);
    expect(sample(request({trials:1000})).counts).not.toEqual(result.counts);
  });

  it('leaves completed chapters, sprite positions, map and earlier scores intact when a choice changes',()=>{
    for(const b of battles){
      const input=request({battleId:b.id,trials:19});
      const first=sample(input);
      const previous=simulate(b,input.run,input.orders,first.streams);
      for(const phase of [1,2,3]){
        const locked=first.streams.slice(0,phase);
        const orders=input.orders.map((v,i)=>i===phase?(v+1)%3:v);
        const changed=sample({...input,orders,locked});
        expect(changed.streams.slice(0,phase)).toEqual(locked);
        const replay=simulate(b,input.run,orders,changed.streams);
        const stop=phase*b.seconds/4-.001;
        const prior=snapshot(previous,stop),actual=snapshot(replay,stop);
        expect(actual).toEqual(prior);
        expect(picture(replay,stop,actual.hp).sides).toEqual(picture(previous,stop,prior.hp).sides);
        expect(replay.units.map(u=>pose(replay,u,stop))).toEqual(previous.units.map(u=>pose(previous,u,stop)));
        const preview=comparePlans(replay,phase).find(v=>v.index===orders[phase])!;
        const end=phase===3?b.seconds:b.seconds*(phase+1)/4-.001;
        const state=snapshot(replay,end);
        expect([preview.blueScore,preview.redScore]).toEqual([state.blue,state.red]);
      }
    }
  });

  it('preserves the legacy timeline and positions with cloned scenarios and matching stream IDs',()=>{
    for(const b of battles){
      const orders=[0,1,0,2],legacy=simulate(b,7,orders);
      const copy=simulate({...b},7,orders,[7,7,7,7]);
      expect(legacy.streams).toBeUndefined();
      expect(copy.events).toEqual(legacy.events);
      expect(copy.phases).toEqual(legacy.phases);
      expect(copy.units.map(u=>pose(copy,u,8))).toEqual(legacy.units.map(u=>pose(legacy,u,8)));
    }
  });

  it('preserves a frozen request, never publishes partial results and bounds each step',()=>{
    const input=request({locked:[0,4294967295],trials:21});
    const original=sample(input);
    const job=createSampler(input);
    expect(job.step(3)).toBe(3);
    input.orders[1]=0;input.locked[0]=120;input.trials=1;input.run=5;
    expect(()=>job.finish()).toThrow(/incomplete/);
    expect(job.step(1)).toBe(4);
    expect(job.step(50)).toBe(21);
    expect(job.step(1)).toBe(21);
    const result=job.finish();
    expect(result).toEqual(original);
    result.counts.Blue=88;result.streams[0]=3;
    expect(job.finish()).toEqual(original);
  });

  it('uses distinct streams through the maximum trial count and handles a single outcome',()=>{
    const ids=new Set<number>();
    for(let i=1;i<=10000;i++)for(const s of trialStreams(0xffffffff,i,[]))ids.add(s);
    expect(ids.size).toBe(40000);
    expect(()=>createSampler(request({trials:10000}))).not.toThrow();
    for(const b of battles){
      const result=sample(request({trials:1,battleId:b.id}));
      expect(result.chosen).toBe(1);
      expect(result.counts[result.outcome]).toBe(1);
      expect(result.lead90).toEqual([result.blue-result.red,result.blue-result.red]);
      if(result.counts.Blue)expect(result.blue95).toEqual([expect.closeTo(.20654931,7),1]);
      else expect(result.blue95).toEqual([0,expect.closeTo(.79345069,7)]);
    }
  });

  it('rejects unknown scenarios, malformed counters, orders, locks and chunk lengths',()=>{
    for(const change of [
      {battleId:'missing'},{run:-1},{run:0},{run:4294967296},{run:1.5},{run:NaN},
      {trials:0},{trials:10001},{trials:4.9},{trials:Infinity},{trials:'100'},
      {orders:[0,0]},{orders:[3,0,0,0]},{orders:[0,0,0,.5]},{orders:new Array(4)},
      {locked:[0,1,2,3]},{locked:[-1]},{locked:[NaN]},{locked:[4294967296]},{locked:null},
    ])expect(()=>createSampler({...request(),...change} as SampleRequest)).toThrow(RangeError);
    const job=createSampler(request());
    for(const step of [0,-1,4.3,NaN,Infinity])expect(()=>job.step(step)).toThrow(RangeError);
  });
});
