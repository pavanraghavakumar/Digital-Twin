import {describe,expect,it} from 'vitest';
import {domainSlices} from './domain-chart';

describe('projected domain ring',()=>{
  const groups=(...values:number[])=>values.map((count,index)=>({id:'item-'+index,color:'#075c9d',count}));
  it('does not fabricate a total when the directory is empty',()=>{
    expect(domainSlices(groups(0,0,NaN))).toEqual([]);
  });
  it('renders both halves of the surface and the visible side walls for a single domain',()=>{
    const one=domainSlices(groups(4))[0]!;
    expect(one.end).toBe(2*Math.PI);
    expect(one.face.match(/ A /g)).toHaveLength(4);
    expect(one.edge.match(/M /g)).toHaveLength(3);
  });
  it('covers exactly one turn with no gap across tangent boundaries and preserves tiny groups',()=>{
    const slices=domainSlices(groups(345,0,151,1,503));
    expect(slices.map(d=>d.count)).toEqual([345,151,1,503]);
    let end=0;
    for(const item of slices){
      expect(item.start).toBe(end);
      expect((item.end-item.start)/(Math.PI*2)).toBeCloseTo(item.count/1000,10);
      expect(item.face+item.edge).not.toMatch(/NaN|Infinity|undefined/);
      expect(item.edge.trim()).not.toBe('');
      end=item.end;
    }
    expect(end).toBeCloseTo(2*Math.PI,12);
  });
});
