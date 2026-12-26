import { describe, expect, it } from 'vitest';
import type { Visual } from './playback';
import { reliefProjection, type PlacedObject } from './relief';

const bounds=[[0,0],[150,0],[150,100],[0,100]];
const object=(key:string,x:number,y:number):PlacedObject=>({key,label:key,x,y,kind:'asset',visual:null});
const aircraft=(altitude:number):PlacedObject=>({
  ...object('Flight',70,60),
  visual:{visible:true,pose:[70,60,altitude,0]} as Visual,
});

describe('software area camera',()=>{
  it.each([[280,165],[360,270],[970,415],[1200,750]])(
    'uses one CSS pixel scale for the terrain and its targets at %i by %i',(width,height)=>{
      const items=[object('centre',75,50),object('east',85,50),object('north',75,60)];
      const {rows,factor}=reliefProjection(items,bounds,null,width,height,1,0);
      const centre=rows.find(r=>r.key==='centre')!;
      expect(centre.u).toBeCloseTo(width/2);
      expect(centre.v).toBeCloseTo(height/2);
      expect(rows.find(r=>r.key==='east')!.u-centre.u).toBeCloseTo(10*factor);
      expect(centre.v-rows.find(r=>r.key==='north')!.v).toBeCloseTo(10*.69*factor);
    }
  );

  it('projects the aircraft, its hit target and its shadow using only one altitude offset',()=>{
    const {rows,factor}=reliefProjection([aircraft(30),object('ground',70,60)],bounds,null,340,230);
    const plane=rows.find(r=>r.key==='Flight')!;
    expect(plane.u).toBeCloseTo(rows[0]!.u);
    expect(plane.ground).toBeCloseTo(rows[0]!.v);
    expect(plane.ground-plane.v).toBeCloseTo(30*Math.sqrt(1-.69**2)*factor);
    expect(plane.selectable).toBe(true);
  });

  it.each([-.28,0,Math.PI/2,Math.PI])('centres the airborne target at 3× with camera angle %f',angle=>{
    const {rows}=reliefProjection([aircraft(80)],bounds,'Flight',320,240,3,angle);
    expect(rows[0]!.u).toBeCloseTo(160);
    expect(rows[0]!.v).toBeCloseTo(120);
    expect(rows[0]!.selectable).toBe(true);
    expect(rows[0]!.ground).toBeGreaterThan(rows[0]!.v);
  });

  it('keeps a high aircraft in the overview without inventing missing or hidden poses',()=>{
    const visible=aircraft(150),hidden=aircraft(12),missing=aircraft(20);
    hidden.visual!.visible=false;
    missing.visual!.pose=null;
    const {rows}=reliefProjection([visible,hidden,missing,object('unknown',NaN,0)],bounds,null,300,185);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.v).toBeGreaterThanOrEqual(29.99);
    expect(rows[0]!.selectable).toBe(true);
  });

  it('draws effects and scenery without adding ghost controls and skips offscreen targets',()=>{
    const unit={...object('Atlas 1',55,40),kind:'armour',elevation:2};
    const items=[unit,{...object('Effect',55,40),kind:'flare'},
      {...object('Landscape',55,40),kind:'scenery'},object('Outside',149,99)];
    const {rows}=reliefProjection(items,bounds,unit.key,360,270,3);
    expect(rows).toHaveLength(4);
    expect(rows.filter(row=>row.selectable).map(row=>row.key)).toEqual(['Atlas 1']);
    expect(rows.find(row=>row.key==='Atlas 1')!.v).toBeCloseTo(135);
  });

  it.each([-.28,.5,Math.PI/2,Math.PI])('separates mobile vehicle labels at angle %f',angle=>{
    const formation=[[-24,-19],[-30,-2],[-23,15],[28,-14],[23,3],[29,20]] as const;
    const items=formation.map(([x,y],i)=>({...object('Unit '+i,x,y),kind:'armour'}));
    const {rows}=reliefProjection(items,[[-48,-34],[48,34]],null,316,270,1,angle);
    const tags=rows.map(row=>({x:row.u+row.tag!.x-20,y:row.v+row.tag!.y-20}));
    for(const [i,tag] of tags.entries()) {
      expect(tag.x).toBeGreaterThanOrEqual(33.99);
      expect(tag.x).toBeLessThanOrEqual(282.01);
      expect(tag.y).toBeGreaterThanOrEqual(10.99);
      expect(tag.y).toBeLessThanOrEqual(259.01);
      for(const previous of tags.slice(0,i)) {
        expect(Math.abs(tag.x-previous.x)>=67.99 || Math.abs(tag.y-previous.y)>=21.99).toBe(true);
      }
    }
  });
});
