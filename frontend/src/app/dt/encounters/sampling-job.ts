import { simulate, snapshot, seedOf, type Battle, type Simulation } from './battles';
import { copyPractice, scenario } from './custom';
import { createSampler, trialStreams, type SampleRequest, type SampleResult } from './sampling';

export type SampleEngine='worker'|'local';
interface Callbacks {
  progress:(completed:number,engine:SampleEngine)=>void;
  done:(result:SampleResult,scene:Simulation)=>void;
  failed:()=>void;
}

// A sample must replay from the request. Never display a distribution alongside
// an unrelated scene, or replace a failed calculation with a scripted result.
export function replaySample(battle:Battle,request:SampleRequest,result:SampleResult){
  const {counts,streams,chosen,seed,trials}=result;
  const expected=trialStreams(seed,chosen,request.locked);
  const validCounts=[counts.Blue,counts.Red,counts.Draw].every(n=>Number.isInteger(n)&&n>=0);
  if(request.battleId!==battle.id || request.extended!==battle.extended || seed!==seedOf(battle,request.run) ||
    JSON.stringify(scenario(battle))!==JSON.stringify(request.practice===undefined?undefined:copyPractice(request.practice)) ||
    trials!==request.trials || !Number.isInteger(chosen) || chosen<1 || chosen>trials ||
    !validCounts || counts.Blue+counts.Red+counts.Draw!==trials || !counts[result.outcome] ||
    streams.length!==4 || !expected.every((s,i)=>s===streams[i]) ||
    ![result.meanBlue,result.meanRed,...result.blue95,...result.lead90].every(Number.isFinite) ||
    result.blue95.length!==2 || result.lead90.length!==2 || result.blue95[0]<0 ||
    result.blue95[1]>1 || result.blue95[0]>result.blue95[1] || result.lead90[0]>result.lead90[1])
    throw new Error('Inconsistent sample.');
  const scene=simulate(battle,request.run,request.orders,streams);
  const final=snapshot(scene,battle.seconds);
  const winner=final.blue===final.red?'Draw':final.blue>final.red?'Blue':'Red';
  if(winner!==result.outcome || final.blue!==result.blue || final.red!==result.red)
    throw new Error('The sampled game could not be reproduced.');
  return scene;
}

/** Resolve an explicit one-based sample from the exact original stream range.
 * A trial switch is a replay, so it must never reroll earlier locked phases. */
export function selectTrial(battle:Battle,request:SampleRequest,result:SampleResult,chosen:number){
  if(!Number.isInteger(chosen)||chosen<1||chosen>request.trials)throw new RangeError('Invalid trial.');
  const streams=trialStreams(result.seed,chosen,request.locked);
  const {blue,red}=snapshot(simulate(battle,request.run,request.orders,streams),battle.seconds);
  const sample:SampleResult={...result,chosen,streams,blue,red,outcome:blue===red?'Draw':blue>red?'Blue':'Red'};
  return {sample,scene:replaySample(battle,request,sample)};
}

/** One cancellable job per player. If a local worker cannot load, restart the
 * identical calculation in small, yielding batches on the browser thread. */
export function sampleScene(battle:Battle,input:SampleRequest,callbacks:Callbacks){
  const request={...input,orders:[...input.orders],locked:[...input.locked],
    ...(input.practice!==undefined?{practice:copyPractice(input.practice)}:{})};
  let active=true,local=false;
  let worker:Worker|undefined;
  let timer:ReturnType<typeof setTimeout>|undefined;
  const stopWorker=()=>{
    clearTimeout(timer);
    worker?.terminate();
    worker=undefined;
  };
  const cancel=()=>{active=false;stopWorker();};
  const fail=()=>{if(active){cancel();callbacks.failed();}};
  const complete=(result:SampleResult)=>{
    if(!active)return;
    let scene:Simulation;
    try{scene=replaySample(battle,request,result);}
    catch{fail();return;}
    cancel();
    callbacks.done(result,scene);
  };
  const fallback=()=>{
    if(!active||local)return;
    stopWorker();
    local=true;
    callbacks.progress(0,'local');
    let sampler:ReturnType<typeof createSampler>;
    const batch=()=>{
      if(!active)return;
      try{
        sampler??=createSampler(request);
        const n=sampler.step(32);
        if(n===request.trials){complete(sampler.finish());return;}
        callbacks.progress(n,'local');
        timer=setTimeout(batch,0);
      }catch{fail();}
    };
    timer=setTimeout(batch,0);
  };
  callbacks.progress(0,'worker');
  try{
    worker=new Worker(new URL('./sampling.worker',import.meta.url),{type:'module'});
    worker.onerror=event=>{event.preventDefault();fallback();};
    worker.onmessageerror=fallback;
    worker.onmessage=({data}:MessageEvent<{completed:number;result?:SampleResult}>)=>{
      if(!active||local)return;
      clearTimeout(timer);
      if(!data || !Number.isInteger(data.completed) || data.completed<1 || data.completed>request.trials){
        fail();return;
      }
      if(data.completed===request.trials){
        if(!data.result){fail();return;}
        complete(data.result);return;
      }
      callbacks.progress(data.completed,'worker');
      timer=setTimeout(fallback,10000);
    };
    timer=setTimeout(fallback,10000);
    worker.postMessage(request);
  }catch{fallback();}
  return cancel;
}
