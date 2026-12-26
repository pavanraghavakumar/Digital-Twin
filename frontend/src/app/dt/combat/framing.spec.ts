import { describe,expect,it } from 'vitest';
import { Matrix4, PerspectiveCamera, Vector3 } from 'three';
import { separateLabels,sightlines,vehicleLabel } from './framing';
import { exchange,opening,position,units } from './scenario';

describe('Valley crossing visibility',()=>{
  it('keeps names above the hull even when height projects into the vehicle in Overhead',()=>{
    for(const [width,height] of [[286,310],[754,520],[1198,668]] as const){
      const camera=new PerspectiveCamera(43,width/height,.2,460);
      for(const [x,y,z] of [[0,83,1],[8,44,65],[-59,18.8,11],[59,18.8,6]] as const){
        camera.position.set(x,y,z).multiplyScalar(Math.max(1,1.48/camera.aspect));
        camera.lookAt(0,1,0);
        camera.updateMatrixWorld();
        for(const side of [-1,1]){
          const world=new Matrix4().makeRotationY(side>0?Math.PI:0)
            .multiply(new Matrix4().makeRotationZ(.07)).setPosition(side*10,.2,side*8);
          const label=vehicleLabel(world,camera,height);
          expect(label.visible).toBe(true);
          for(const end of [-3.6,3.6])for(const edge of [-1.8,1.8]){
            const roof=new Vector3(end,2.2,edge).applyMatrix4(world).project(camera);
            expect((1-roof.y)*height/2-label.top*height/100).toBeGreaterThan(3);
          }
        }
      }
    }
  });

  it('uses the free space next to a distant vehicle before moving the name up a row',()=>{
    const anchors=units.slice(0,3).map((u,i)=>({name:u.name,blue:true,left:32+i*17,top:40,visible:true}));
    const tags=separateLabels(anchors,320,310);
    expect(tags.map(tag=>tag.top)).toEqual([40,40,40]);
    expect(tags.every(tag=>tag.visible)).toBe(true);
    for(const i of [1,2])expect((tags[i]!.left-tags[i-1]!.left)*3.2).toBeGreaterThanOrEqual(58.99);
  });

  it('removes only intervening scenery and restores it when the camera moves',()=>{
    const blocked=sightlines({x:-70,y:8,z:0},[{x:-30,y:0,z:0}]);
    expect(blocked({x:-61,y:5,z:0},4)).toBe(true);
    expect(blocked({x:-69,y:8,z:0},2)).toBe(true);
    expect(blocked({x:-61,y:5,z:19},4)).toBe(false);
    expect(blocked({x:18,y:2,z:0},4)).toBe(false);
    expect(blocked({x:-90,y:6,z:0},4)).toBe(false);
    expect(sightlines({x:0,y:82,z:1},[{x:-30,y:0,z:0}])({x:-61,y:5,z:0},4)).toBe(false);
  });

  it('covers each team during movement from every orbit angle',()=>{
    const turn=exchange(opening,'press');
    for(const t of [0,.5,2,3.5,5,6]){
      const vehicles=units.map((_,i)=>({...position(i,t,turn),y:0}));
      for(let i=0;i<24;i++){
        const a=i*Math.PI/12,eye={x:74*Math.cos(a),z:74*Math.sin(a),y:9};
        const blocked=sightlines(eye,vehicles);
        for(const v of vehicles){
          expect(blocked({x:(v.x+eye.x)/2,z:(v.z+eye.z)/2,y:5.4},1)).toBe(true);
        }
      }
    }
  });

  it('keeps a selected vehicle inspectable when labels converge, without clipping',()=>{
    for(const width of [300,460,740,1250]){
      const labels=units.map(u=>({name:u.name,blue:u.side==='Blue',left:2,top:68,visible:true}));
      const visible=separateLabels(labels,width,320,'Ember 3').filter(tag=>tag.visible);
      expect(visible.find(tag=>tag.name==='Ember 3')?.top).toBe(68);
      for(const [i,label] of visible.entries()){
        expect(label.left*width/100).toBeGreaterThanOrEqual(29);
        expect(label.top*3.2).toBeGreaterThanOrEqual(30);
        for(const other of visible.slice(i+1)){
          expect(Math.abs(label.top-other.top)*3.2).toBeGreaterThan(28);
        }
      }
    }
  });
});
