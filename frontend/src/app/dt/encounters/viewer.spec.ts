import { expect, it, vi } from 'vitest';
import { battles, simulate } from './battles';
import { exchangeStop } from './picture';
import { Viewer } from './viewer';

// Six full CPU projections of the real scene, including every vehicle mesh.
it('shows both White valley gestures on a software canvas, including a paused exchange and a rewind',{timeout:30000},()=>{
  const sim=simulate(battles.find(b=>b.id==='snow')!,1,[0,0,0,0]);
  const event=sim.events.find(e=>sim.units[e.source]!.kind==='patrol')!;
  const canvas=document.createElement('canvas');
  const flashes:{x:number;y:number;radius:number}[]=[];
  const noop=()=>{};
  const context={
    beginPath:noop,moveTo:noop,lineTo:noop,closePath:noop,stroke:noop,fill:noop,fillRect:noop,save:noop,restore:noop,
    createLinearGradient:()=>({addColorStop:noop}),
    createRadialGradient:(x:number,y:number,_r:number,_x:number,_y:number,radius:number)=>({
      addColorStop:(_offset:number,tint:string)=>{
        // Distinguish the amber muzzle glow from the projectile and smoke.
        if(tint==='#ff8625')flashes.push({x,y,radius});
      },
    }),
  };
  Object.defineProperties(canvas,{
    clientWidth:{value:1080},clientHeight:{value:640},getContext:{value:()=>context},
  });
  vi.stubGlobal('ResizeObserver',class {observe(){} disconnect(){}});
  let viewer:Viewer|undefined;
  try{
    viewer=new Viewer(canvas,sim,noop,true);
    viewer.camera('Follow',event.source);
    const frame=(time:number,reduced=false)=>{
      flashes.length=0;
      viewer!.render(sim,time,reduced,undefined,false);
      return flashes.slice();
    };
    const lead=frame(event.at+.06),support=frame(exchangeStop(event));
    expect(lead).toHaveLength(1);
    expect(support).toHaveLength(1);
    for(const {x,y,radius} of [...lead,...support]){
      expect(radius).toBeGreaterThan(10);
      expect(x>radius&&x<canvas.width-radius&&y>radius&&y<canvas.height-radius).toBe(true);
    }
    expect(Math.abs(lead[0]!.x-support[0]!.x)).toBeGreaterThan(70);
    expect(frame(exchangeStop(event),true)).toEqual([]);
    expect(frame(event.at-.1)).toEqual([]);
    expect(frame(exchangeStop(event))).toEqual(support);
    viewer.camera('Director');
    const wide=frame(exchangeStop(event));
    expect(wide).toHaveLength(1);
    expect(wide[0]!.radius).toBeGreaterThan(5);
    expect(wide[0]!.radius).toBeLessThan(support[0]!.radius);
  }finally{
    viewer?.dispose();
    vi.unstubAllGlobals();
  }
});
