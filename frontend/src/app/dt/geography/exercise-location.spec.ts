import { describe, expect, it } from 'vitest';
import { areaLandscape, landscapes } from '../exercise-scene/locations';
import { nearbyCamp } from './camps';
import { exerciseLabel, legacyLocation, nearExercise, pinName, trainingLocations } from './exercise-location';
import { india } from './india-globe';

describe('Exercise globe navigation',()=>{
  it('links every terrain without treating local records as GPS points',()=>{
    expect(Object.keys(trainingLocations).sort()).toEqual(Object.keys(landscapes).sort());
    const reef=areaLandscape('EX-AI-8F990705','REEF');
    expect(reef&&trainingLocations[reef]).toBe(trainingLocations.REEF);
    for(const point of Object.values(trainingLocations)){
      expect(nearbyCamp(point)).toBeUndefined();
      expect(nearExercise(point,point)).toBe(true);
      expect(nearExercise(india,point)).toBe(false);
    }
    expect(legacyLocation('EX-PORT-01','Harbour')?.point).toBe(trainingLocations.DOCK);
    expect(legacyLocation('EX-NEW-01','Unknown')).toBeNull();
    expect(legacyLocation('constructor','Unknown')).toBeNull();
  });
  it('moves the badge around the camp cluster, retaining the original anchor',()=>{
    for(const [width,height] of [[248,212],[368,270],[720,350],[1280,650]] as const){
      const centre={x:width/2,y:height/2};
      const cluster={x:centre.x,y:centre.y-32,site:null};
      const badge=exerciseLabel(centre,width,height,[cluster],false)!;
      expect(badge.point).toBe(centre);
      expect(badge.x).toBeGreaterThan(0);
      expect(badge.x+badge.w).toBeLessThan(width);
      expect(Math.abs(badge.y-cluster.y)>36||Math.abs(badge.x+badge.w/2-cluster.x)>badge.w/2+55).toBe(true);
    }
    expect(exerciseLabel(undefined,500,300,[],false)).toBeUndefined();
    expect(exerciseLabel({x:-4,y:130},500,300,[],false)).toBeUndefined();
  });
  it('keeps a badge on the edge when place labels occupy the centre',()=>{
    const labels=[26,64,102,140,178,216,254].map(y=>({y,a:93,b:437}));
    const badge=exerciseLabel({x:265,y:135},530,270,[],false,labels)!;
    expect(badge.x+badge.w).toBeLessThan(93);
    expect(badge.w).toBe(70);
  });
  it('keeps the central picking area clear for the local map and abbreviates long labels',()=>{
    for(const width of [430,531,810]){
      const centre=width/2;
      const label=exerciseLabel({x:centre-1,y:113},width,246,[{x:centre,y:91,site:null}],false)!;
      expect(label.x+label.w<centre-85||label.x>centre+85).toBe(true);
    }
    expect(pinName('Pier Watch · Navy readiness',176)).toBe('Pier Watch');
    expect(pinName('Shoal naval school',112)).toBe('3D scene');
  });
});
