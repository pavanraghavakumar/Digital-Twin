import { describe,expect,it } from 'vitest';
import { Box3 } from 'three';
import { discard, Kit, Materials } from '../exercise-scene/kit';
import { gridSpacing, recordedLocations } from './record-map';
import { buildRecordModel, recordModel } from './record-model';
import { EarthRelief, readPlaces } from './earth-data';
import { centreScale, coordinates, globeDirection, india, turnGlobe } from './india-globe';
import { reliefProjection, type PlacedObject } from './relief';

const point=(key:string,x=700,y=100):PlacedObject=>({key,label:key,x,y,kind:'site',visual:null});
const area=[[600,0],[890,0],[890,250],[600,250],[600,0]];

describe('record-only exercise map',()=>{
  it('keeps every shared reference selectable without offsetting the reported position',()=>{
    const items=['OP-01','OP-02','OP-03','SV-10'].map(key=>point(key));
    for(const item of items){
      const {points,here,extent}=recordedLocations(items,item.key);
      expect(points).toEqual([item]);
      expect(here).toEqual(items);
      expect(extent).toEqual([[674,78],[726,122]]);
    }
    expect(recordedLocations(items.slice(1),'OP-01').here).toEqual([]);
    expect(items.map(row=>[row.x,row.y])).toEqual(Array(4).fill([700,100]));
  });

  it('rejects non-finite coordinates and keeps distinct reports separate even at small distances',()=>{
    const {points,here}=recordedLocations([point('a',0,0),point('b',.0001,0),
      point('lost',NaN),point('bad',1,Infinity)],'lost');
    expect(points.map(p=>p.key)).toEqual(['a','b']);
    expect(here).toEqual([]);
    expect(recordedLocations([],null)).toEqual({points:[],here:[],extent:[]});
  });

  it.each([NaN,Infinity,-Infinity])('keeps a valid colocated report visible when the selected elevation is %s',elevation=>{
    const invalid={...point('bad'),elevation},valid={...point('good'),elevation:12};
    const {points,here,extent}=recordedLocations([invalid,valid],'bad');
    expect(points).toEqual([valid]);
    expect(here).toEqual([]);
    const lens=reliefProjection(points,extent,'good',740,320,1,0,true);
    expect(lens.rows[0]).toMatchObject({key:'good',selectable:true,elevation:12});
    expect(lens.rows[0]!.v).toBeLessThan(lens.rows[0]!.ground);
  });

  it.each([[1030,510],[315,215],[244,162]])('frames a shared position and the full boundary separately at %i x %i',(w,h)=>{
    const {points,extent}=recordedLocations([point('site')],'site');
    for(const angle of [0,-.28,.95,Math.PI/2,Math.PI]){
      const fit=reliefProjection(points,extent,'site',w,h,1,angle,true);
      const full=reliefProjection(points,area,'site',w,h,1,angle,true);
      expect(fit.factor).toBeGreaterThan(4*full.factor);
      expect(fit.rows[0]!.u).toBeCloseTo(w/2);
      expect(fit.rows[0]!.v).toBeCloseTo(h/2);
      expect(fit.rows[0]!.tag).toBeTruthy();
      expect(full.rows[0]!.selectable).toBe(true);
    }
  });

  it('changes local grid intervals with projection scale and leaves position units untouched',()=>{
    expect(gridSpacing(1)).toBe(100);
    expect(gridSpacing(8)).toBe(10);
    expect(gridSpacing(18)).toBe(5);
    expect(gridSpacing(0)).toBe(1);
    const {points,extent}=recordedLocations([point('W',-90,-50),point('E',110,85)],null);
    const lens=reliefProjection(points,extent,null,840,480,1,0,true);
    expect(lens.rows.every(p=>p.selectable&&p.tag!==null)).toBe(true);
    const east=lens.rows.find(p=>p.key==='E')!,west=lens.rows.find(p=>p.key==='W')!;
    expect(east.u-west.u).toBeCloseTo(200*lens.factor);
    expect(west.v-east.v).toBeCloseTo(135*lens.factor*.69);
  });

  it('makes a lone site legible in Full area without moving it or stretching the grid',()=>{
    const items=[point('OP-01'),point('OP-02'),point('SV-10')];
    const rows=items.map(item=>{
      const {points}=recordedLocations(items,item.key);
      const {rows,factor}=reliefProjection(points,area,item.key,880,400,1,0,true);
      const row=rows[0]!;
      expect(row.symbolSize!*15).toBeGreaterThan(100);
      expect(row.u).toBeCloseTo(440-45*factor);
      expect(row.v).toBeCloseTo(200+25*.69*factor);
      return [row.u,row.v,row.symbolSize,factor];
    });
    expect(rows[0]).toEqual(rows[1]);
    expect(rows[1]).toEqual(rows[2]);
  });

  it.each([[244,162],[308,216],[844,400],[1090,448]])('clears the selected model with its name at %i × %i',(w,h)=>{
    const {points,extent}=recordedLocations([point('OP-02')],'OP-02');
    for(const bounds of [area,extent])for(const zoom of [1,2,3])for(let i=0;i<16;i++){
      const {rows}=reliefProjection(points,bounds,'OP-02',w,h,zoom,-.28+i*Math.PI/8,true);
      const row=rows[0]!,offset=row.tag!.y-20;
      expect(row.v+offset).toBeGreaterThanOrEqual(17.99);
      expect(row.v+offset).toBeLessThanOrEqual(h-17.99);
      expect(Math.abs(offset)).toBeGreaterThan(8*row.symbolSize!+15);
    }
  });

  it('allows three visible zoom steps and keeps the focused position stable during an orbit',()=>{
    const {points,extent}=recordedLocations([point('OP-02')],'OP-02');
    for(const [width,height] of [[272,267],[884,390],[1200,504]] as const){
      for(const pitch of [.28,.53,1.33]){
        let size=0;
        for(const zoom of [1,2,3]){
          const row=reliefProjection(points,extent,'OP-02',width,height,zoom,-.58,true,Math.sin(pitch),true).rows[0]!;
          expect(row.symbolSize).toBeGreaterThan(size);
          expect(row.u).toBeCloseTo(width/2);
          expect(row.tag).toBeTruthy();
          expect(row.v+row.tag!.y-20).toBeGreaterThan(17);
          size=row.symbolSize!;
        }
      }
    }
  });

  it.each([
    ['Garrison duty shelter','shelter'],['Coordination desk','office'],['Mobile observation post','observation'],
    ['Support vehicle 10','vehicle'],['North Hall','stores'],['Supply kit','equipment'],
  ])('constructs a grounded 3D model of %s inside the selection ring',(label,expected)=>{
    const type=recordModel({label,kind:expected==='equipment'||expected==='vehicle'?'asset':'site'});
    expect(type).toBe(expected);
    const materials=new Materials(),kit=new Kit(materials);
    const scale=buildRecordModel(kit,type),body=kit.finish();
    body.scale.setScalar(scale);
    const {min,max}=new Box3().setFromObject(body);
    discard(body);
    materials.dispose();
    expect(min.y).toBeCloseTo(0,3);
    expect(max.y).toBeGreaterThan(3);
    expect(Math.max(max.x,-min.x,max.z,-min.z)).toBeLessThan(10.2);
  });
});

describe('geographic reference',()=>{
  it('measures the scale of the centre tangent plane after zoom and resize',()=>{
    const reference=centreScale(820,390,1);
    const kmPerPixel=2*6371*2.25*Math.tan(Math.PI/9)/390;
    expect(reference.km/reference.pixels).toBeCloseTo(kmPerPixel);
    expect(centreScale(390,820,1)).toEqual(reference);
    for(const zoom of [1,4,10,14,17,22]){
      const scale=centreScale(1640,780,zoom);
      expect(scale.pixels).toBeLessThanOrEqual(112);
      expect(scale.pixels).toBeGreaterThan(40);
      expect(scale.km/scale.pixels).toBeCloseTo(kmPerPixel/(zoom*2));
    }
  });
  it('orients the geographic sphere with east longitudes on the correct side of Greenwich',()=>{
    expect(globeDirection({latitude:0,longitude:0}).x).toBeCloseTo(1);
    expect(globeDirection({latitude:0,longitude:90}).z).toBeCloseTo(-1);
    expect(globeDirection({latitude:90,longitude:0}).y).toBeCloseTo(1);
    expect(globeDirection(india).length()).toBeCloseTo(1);
    expect(coordinates(india)).toBe('21.00° N · 78.00° E');
    expect(coordinates(turnGlobe(india,155,-43))).toBe('22.00° S · 127.00° W');
    expect(turnGlobe(india,-3600,120)).toEqual({latitude:88,longitude:78});
    expect(turnGlobe(india,3600,-120)).toEqual({latitude:-88,longitude:78});
  });
  it('interpolates half-metre heights northward, keeps depths and raises only the land on the globe',()=>{
    const data=new ArrayBuffer(1441*721*2);
    const grid=new DataView(data);
    const at=(lat:number,lon:number,value:number)=>grid.setInt16(((90+lat)*4*1441+(180+lon)*4)*2,value,true);
    at(21,78,2000);at(21.25,78,3000);at(21,78.25,4000);at(21.25,78.25,5000);
    at(-90,-180,-1000);at(90,180,6000);
    const dem=new EarthRelief(data);
    expect(dem.metres(india)).toBe(1000);
    expect(dem.metres({latitude:21.125,longitude:78.125})).toBe(1750);
    expect(dem.metres({latitude:90,longitude:180})).toBe(3000);
    expect(dem.metres({latitude:-90,longitude:-180})).toBe(-500);
    const mesh=dem.geometry();
    mesh.computeBoundingSphere();
    expect(mesh.boundingSphere!.radius).toBeGreaterThan(1);
    mesh.dispose();
    expect(()=>new EarthRelief(data.slice(2))).toThrow();
  });
  it('accepts geographic names and rejects out-of-range or corrupted places',()=>{
    expect(readPlaces([['Town',26.2,78]])).toEqual([{name:'Town',latitude:26.2,longitude:78}]);
    for(const x of [[],null,[['Town',100,700]],[['Town',1,NaN]],[['Town','0',0]]])expect(()=>readPlaces(x)).toThrow();
  });
});
