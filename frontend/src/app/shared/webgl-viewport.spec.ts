import {describe,expect,it} from 'vitest';
import type {WebGLRenderer} from 'three';
import {canvasViewport} from './webgl-viewport';

function surface(ratio:number,width:number,height:number){
  const physical=(args:number[])=>args.map(n=>Math.round(n*ratio));
  const calls={viewport:[] as number[],scissor:[] as number[]};
  const renderer={
    getPixelRatio:()=>ratio,
    getContext:()=>({drawingBufferWidth:width,drawingBufferHeight:height}),
    setViewport:(...args:number[])=>calls.viewport=physical(args),
    setScissor:(...args:number[])=>calls.scissor=physical(args),
  } as unknown as WebGLRenderer;
  return {renderer,calls};
}

describe('physical 3D canvas bounds',()=>{
  it('covers the exact allocated buffer at fractional scales, including a capped or lost context',()=>{
    for(const ratio of [0.68,0.85,1,1.25,1.5,2]){
      for(const [width,height] of [[Math.floor(683*ratio),Math.floor(341*ratio)],[417,213],[0,0]] as const){
        const {renderer,calls}=surface(ratio,width,height);
        canvasViewport(renderer);
        expect(calls.viewport).toEqual([0,0,width,height]);
      }
    }
  });

  it('clips the map and scissor to the same physical edges and restores the full scene',()=>{
    const {renderer,calls}=surface(1.5,1024,511);
    canvasViewport(renderer,{x:527,y:237,w:156,h:104});
    expect(calls.viewport).toEqual([791,356,233,155]);
    expect(calls.scissor).toEqual(calls.viewport);
    canvasViewport(renderer,{x:-9,y:4,w:11,h:5});
    expect(calls.scissor).toEqual([0,6,3,8]);
    expect(calls.viewport).toEqual(calls.scissor);
    canvasViewport(renderer);
    expect(calls.viewport).toEqual([0,0,1024,511]);
  });
});
