import { chapterMoves, plans, type Simulation } from './battles';
import { scenario } from './custom';
import { sampleScene } from './sampling-job';
import type { SampleRequest, SampleResult } from './sampling';

type Score=Pick<SampleResult,'counts'|'trials'|'blue95'|'meanBlue'|'meanRed'>;
export type GameOption=Score & {index:number};

export function compareGameOdds(scores:GameOption[]){
  if(!scores.length)throw new RangeError('No playable move.');
  const rows=scores.map(s=>({...s,name:plans[s.index]!.name,rate:s.counts.Blue/s.trials}))
    .sort((a,b)=>b.rate-a.rate||a.index-b.index);
  const [first,second]=rows;
  const top=first!;
  const tied=rows.filter(row=>row.counts.Blue===top.counts.Blue);
  const gap=second?(top.rate-second.rate)*100:0;
  const close=!!second&&top.blue95[0]<=second.blue95[1];
  const reason=!second?'Only one move is available.':
    tied.length>1?tied.map(row=>row.name).join(' / ')+' tied for the most Blue wins.':
    top.name+' led '+second.name+' by '+gap.toFixed(1)+' percentage points.'+
    (close?' The sampling ranges overlap, so the ranking could change.':'');
  return {rows,byMove:new Map(rows.map(row=>[row.index,row])),top,
    pick:tied.length===1?top.index:null,reason,close};
}

export type Forecast=ReturnType<typeof compareGameOdds>;
export type CoachState={status:'working';completed:number;total:number}|
  {status:'ready';forecast:Forecast}|{status:'failed'};

// Compare just the buttons in this local game. Every candidate has the exact
// replay prefix and the same numbered trials afterwards, including overtime.
// Neither the sampled replay nor the user's moves are changed by this job.
export function gameChoices(sim:Simulation,phase:number,trials:number){
  const {battle,streams,run}=sim;
  if(!streams||streams.length!==4||!battle.elimination||!Number.isInteger(phase)||phase<1||phase>3)return [];
  const practice=scenario(battle);
  return chapterMoves(sim,phase).filter(move=>!move.disabled).map(({index})=>{
    const request:SampleRequest={
      battleId:battle.id,elimination:true,run,trials,locked:streams.slice(0,phase),
      orders:sim.phases.map((p,i)=>i===phase?index:p.blue),
      ...(battle.extended?{extended:true}:{}),...(practice?{practice}:{}),
    };
    return {index,request};
  });
}

// One verified local job at a time. Yield the initial paint to the choice
// controls, and cancel unfinished work on seek, replay, or a new choice.
export function forecastGame(sim:Simulation,phase:number,sample:SampleResult,locked:number,
  publish:(state:CoachState)=>void){
  const choices=gameChoices(sim,phase,sample.trials);
  const scores:GameOption[]=[];
  let next=0,closed=false,stop:(()=>void)|undefined;
  const fail=()=>{
    if(!closed)publish({status:'failed'});
    closed=true;
  };
  const advance=()=>{
    if(closed)return;
    const option=choices[next++];
    if(!option){
      if(!scores.length){fail();return;}
      closed=true;
      publish({status:'ready',forecast:compareGameOdds(scores)});
      return;
    }
    const {index,request}=option;
    const done=({counts,trials,blue95,meanBlue,meanRed}:SampleResult)=>{
      if(closed)return;
      scores.push({index,counts,trials,blue95,meanBlue,meanRed});
      advance();
    };
    // A previous selection can already have sampled this exact branch.
    if(locked===phase&&index===sim.phases[phase]!.blue){done(sample);return;}
    publish({status:'working',completed:scores.length,total:choices.length});
    stop=sampleScene(sim.battle,request,{progress:()=>{},done,failed:fail});
  };
  const timer=setTimeout(advance,0);
  return ()=>{closed=true;clearTimeout(timer);stop?.();};
}
