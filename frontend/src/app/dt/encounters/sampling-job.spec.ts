import { afterEach, describe, expect, it, vi } from 'vitest';
import { battles, snapshot } from './battles';
import { createSampler, type SampleRequest } from './sampling';
import { replaySample, sampleScene } from './sampling-job';
import { practiceBattle, scenario } from './custom';

const battle=battles[0]!;
const input:SampleRequest={battleId:battle.id,run:3,orders:[0,1,0,2],locked:[],trials:125};
function sample(){
  const job=createSampler(input);
  job.step(input.trials);
  return job.finish();
}
class ControlledWorker{
  static instance:ControlledWorker;
  constructor(){ControlledWorker.instance=this;}
  terminate=vi.fn();
  postMessage=vi.fn();
  onmessage?:(event:{data:unknown})=>void;
  onmessageerror?:()=>void;
}

describe('practice calculation lifecycle',()=>{
  afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();});
  it('fails closed when the score, trial streams, interval or frequencies do not reconcile',()=>{
    const actual=sample();
    const scene=replaySample(battle,input,actual);
    expect(snapshot(scene,battle.seconds).blue).toBe(actual.blue);
    for(const change of [
      {chosen:0},{trials:actual.trials-1},{blue:actual.blue+1},{seed:actual.seed+1},
      {streams:[0,0,0,0]},{counts:{...actual.counts,Blue:actual.counts.Blue+1}},
      {blue95:[.8,.1] as [number,number]},{lead90:[NaN,1] as [number,number]},
    ])expect(()=>replaySample(battle,input,{...actual,...change})).toThrow();
  });
  it('ignores messages from a closed player and never publishes a partial result',()=>{
    vi.useFakeTimers();
    vi.stubGlobal('Worker',ControlledWorker);
    const events={progress:vi.fn(),done:vi.fn(),failed:vi.fn()};
    const stop=sampleScene(battle,input,events);
    const worker=ControlledWorker.instance;
    worker.onmessage!({data:{completed:100}});
    expect(events.progress).toHaveBeenLastCalledWith(100,'worker');
    stop();
    worker.onmessage!({data:{completed:125,result:sample()}});
    worker.onmessageerror!();
    vi.runAllTimers();
    expect(worker.terminate).toHaveBeenCalledOnce();
    expect(events.done).not.toHaveBeenCalled();
    expect(events.failed).not.toHaveBeenCalled();
  });
  it('samples the exercise definition in the worker and reproduces it through a local restart',()=>{
    vi.useFakeTimers();
    vi.stubGlobal('Worker',ControlledWorker);
    const custom=practiceBattle({
      name:'Lantern guard',setting:'harbour',light:'Dusk',seconds:84,bonus:2,key:'frigate',
      blue:['frigate','cutter','frigate'],red:['frigate','cutter'],chapters:['Start','Sail','Fog','Finish'],
    });
    const practice=scenario(custom)!;
    const request={...input,practice,battleId:custom.id};
    const events={progress:vi.fn(),done:vi.fn(),failed:vi.fn()};
    sampleScene(custom,request,events);
    const worker=ControlledWorker.instance;
    const posted=worker.postMessage.mock.calls[0]![0] as SampleRequest;
    expect(posted.practice).toEqual(practice);
    const sampling=createSampler(posted);
    sampling.step(request.trials);
    const result=sampling.finish();
    worker.onmessage!({data:{completed:request.trials,result}});
    expect(events.done).toHaveBeenCalledWith(result,replaySample(custom,posted,result));
    sampleScene(custom,request,events);
    practice.blue.pop();
    ControlledWorker.instance.onmessageerror!();
    vi.runAllTimers();
    expect(events.done).toHaveBeenCalledTimes(2);
    expect(events.done.mock.calls[1]).toEqual(events.done.mock.calls[0]);
    expect(events.failed).not.toHaveBeenCalled();
  });
  it('restarts the same job locally if a worker stops responding, once only',()=>{
    vi.useFakeTimers();
    vi.stubGlobal('Worker',ControlledWorker);
    const events={progress:vi.fn(),done:vi.fn(),failed:vi.fn()};
    const request={...input,orders:[...input.orders]};
    sampleScene(battle,request,events);
    request.orders[0]=2;
    vi.advanceTimersByTime(10000);
    const worker=ControlledWorker.instance;
    worker.onmessage!({data:{completed:125,result:sample()}});
    vi.runAllTimers();
    expect(events.progress).toHaveBeenCalledWith(0,'local');
    expect(events.done).toHaveBeenCalledOnce();
    expect(events.done.mock.calls[0]![0]).toEqual(sample());
    expect(worker.terminate).toHaveBeenCalledOnce();
    expect(events.failed).not.toHaveBeenCalled();
  });
  it('discards inconsistent worker output and can cancel a local calculation',()=>{
    vi.useFakeTimers();
    vi.stubGlobal('Worker',ControlledWorker);
    const events={progress:vi.fn(),done:vi.fn(),failed:vi.fn()};
    sampleScene(battle,input,events);
    ControlledWorker.instance.onmessage!({data:{completed:125,result:{...sample(),red:-1}}});
    expect(events.failed).toHaveBeenCalledOnce();
    vi.stubGlobal('Worker',undefined);
    const stop=sampleScene(battle,input,events);
    vi.advanceTimersToNextTimer();
    expect(events.progress).toHaveBeenLastCalledWith(32,'local');
    stop();
    vi.runAllTimers();
    expect(events.done).not.toHaveBeenCalled();
    expect(events.failed).toHaveBeenCalledOnce();
  });
});
