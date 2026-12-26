import { describe,expect,it } from 'vitest';
import { separateLabels,sightlines } from './framing';
import { exchange,opening,position,units } from './scenario';

describe('Valley crossing visibility',()=>{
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
