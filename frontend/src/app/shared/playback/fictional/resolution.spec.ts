import {describe,expect,it} from 'vitest';
import {StoryResolution} from './resolution';

describe('story rendering under load',()=>{
  function sequence(width=1000,height=500,ratio=1){
    const resolution=new StoryResolution();
    let now=0;
    return (interval:number,frames=1,playing=true)=>{
      let scale=0;
      for(let i=0;i<frames;i++){
        now+=interval;
        scale=resolution.sample(now,playing,width,height,ratio);
      }
      return scale;
    };
  }

  it('does not reduce detail on a single slow frame, pause or clock stall',()=>{
    const next=sequence(1200,800,2);
    expect(next(16,100)).toBe(1.5);
    expect(next(400,5)).toBe(1.5);
    expect(next(1500)).toBe(1.5);
    expect(next(100,5)).toBe(1.5);
    expect(next(300,12,false)).toBe(1.5);
    expect(next(250,6)).toBe(1.5);
  });
  it('reacts to sustained low frame rates while leaving ordinary 30 fps playback sharp',()=>{
    const next=sequence();
    expect(next(34,90)).toBe(1);
    expect(next(55,5)).toBe(1);
    expect(next(55)).toBe(.75);
  });
  it('steps down only after sustained slow frames and immediately restores paused detail',()=>{
    const next=sequence();
    expect(next(200,6)).toBe(1);
    expect(next(200)).toBe(.75);
    expect(next(200,6)).toBe(.5);
    expect(next(200,12)).toBe(.5);
    expect(next(20,1,false)).toBe(1);
    expect(next(20)).toBe(.5);
  });
  it('waits for sustained recovery before each upward change',()=>{
    const next=sequence();
    expect(next(160,13)).toBe(.5);
    expect(next(16,119)).toBe(.5);
    expect(next(60)).toBe(.5);
    expect(next(16,120)).toBe(.75);
    expect(next(16,120)).toBe(1);
  });
  it('keeps a readable long edge without magnifying small or zoomed-out canvases',()=>{
    expect(sequence(560,280)(180,13)*560).toBeCloseTo(360);
    expect(sequence(300,240,.8)(180,13)).toBe(.8);
    expect(sequence(400,2400)(180,13)*2400).toBeCloseTo(600);
  });
});
