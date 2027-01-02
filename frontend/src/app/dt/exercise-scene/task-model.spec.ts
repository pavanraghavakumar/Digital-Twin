import { describe, expect, it } from 'vitest';
import { Mesh } from 'three';
import type { ActivityKind } from '../run-playback/activity-kind';
import { discard, Materials } from './kit';
import { taskModel } from './task-model';

describe('workstation animations',()=>{
  it('uses the saved crew limit, restores briefing gestures and releases shared geometry once',()=>{
    const palette=new Materials();
    const models=[0,1,3].map(count=>taskModel(palette,'brief',count,'Inspect training vehicles'));
    let retired=0;
    try{
      expect(models.map(m=>m.root.children.filter(c=>c.name==='briefing-crew').length)).toEqual([0,1,2]);
      const head=models[1]!.root.getObjectByName('head') as Mesh;
      expect((models[2]!.root.getObjectByName('head') as Mesh).geometry).toBe(head.geometry);
      head.geometry.addEventListener('dispose',()=>retired++);
      const pose=(p:number,reduced:boolean)=>{
        models[1]!.seek(p,true,false,reduced);
        return head.quaternion.clone();
      };
      const start=pose(0,false);
      expect(pose(.5,false)).not.toEqual(start);
      expect(pose(0,false)).toEqual(start);
      expect(pose(.7,true)).toEqual(pose(.4,true));
      expect(retired).toBe(0);
    }finally{
      for(const model of models)discard(model.root);
      palette.dispose();
    }
    expect(retired).toBe(1);
  });

  const cases:[ActivityKind,string][]=[
    ['prepare','supply-pack'],['inspect','inspection-head'],['transfer','handover-case'],
    ['service','service-wrench'],['brief','briefing-pointer'],['review','record-match'],
    ['report','report-line'],['progress','progress-segment'],['travel','transport'],
  ];
  it.each(cases)('restores the exact %s pose on seek without moving the station',(kind,prop)=>{
    const palette=new Materials(),model=taskModel(palette,kind);
    try{
      expect(!!model.root.getObjectByName('transport')).toBe(kind==='travel');
      const parts=model.root.children.filter(child=>child.name===prop);
      expect(parts.length).toBeGreaterThan(0);
      const sample=(value:number)=>{
        model.seek(value,true,false,false);
        model.root.updateMatrixWorld();
        return parts.map(child=>[child.visible,...child.matrixWorld.toArray()]);
      };
      const first=sample(.08);
      expect(sample(.64)).not.toEqual(first);
      expect(sample(.08)).toEqual(first);
      expect(model.root.position.length()).toBe(0);
      if(kind==='travel'||kind==='progress')return;
      model.seek(1,false,false,false);
      expect(model.root.getObjectByName('work-light')?.visible).toBe(false);
      model.seek(1,false,true,false);
      expect(model.root.getObjectByName('work-light')?.visible).toBe(true);
      model.seek(0,false,false,false);
      expect(model.root.getObjectByName('work-light')?.visible).toBe(false);
      expect(model.root.getObjectByName('working')?.visible).toBe(false);
    }finally{discard(model.root);palette.dispose();}
  });

  it('limits operators to the recorded staffing and suppresses continuous handover motion when reduced',()=>{
    const palette=new Materials(),model=taskModel(palette,'transfer',1);
    try{
      expect(model.operators).toBe(1);
      const item=model.root.getObjectByName('handover-case')!;
      const before=item.position.clone();
      model.seek(.6,true,false,true);
      expect(item.position).toEqual(before);
      model.seek(1,false,true,true);
      expect(item.position.x).toBeGreaterThan(before.x);
    }finally{discard(model.root);palette.dispose();}
  });
});
