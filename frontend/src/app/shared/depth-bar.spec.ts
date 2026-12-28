import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { barPercent, DepthBarComponent } from './depth-bar';

describe('projected chart bars',()=>{
  it('maps frequencies, counts and very small observations to the same linear scale',()=>{
    expect(barPercent(.6,1)).toBe(60);
    expect(barPercent(3,5)).toBe(60);
    expect(barPercent(1,100_000)).toBeCloseTo(.001,8);
    expect(barPercent(12,10)).toBe(100);
  });

  it('uses no filled area when counts or totals are unavailable',()=>{
    for(const value of [0,null,undefined,-1,NaN,Infinity]) expect(barPercent(value,10)).toBe(0);
    for(const max of [0,-1,NaN,Infinity]) expect(barPercent(1,max)).toBe(0);
  });

  it('scales the front face after an update and removes all filled faces at zero',()=>{
    const fixture=TestBed.createComponent(DepthBarComponent);
    const host:HTMLElement=fixture.nativeElement;
    fixture.componentRef.setInput('value',25);
    fixture.detectChanges();
    expect(host.getAttribute('aria-hidden')).toBe('true');
    expect(host.querySelector('button')).toBeNull();
    expect(host.querySelector<HTMLElement>('.measure')?.style.width).toBe('25%');
    fixture.componentRef.setInput('max',50);
    fixture.detectChanges();
    expect(host.querySelector<HTMLElement>('.measure')?.style.width).toBe('50%');
    fixture.componentRef.setInput('value',50);
    fixture.detectChanges();
    expect(host.querySelector<HTMLElement>('.measure')?.style.width).toBe('100%');
    fixture.componentRef.setInput('value',0);
    fixture.detectChanges();
    expect(host.querySelector('.measure')).toBeNull();
  });
});
