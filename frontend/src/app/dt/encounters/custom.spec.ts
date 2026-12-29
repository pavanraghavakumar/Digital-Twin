import { describe, expect, it } from 'vitest';
import { battles, pose, seedOf, simulate, snapshot, type Domain, type Kind } from './battles';
import { practiceBattle, practiceIssue, scenario, type Practice } from './custom';
import { picture } from './picture';
import { createSampler, trialStreams, type SampleRequest } from './sampling';
import { replaySample, selectTrial } from './sampling-job';

const brief:Practice={
  name:'Amber Field',setting:'ridge',seconds:71,light:'Dusk',key:'tank',bonus:5,
  chapters:['Line up','Gate opens','Half time','Final score'],
  blue:['tank','tank','transport'],red:['rover','tank','helicopter'],
};
const request=(practice:Practice):SampleRequest=>({
  practice,battleId:practice.setting,orders:[0,1,2,1],locked:[],run:1,trials:1000,
});
const rosters:Record<Domain,Kind[]>={
  Land:['patrol','transport','tank','helicopter','rover'],
  Air:['fighter','interceptor','helicopter','bomber','fighter'],
  Sea:['frigate','cutter','helicopter','carrier','frigate'],
};

describe('exercise practice',()=>{
  it('keeps every supplied environment intact and makes a new playable roster in each one',()=>{
    const before=JSON.stringify(battles);
    for(const b of battles){
      const blue=rosters[b.domain];
      const spec={...brief,setting:b.id,blue,red:[...blue].reverse(),key:blue[0]!};
      const game=practiceBattle(spec);
      expect(scenario(game)).toEqual(spec);
      expect(scenario(b)).toBeUndefined();
      expect(game.domain).toBe(b.domain);
      expect(seedOf(game,1)).not.toBe(seedOf(b,1));
      expect(seedOf(game,1)).not.toBe(seedOf(game,2));
      expect(seedOf(game,1)).toBe(seedOf(practiceBattle({...spec}),1));
      const sim=simulate(game,1,[0,1,2,0]);
      expect(sim.units.map(u=>u.kind)).toEqual([...spec.blue,...spec.red]);
      expect(sim.phases.map(p=>p.name)).toEqual(brief.chapters);
      expect(sim.events.length).toBeGreaterThan(0);
      for(const at of [0,17.75,35.5,53.25,71]){
        const state=snapshot(sim,at);
        expect(picture(sim,at,state.hp).sides.map(s=>s.total)).toEqual([5,5]);
        for(const u of sim.units)expect(Object.values(pose(sim,u,at)).every(Number.isFinite)).toBe(true);
      }
    }
    expect(JSON.stringify(battles)).toBe(before);
  });

  it('rejects unverified specifications and cross-domain substitutions',()=>{
    for(const spec of [null,undefined,{},...[
      {setting:'../site'}, {name:' '},{name:'<img>'},{name:'x'.repeat(61)},{blue:'invalid'},
      {blue:[null,'tank']},{blue:['helicopter','transport']},{blue:['helicopter','helicopter','tank']},
      {blue:['transport','transport','tank']},{blue:['tank']},{red:Array(6).fill('tank')},
      {red:['fighter','carrier']},{key:'rover'},{seconds:59},{seconds:97},{seconds:60.5},{bonus:0},
      {light:'Other'},{chapters:['abc',null,'good','end']},{chapters:['A1','B2',' b2 ','C3']},
    ].map(value=>({...brief,...value}))]){
      expect(practiceIssue(spec as Practice)).not.toBe('');
      expect(()=>practiceBattle(spec as Practice)).toThrow();
    }
    expect(()=>createSampler({...request(brief),battleId:'town'})).toThrow();
    expect(()=>createSampler(request({...brief,bonus:7}))).toThrow();
  });

  it('preserves the full sample across manual trial selection and replays the right scoreboard',()=>{
    const input=request(brief),game=practiceBattle(brief);
    const job=createSampler(input);
    job.step(input.trials);
    const result=job.finish();
    const counts={Blue:0,Red:0,Draw:0};
    for(let n=1;n<=input.trials;n++){
      const streams=trialStreams(result.seed,n,[]);
      const state=snapshot(simulate(game,1,input.orders,streams),brief.seconds);
      counts[state.blue===state.red?'Draw':state.blue>state.red?'Blue':'Red']++;
    }
    expect(result.counts).toEqual(counts);
    for(const n of [1,25,result.chosen,input.trials]){
      const {sample,scene}=selectTrial(game,input,result,n);
      expect(sample.chosen).toBe(n);
      expect(sample.counts).toEqual(counts);
      expect(sample.streams).toEqual(trialStreams(result.seed,n,[]));
      expect(snapshot(scene,brief.seconds)).toMatchObject({blue:sample.blue,red:sample.red});
      if(n===result.chosen)expect(sample).toEqual(result);
    }
    for(const n of [0,1.5,NaN,1001])expect(()=>selectTrial(game,input,result,n)).toThrow();
    expect(()=>replaySample(battles[0]!,input,result)).toThrow();
    expect(()=>replaySample(game,{...input,practice:undefined},result)).toThrow();
    const other=practiceBattle({...brief,bonus:brief.bonus-1});
    expect(()=>replaySample(other,input,result)).toThrow();
  });

  it('locks earlier phases, snapshots mutable requests and cannot silently replace the game with a preset',()=>{
    const game=practiceBattle(brief);
    const practice=scenario(game)!;
    const input={...request(practice),locked:[1,2],trials:80};
    const job=createSampler(input);
    job.step(21);
    practice.blue.pop();
    practice.chapters[0]='Changed';
    job.step(80);
    const sample=job.finish();
    expect(()=>replaySample(game,input,sample)).toThrow();
    const restored={...input,practice:scenario(game)};
    const {scene}=selectTrial(game,restored,sample,39);
    const prior=replaySample(game,restored,sample);
    expect(scene.streams?.slice(0,2)).toEqual(input.locked);
    expect(snapshot(scene,34)).toEqual(snapshot(prior,34));
  });
});
