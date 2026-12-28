import { describe, expect, it } from 'vitest';
import { Materials } from './kit';
import { rise, rockExposure, surface } from './terrain';

describe('Exercise terrain relief',()=>{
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
