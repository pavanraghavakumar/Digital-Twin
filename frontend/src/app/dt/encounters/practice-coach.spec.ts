import { describe, expect, it } from 'vitest';
import { battles, chapterMoves, durationOf, extendedBattle, resultOf, seedOf, simulate, snapshot, type Battle } from './battles';
import { practiceBattle } from './custom';
import { compareGameOdds, gameChoices, type GameOption } from './practice-coach';
import { practiceDebrief } from './picture';
import { createSampler, trialStreams } from './sampling';

const custom=practiceBattle({
  name:'Test crossing',setting:'harbour',light:'Day',seconds:65,key:'cutter',bonus:2,
  blue:['cutter','frigate'],red:['cutter','frigate'],chapters:['Start','Second','Third','Final'],
});
function scene(battle:Battle,run=1){
  const b:Battle={...battle,elimination:true};
  return simulate(b,run,[0,1,2,5],trialStreams(seedOf(b,run),79,[]));
}

describe('local practice coach',()=>{
  it('keeps the observed game and matches exact replay results for every available option',()=>{
    expect(()=>extendedBattle(custom)).toThrow('Exercise practice uses its saved duration');
    for(const battle of [...battles,extendedBattle(battles[0]!),custom]){
      const sim=scene(battle),before=JSON.stringify(sim);
      for(const phase of [1,2,3]){
        const choices=gameChoices(sim,phase,11);
        const stop=phase*battle.seconds/4-.001;
        expect(choices.map(c=>c.index)).toEqual(chapterMoves(sim,phase).filter(m=>!m.disabled).map(m=>m.index));
        for(const {request,index} of choices){
          expect(request.locked).toEqual(sim.streams!.slice(0,phase));
          expect(request.orders).toEqual(sim.phases.map((p,i)=>i===phase?index:p.blue));
          const job=createSampler(request);
          job.step(5);job.step(6);
          const sample=job.finish();
          let wins=0,blue=0,red=0;
          for(let i=1;i<=11;i++){
            const branch=simulate(sim.battle,sim.run,request.orders,trialStreams(seedOf(sim.battle,sim.run),i,request.locked));
            if(i===1)expect(snapshot(branch,stop)).toEqual(snapshot(sim,stop));
            const final=resultOf(branch);
            if(final.outcome==='Blue')wins++;
            blue+=final.blue;red+=final.red;
          }
          expect(sample.counts.Blue).toBe(wins);
          expect(sample.meanBlue).toBe(blue/11);
          expect(sample.meanRed).toBe(red/11);
        }
      }
      expect(JSON.stringify(sim)).toBe(before);
    }
  });

  it('uses wins rather than points, discloses close results and allows ties',()=>{
    const option=(index:number,wins:number):GameOption=>({
      index,trials:100,counts:{Blue:wins,Red:100-wins,Draw:0},meanBlue:100-wins,meanRed:15,
      blue95:[wins/100-.1,wins/100+.1],
    });
    const result=compareGameOdds([option(1,48),option(2,54)]);
    expect(result.pick).toBe(2);
    expect(result.reason).toContain('6.0 percentage points');
    expect(result.close).toBe(true);
    expect(compareGameOdds([option(1,50),option(0,50)]).pick).toBeNull();
    expect(compareGameOdds([option(1,70),option(0,30)]).close).toBe(false);
    expect(compareGameOdds([option(2,37)]).reason).toContain('Only one');
    const sim=scene(custom);
    expect(gameChoices({...sim,streams:undefined},1,20)).toEqual([]);
    for(const phase of [0,.5,4])expect(gameChoices(sim,phase,20)).toEqual([]);
  });

  it('reconciles per-period points, objective bonus and surviving team for each replay',()=>{
    let overtime=false,bonus=false;
    for(const battle of [...battles,custom]){
      for(const run of [1,2,3]){
        const sim=scene(battle,run),report=practiceDebrief(sim),final=resultOf(sim);
        expect(report.rows.reduce((sum,row)=>sum+row.blue,report.bonus)).toBe(final.blue);
        expect(report.rows.reduce((sum,row)=>sum+row.red,0)).toBe(final.red);
        expect(report.rows.at(-1)!.active).toBe(report.blue.active);
        expect(report[final.outcome==='Blue'?'red':'blue'].active).toBe(0);
        expect(report.rows.every(row=>row.at<durationOf(sim)&&row.blue>=0&&row.red>=0)).toBe(true);
        if(report.bonus)bonus=true;
        if(sim.events.some(evt=>evt.at>=battle.seconds)){
          expect(report.rows.at(-1)!.name).toBe('Overtime');overtime=true;
        }
      }
    }
    expect(overtime&&bonus).toBe(true);
  });
});
