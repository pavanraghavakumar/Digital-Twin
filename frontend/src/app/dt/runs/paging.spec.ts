import { convertToParamMap } from '@angular/router';
import { describe, expect, it } from 'vitest';
import { readRunPage, resizeRunPage, runPage, runPageSizes } from './paging';

describe('Run history pagination',()=>{
  it('shows a single empty page, exact boundaries, and the last partial page',()=>{
    const request={page:14,pageSize:10};
    expect(runPage(0,request)).toMatchObject({start:0,end:0,page:1,pages:1});
    expect(runPage(10,request)).toMatchObject({start:0,end:10,page:1,pages:1});
    expect(runPage(139,request)).toMatchObject({start:130,end:139,page:14,pages:14});
    expect(runPage(140,request)).toMatchObject({start:130,end:140,page:14,pages:14});
    expect(runPage(141,request)).toMatchObject({start:130,end:140,page:14,pages:15});
    expect(runPage(34,request)).toMatchObject({start:30,end:34,page:4,pages:4});
  });
  it('covers each saved run exactly once for every supported size',()=>{
    const rows=Array.from({length:139},(_,i)=>i);
    for(const pageSize of runPageSizes){
      const history:number[]=[];
      for(let page=1;page<=Math.ceil(rows.length/pageSize);page++){
        const {start,end,numbers,pages}=runPage(rows.length,{page,pageSize});
        history.push(...rows.slice(start,end));
        expect(numbers.length).toBeLessThanOrEqual(7);
        expect(numbers).toContain(page);
        expect(numbers[0]).toBe(1);
        expect(numbers.at(-1)).toBe(pages);
      }
      expect(history).toEqual(rows);
    }
  });
  it('keeps the old first row visible across page size changes',()=>{
    const current=runPage(139,{page:4,pageSize:10});
    for(const pageSize of runPageSizes){
      const result=runPage(139,resizeRunPage(current,pageSize));
      expect(result.start).toBeLessThanOrEqual(current.start);
      expect(result.end).toBeGreaterThan(current.start);
    }
  });
  it('handles invalid, repeated and out-of-range URL values safely',()=>{
    for(const value of ['','0','-10','1.2','1e1','0x19','Infinity','9007199254740993',['5','10']]){
      expect(readRunPage(convertToParamMap({page:value,pageSize:value}))).toEqual({page:1,pageSize:10});
    }
    expect(readRunPage(convertToParamMap({page:'3',pageSize:'25'}))).toEqual({page:3,pageSize:25});
    expect(runPage(139,readRunPage(convertToParamMap({page:'800',pageSize:'7'}))).page).toBe(14);
  });
});
