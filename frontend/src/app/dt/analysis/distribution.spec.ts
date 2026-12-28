import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { DistributionComponent, distribution, projectDistribution } from './distribution';

const sparse=[{value:0,count:1},{value:27,count:2},{value:95,count:4}];

describe('observed case distribution',()=>{
  it('keeps sparse values distinct and uses a common zero baseline with proportional front faces',()=>{
    const plot=projectDistribution(distribution(sparse,7)!,320,1);
    expect(plot.columns.map(column=>column.value)).toEqual([0,27,95]);
    expect(plot.selected).toEqual({value:27,count:2});
    expect(plot.ticks.map(tick=>tick.count)).toEqual([0,1,2,3,4]);
    const baseline=plot.ticks[0]!.line;
    const heights=plot.columns.map(column=>baseline-column.top);
    expect(heights).toEqual([28,56,112]);
    for(const column of plot.columns){
      for(const face of [column.front,column.upper,column.side]){
        const points=face.split(' ').map(point=>point.split(',').map(Number));
        expect(points).toHaveLength(4);
        expect(points.every(([x,y])=>x!>=plot.left && x!<=315 && y!>=0 && y!<=baseline)).toBe(true);
      }
    }
  });

  it('supports one observation without empty bins or zero-height geometry',()=>{
    const single=projectDistribution(distribution([{value:0,count:1}],1)!,135,0);
    expect(single.ticks.map(t=>t.count)).toEqual([0,1]);
    expect(single.columns).toHaveLength(1);
    expect(single.columns[0]!.top).toBeLessThan(single.ticks[0]!.line);
  });

  it('rejects impossible counts, missing fields, duplicate observations and totals that disagree',()=>{
    expect(distribution([],0)).toBeNull();
    expect(distribution(sparse,8)).toBeNull();
    expect(distribution(sparse,6)).toBeNull();
    expect(distribution([{value:9,count:1},{value:9,count:1}],2)).toBeNull();
    expect(distribution([{count:1}],1)).toBeNull();
    for(const invalid of [NaN,Infinity,-1,0.5]){
      expect(distribution([{value:invalid,count:1}],1)).toBeNull();
      expect(distribution([{value:1,count:invalid}],1)).toBeNull();
    }
  });

  it('bounds DOM work and uses the full-set scale even when the peak is on a different page',()=>{
    const series=distribution(Array.from({length:2000},(_,value)=>({value,count:value===1999?15:1})),2014)!;
    const first=projectDistribution(series,210,0);
    const last=projectDistribution(series,210,1999);
    expect(first.ticks).toEqual(last.ticks);
    expect(first.columns.length).toBeLessThanOrEqual(4);
    expect(last.end).toBe(2000);
    expect(last.selected.count).toBe(15);
    expect(projectDistribution(series,1920,0).columns.length).toBe(12);
  });

  it('inspects via pointer and keys, tracks a value through inserts, and clears hidden or invalid data',()=>{
    const fixture=TestBed.createComponent(DistributionComponent);
    const root:HTMLElement=fixture.nativeElement;
    const chart=fixture.componentInstance;
    fixture.componentRef.setInput('label','Completion minutes');
    fixture.componentRef.setInput('unit','min');
    fixture.componentRef.setInput('values',sparse);
    fixture.componentRef.setInput('total',7);
    chart.width.set(280);
    fixture.detectChanges();
    const targets=()=>root.querySelectorAll<HTMLButtonElement>('button.inspect');
    targets()[1]!.click();
    fixture.detectChanges();
    expect(targets()[1]!.getAttribute('aria-pressed')).toBe('true');
    expect(root.querySelector('meter')?.value).toBe(2);
    expect(root.querySelector('meter')?.max).toBe(7);
    const updated=[sparse[0]!,{value:10,count:1},...sparse.slice(1)];
    fixture.componentRef.setInput('values',updated);
    fixture.componentRef.setInput('total',8);
    fixture.detectChanges();
    expect(chart.chart()?.selected.value).toBe(27);
    chart.width.set(125);
    fixture.detectChanges();
    expect(targets().length).toBeLessThanOrEqual(2);
    targets()[0]!.dispatchEvent(new KeyboardEvent('keydown',{key:'End'}));
    fixture.detectChanges();
    expect(chart.chart()?.selected.value).toBe(95);
    expect(root.querySelector('meter')?.value).toBe(4);
    chart.width.set(0);
    fixture.detectChanges();
    expect(root.querySelector('svg')).toBeNull();
    chart.width.set(240);
    fixture.componentRef.setInput('total',9);
    fixture.detectChanges();
    expect(root.querySelector('meter')).toBeNull();
    expect(root.textContent).toContain('Distribution unavailable');
  });
});
