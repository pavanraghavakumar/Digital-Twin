import { Vector3 } from 'three';
import { describe,expect,it } from 'vitest';
import { atmosphere } from './atmosphere';
import { battles } from './battles';

describe('practice weather',()=>{
  const eye=new Vector3(13,18,24),target=new Vector3(0,3,0);
  it('allocates nothing in fair weather',()=>{
    for(const b of battles){
      if(!['snow','glacier','storm'].includes(b.id))expect(atmosphere(b,123,false)).toBeUndefined();
    }
  });
  for(const id of ['snow','glacier','storm']){
    it('reproduces '+id+' in world space after seeking and moving the camera',()=>{
      const b=battles.find(item=>item.id===id)!;
      const effect=atmosphere(b,123,false)!,small=atmosphere(b,123,true)!;
      const {geometry,material}=effect.object;
      expect(material.depthTest).toBe(true);
      expect(material.depthWrite).toBe(false);
      expect(effect.object.type).toBe(id==='storm'?'LineSegments':'Points');
      const positions=geometry.getAttribute('position'),colors=geometry.getAttribute('color');
      expect(small.object.geometry.getAttribute('position').count).toBe(positions.count/2);
      effect.update(7,eye,target);
      const atSeven=positions.array.slice(),tints=colors.array.slice();
      expect(tints.some((value,i)=>i%4===3&&value>0)).toBe(true);
      effect.update(8,eye,target);
      expect(positions.array[1]).not.toBe(atSeven[1]);
      effect.update(70,new Vector3(110,200,150),target);
      effect.update(7,eye,target);
      expect(positions.array).toEqual(atSeven);
      expect(colors.array).toEqual(tints);
      effect.dispose();
      small.dispose();
    });
  }
});
