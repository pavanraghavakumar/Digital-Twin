import { describe,expect,it } from 'vitest';
import { gridSpacing, recordedLocations } from './record-map';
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
});
