import { Box3 } from 'three';
import { describe, expect, it } from 'vitest';
import { discard, Materials } from '../exercise-scene/kit';
import { stationWork } from './stage';

describe('Projected station work area',()=>{
  it('checks the saved receipt at a fixed desk, even when the old task code says SAIL',()=>{
    const palette=new Materials();
    const {work}=stationWork(palette,{activity_code:'SAIL',activity_name:'Reconcile the naval training equipment receipt',
      binding:'ISLAND-L3',staff:3});
    try{
      expect(work.root.getObjectByName('transport')).toBeUndefined();
      const cursor=work.root.getObjectByName('record-match')!;
      const done=work.root.getObjectByName('work-light')!;
      const origin=work.root.position.clone();
      work.seek(.25,true,false,false);
      const highlight=cursor.position.clone();
      work.seek(.99,false,false,false);
      expect(cursor.position.y).toBeLessThan(highlight.y);
      expect(done.visible).toBe(false);
      work.seek(1,false,true,false);
      expect(done.visible).toBe(true);
      work.seek(.25,true,false,false);
      expect(done.visible).toBe(false);
      expect(cursor.position).toEqual(highlight);
      expect(work.root.position).toEqual(origin);
    }finally{
      discard(work.root);
      palette.dispose();
    }
  });

  it.each([
    ['Prepare the safety kits',1],['Inspect the safety kits',1],['Service the pump',1],
    ['Hand over the equipment',2],['Review the training log',1],['Record the handover',1],
    ['Brief the crew',2],['Transport the crew to the pier',0],['Unknown activity',0],
  ] as const)('keeps %s within the apron and counts each person once',(activity_name,operators)=>{
    const palette=new Materials();
    try{
      for(const staff of [0,1,2,5,12,34]){
        const {work,support}=stationWork(palette,{activity_code:'ACTION-1',activity_name,binding:'HALL',staff});
        try{
          expect(work.operators).toBe(Math.min(staff,operators));
          expect(support.length+work.operators).toBe(Math.min(12,staff));
          for(const p of support){
            expect(Math.abs(p.x)).toBeLessThan(1.55);
            expect(p.z).toBeGreaterThan(1);
            expect(p.z).toBeLessThan(2.7);
            expect(support.every(q=>p===q||p.distanceTo(q)>.56)).toBe(true);
          }
          for(const progress of [0,.25,.5,.75,1,.25]){
            work.seek(progress,progress>0&&progress<1,progress===1,false);
            const bounds=new Box3().setFromObject(work.root);
            expect(bounds.isEmpty()).toBe(false);
            // The back of the pad holds the hall or equipment. The supporting
            // figures stand in front of the divider at z=.67.
            expect(bounds.min.z).toBeGreaterThan(-.5);
            expect(bounds.max.z).toBeLessThan(.67);
            expect(Math.max(-bounds.min.x,bounds.max.x)).toBeLessThan(2);
            expect(bounds.max.y).toBeLessThan(2.1);
          }
        }finally{discard(work.root);}
      }
    }finally{palette.dispose();}
  });
});
