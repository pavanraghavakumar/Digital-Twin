import { battles, extendedBattle, randomSource, resultOf, seedOf, simulate, validOrder, type Battle } from './battles';
import { practiceBattle, type Practice } from './custom';

export type Outcome='Blue'|'Draw'|'Red';
export interface SampleRequest {
  battleId:Battle['id'];
  extended?:true;
  elimination?:true;
  /** Validated game definition for an exercise. Omitted for library scenes. */
  practice?:Practice;
  run:number;
  orders:number[];
  /** Stream IDs for the chapters that must replay exactly. */
  locked:number[];
  trials:number;
}
export interface SampleResult {
  trials:number;
  seed:number;
  counts:Record<Outcome,number>;
  meanBlue:number;
  meanRed:number;
  /** Nearest-rank 5th and 95th percentiles of final Blue minus Red points. */
  lead90:[number,number];
  /** Wilson interval for the fraction of trials won by Blue, including draws in n. */
  blue95:[number,number];
  /** One-based trial used by the player for the entire timeline. */
  chosen:number;
  streams:number[];
  outcome:Outcome;
  blue:number;
  red:number;
}

// A 32-bit permutation disperses adjacent counters before seeding the game.
// Each unlocked trial/chapter pair gets a distinct stream, independent of job
// chunk size. Reusing the counters across choices keeps comparisons paired.
function mix(value:number){
  value=Math.imul(value^(value>>>16),0x85ebca6b);
  value=Math.imul(value^(value>>>13),0xc2b2ae35);
  return (value^(value>>>16))>>>0;
}

export function trialStreams(seed:number,trial:number,locked:readonly number[]){
  const streams=[...locked];
  const base=mix(seed)+4*(trial-1);
  for(let phase=locked.length;phase<4;phase++){
    streams.push(mix(base+phase+1));
  }
  return streams;
}

function wilson(wins:number,n:number):[number,number] {
  const z=1.959963984540054,p=wins/n;
  const denominator=1+z*z/n;
  const centre=(p+z*z/(2*n))/denominator;
  const radius=z*Math.sqrt((p*(1-p)+z*z/(4*n))/n)/denominator;
  return [wins===0?0:centre-radius,wins===n?1:centre+radius];
}

const uint32=(value:number)=>Number.isInteger(value)&&value>=0&&value<=0xffffffff;

/** Evaluate only the local fictional game's score rules. Jobs retain a margin per
 * trial, never thousands of event histories or any exercise data. */
export function createSampler(request:SampleRequest){
  const base=request?.practice===undefined ?
    battles.find(b=>b.id===request?.battleId) : practiceBattle(request.practice);
  if(!base||base.id!==request.battleId)throw new RangeError('Choose a listed practice scenario.');
  if(request.extended!==undefined&&request.extended!==true)throw new RangeError('Invalid practice length.');
  if(request.elimination!==undefined&&request.elimination!==true)throw new RangeError('Invalid finish rule.');
  const timed=request.extended?extendedBattle(base):base;
  const battle:Battle=request.elimination?{...timed,elimination:true}:timed;
  const {run,trials}=request;
  if(!uint32(run)||run===0)throw new RangeError('Invalid practice variation.');
  if(!Number.isInteger(trials)||trials<1||trials>10000)throw new RangeError('Choose 1 to 10,000 trials.');
  if(!Array.isArray(request.orders)||request.orders.length!==4 ||
    !Array.isArray(request.locked)||request.locked.length>3)throw new RangeError('Invalid chapter count.');
  // Copy before validation so caller edits cannot change an in-flight job.
  const orders=[...request.orders],locked=[...request.locked];
  if(!orders.every(validOrder)||!locked.every(uint32))
    throw new RangeError('Invalid chapter choice or replay stream.');
  const seed=seedOf(battle,run);
  const counts:Record<Outcome,number>={Blue:0,Draw:0,Red:0};
  const margins=new Int32Array(trials);
  // An eliminated team may have scored more hits. Keep the actual winner
  // separate from the score distribution when choosing a representative trial.
  const outcomes:Outcome[]=[];
  let completed=0,blueTotal=0,redTotal=0;
  const score=(streams:number[])=>resultOf(simulate(battle,run,orders,streams));
  return {
    step(limit:number):number {
      if(!Number.isSafeInteger(limit)||limit<1)throw new RangeError('Choose a positive trial step.');
      const stop=Math.min(completed+limit,trials);
      while(completed<stop){
        const {blue,red,outcome}=score(trialStreams(seed,completed+1,locked));
        blueTotal+=blue;
        redTotal+=red;
        counts[outcome]++;
        outcomes.push(outcome);
        margins[completed++]=blue-red;
      }
      return completed;
    },
    finish():SampleResult {
      if(completed!==trials)throw new Error('The practice sample is incomplete.');
      const sorted=margins.slice().sort();
      // Counter zero is reserved for the outcome draw. Pick a class by its
      // empirical frequency and a real trial at the class's lower median lead.
      const random=randomSource(mix(mix(seed)));
      const draw=Math.floor(random()*trials);
      const outcome:Outcome=draw<counts.Blue?'Blue':draw<counts.Blue+counts.Draw?'Draw':'Red';
      const candidates=margins.filter((_,i)=>outcomes[i]===outcome).sort();
      const median=candidates[Math.floor((candidates.length-1)/2)]!;
      let chosen=0,ties=0;
      for(let i=0;i<trials;i++){
        if(outcomes[i]!==outcome||margins[i]!==median)continue;
        ties++;
        if(random()<1/ties)chosen=i+1;
      }
      const streams=trialStreams(seed,chosen,locked);
      const {blue,red}=score(streams);
      return {trials,seed,counts:{...counts},meanBlue:blueTotal/trials,meanRed:redTotal/trials,
        lead90:[sorted[Math.ceil(trials*.05)-1]!,sorted[Math.ceil(trials*.95)-1]!],
        blue95:wilson(counts.Blue,trials),chosen,streams,outcome,blue,red};
    },
  };
}
