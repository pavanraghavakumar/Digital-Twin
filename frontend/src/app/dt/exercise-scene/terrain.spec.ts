import { describe, expect, it } from 'vitest';
import { Materials } from './kit';
import { crossingRoute, rise, rockExposure, surface } from './terrain';

describe('Exercise terrain relief',()=>{
  it.each(['TRAIL','LIFT'] as const)('keeps the %s valley floor and both road exits clear',area=>{
    const floor=rise(area,0,0);
    for(const x of [-50,0,50])for(const z of [-30,0,30])expect(rise(area,x,z)).toBe(floor);
    const [west,east]:[number,number]=area==='TRAIL'?[6,-5]:[22,16];
    for(const distance of [53,65,90,124])for(const margin of [-3,0,3]){
      expect(rise(area,-distance,west+margin)).toBe(floor);
      expect(rise(area,distance,east+margin)).toBe(floor);
    }
  });

  it.each([true,false])('keeps a rotated wide view inside the mountain mesh (low detail %s)',low=>{
    const palette=new Materials(),mesh=surface('TRAIL',palette,low);
    try{
      mesh.geometry.computeBoundingBox();
      const box=mesh.geometry.boundingBox!;
      // A 3:1 replay rotated across the valley needs more than the original
      // 124 units north/south and 140 units east/west from the centre.
      for(const axis of ['x','z'] as const){
        expect(box.min[axis]).toBeLessThan(-160);
        expect(box.max[axis]).toBeGreaterThan(160);
      }
    }finally{
      mesh.geometry.dispose();
      palette.dispose();
    }
  });

  it.each(['FLOOD','BRIDGE'] as const)('keeps the preview convoy on the %s deck and separated at every bend',area=>{
    const route=crossingRoute(area);
    for(let i=0;i<=240;i++){
      const a=route(i*.1,0),b=route(i*.1,1);
      expect(Math.hypot(a.x-b.x,a.z-b.z)).toBeGreaterThan(5);
      for(const vehicle of [a,b])if(Math.abs(vehicle.x)<9){
        expect(Math.abs(vehicle.z-(area==='FLOOD'?12:0))).toBeLessThan(1.12);
      }
    }
    expect(route(0,0).x).toBeLessThan(-17);
    expect(route(24,1).x).toBeGreaterThan(16);
  });
  it('keeps flat ground and water unchanged and exposes rock gradually on rising slopes',()=>{
    expect(rockExposure(-.27,0)).toBe(0);
    expect(rockExposure(0,0)).toBe(0);
    expect(rockExposure(14,1)).toBe(0);
    expect(rockExposure(14,.8)).toBeGreaterThan(0);
    expect(rockExposure(14,.8)).toBeLessThan(rockExposure(14,.6));
    expect(rockExposure(.75,.5)).toBeLessThan(rockExposure(14,.5));
    expect(rockExposure(14,.5)).toBeCloseTo(.68);
    expect(rockExposure(14,0)).toBeCloseTo(.68);
  });

  it.each([true,false])('distinguishes snow from exposed rock without altering elevations or mesh size (low detail %s)',low=>{
    const palette=new Materials(),mesh=surface('LIFT',palette,low);
    try{
      const geo=mesh.geometry,points=geo.getAttribute('position');
      const normals=geo.getAttribute('normal'),colors=geo.getAttribute('color');
      expect(points.count).toBe(low?133*119:211*187);
      expect(geo.getIndex()?.count).toBe(6*(low?132*118:210*186));
      let error=0,brightestCliff=-Infinity,darkestCrest=Infinity;
      for(let i=0;i<points.count;i++){
        const height=points.getY(i),up=normals.getY(i);
        error=Math.max(error,Math.abs(height-rise('LIFT',points.getX(i),points.getZ(i))));
        if(height<10)continue;
        const light=.2126*colors.getX(i)+.7152*colors.getY(i)+.0722*colors.getZ(i);
        if(up<.55)brightestCliff=Math.max(brightestCliff,light);
        if(up>.95)darkestCrest=Math.min(darkestCrest,light);
      }
      expect(error).toBeLessThan(1e-5);
      expect(Number.isFinite(brightestCliff)).toBe(true);
      expect(Number.isFinite(darkestCrest)).toBe(true);
      expect(brightestCliff).toBeLessThan(darkestCrest);
    }finally{
      mesh.geometry.dispose();
      palette.dispose();
    }
  });
});
