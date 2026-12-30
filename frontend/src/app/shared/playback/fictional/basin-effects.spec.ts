import {Matrix4,Sprite,Vector3} from 'three';
import {describe,expect,it,vi} from 'vitest';
import {basinRim,BasinHaze,obscuresView,truckTyre} from './basin-effects';

describe('Lantern Basin scenery',()=>{
  it('clears only foreground trees in a low shot and restores them after an orbit',()=>{
    const eye=new Vector3(32,5,9);
    expect(obscuresView(eye,32,2,4,32,9)).toBe(true);
    expect(obscuresView(eye,39,2,4,32,9)).toBe(false);
    expect(obscuresView(eye,32,60,4,32,9)).toBe(false);
    expect(obscuresView(eye.set(32,22,9),32,2,4,32,9)).toBe(false);
    expect(obscuresView(eye.set(32,4,-20),32,2,4,32,9)).toBe(false);
    expect(obscuresView(eye.set(32,6,-68),32,60,4,32,53)).toBe(true);
    expect(obscuresView(eye.set(32,14,-53),32,60,4,32,53)).toBe(false);
  });

  it('places the terrain outside the yard and fits the tyres to the saved wheel envelopes',()=>{
    const rim=basinRim(),tyre=truckTyre();
    try{
      const p=rim.geometry.getAttribute('position');
      let min=Infinity;
      for(let i=0;i<p.count;i++){
        min=Math.min(min,Math.hypot(p.getX(i)-44,p.getZ(i)+30));
      }
      expect(min).toBeCloseTo(100);
      tyre.computeBoundingBox();
      const span=tyre.boundingBox!.getSize(new Vector3());
      expect(span.x).toBeCloseTo(.98);
      expect(span.y).toBeCloseTo(1);
      expect(span.z).toBeCloseTo(1);
    }finally{rim.geometry.dispose();rim.material.dispose();tyre.dispose();}
  });

  it('clears smoke on a seek, reuses particles and releases the shared texture once',()=>{
    const haze=new BasinHaze(),pose=new Matrix4().makeTranslation(4,1,-3);
    const draw=()=>haze.puff(pose,new Vector3(1,2,3),1.4,.6,'#888888',.3);
    draw();
    const sprite=haze.group.children[0] as Sprite;
    const release=vi.spyOn(sprite.material.map!,'dispose');
    expect(sprite.position.toArray()).toEqual([5,3,0]);
    expect(sprite.material.depthWrite).toBe(false);
    expect(sprite.material.opacity).toBe(.6);
    draw();haze.reset();
    expect(haze.group.children.every(c=>!c.visible)).toBe(true);
    draw();
    expect(haze.group.children).toHaveLength(2);
    expect(haze.group.children[0]).toBe(sprite);
    expect(sprite.visible).toBe(true);
    expect(haze.group.children[1]!.visible).toBe(false);
    haze.dispose();
    expect(release).toHaveBeenCalledTimes(1);
    expect(haze.group.children).toHaveLength(0);
  });
});
