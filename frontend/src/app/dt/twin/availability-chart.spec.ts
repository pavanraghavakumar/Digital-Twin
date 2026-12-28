import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { availabilitySegments, AvailabilityChartComponent } from './availability-chart';

function summary(available:number,limited:number,unavailable:number,unknown:number) {
  return {total:available+limited+unavailable+unknown, counts:{
    known_available:available,known_limited:limited,known_unavailable:unavailable,unknown,
  }};
}

describe('Availability by record',()=>{
  it('keeps raw counts for geometry, rounds only the labels and never extrudes empty categories',()=>{
    expect(availabilitySegments(summary(0,0,0,0))).toEqual([]);
    const parts=availabilitySegments(summary(0,1,2,0));
    expect(parts.map(p=>p.count)).toEqual([0,1,2,0]);
    expect(parts.map(p=>p.percent)).toEqual(['0%','33.3%','66.7%','0%']);
    expect(parts.filter(p=>p.end).map(p=>p.key)).toEqual(['known_unavailable']);
    expect(availabilitySegments(summary(1,99999,0,0)).map(p=>p.percent))
      .toEqual(['<0.1%','>99.9%','0%','0%']);
    expect(availabilitySegments(summary(0,0,0,9)).at(-1)).toMatchObject({percent:'100%',end:true});
  });

  it('connects the plotted values to a passive count legend, pointer selection and current summary',()=>{
    const fixture=TestBed.createComponent(AvailabilityChartComponent);
    const host=fixture.nativeElement as HTMLElement;
    fixture.componentRef.setInput('summary',summary(7,0,2,1));
    fixture.detectChanges();
    const labels=host.querySelectorAll<HTMLElement>('.counts li');
    expect(Array.from(labels,li=>li.textContent?.trim())).toEqual(['7 Available','0 Limited','2 Unavailable','1 Unknown']);
    expect(host.querySelector('.counts :is(button,a,[tabindex])')).toBeNull();
    const values=host.querySelectorAll<HTMLElement>('[role=option]');
    expect(Array.from(values,el=>el.style.flexGrow)).toEqual(['7','0','2','1']);
    expect(host.querySelectorAll('.scale span')).toHaveLength(5);
    values[3]!.dispatchEvent(Object.assign(new Event('pointerenter'),{pointerType:'mouse'}));
    fixture.detectChanges();
    expect(host.querySelector('output')?.textContent).toContain('1 of 10 · 10%');
    host.querySelector('[role=listbox]')!.dispatchEvent(new Event('pointerleave'));
    fixture.detectChanges();
    expect(host.querySelector('output')?.textContent).toContain('7 of 10 · 70%');
    values[2]!.click();
    fixture.detectChanges();
    expect(labels[2]!.classList.contains('inspected')).toBe(true);
    expect(host.querySelector('output')?.textContent).toContain('2 of 10 · 20%');
    fixture.componentRef.setInput('summary',summary(5,0,0,0));
    fixture.detectChanges();
    expect(values[2]!.getAttribute('aria-selected')).toBe('true');
    expect(host.querySelector('output')?.textContent).toContain('0 of 5 · 0%');
    expect(host.querySelectorAll('.end')).toHaveLength(1);
    expect(values[0]!.classList.contains('end')).toBe(true);
  });

  it('inspects zero and narrow segments by keyboard and touch controls in the same order',()=>{
    const fixture=TestBed.createComponent(AvailabilityChartComponent);
    fixture.componentRef.setInput('summary',summary(99999,0,0,1));
    fixture.detectChanges();
    const host=fixture.nativeElement as HTMLElement;
    const bar=host.querySelector<HTMLElement>('[role=listbox]')!;
    const press=(key:string)=>{
      bar.dispatchEvent(new KeyboardEvent('keydown',{key}));
      fixture.detectChanges();
      return bar.getAttribute('aria-activedescendant');
    };
    expect(press('ArrowRight')).toBe('availability-known_limited');
    expect(press('End')).toBe('availability-unknown');
    expect(host.querySelector('output')?.textContent).toContain('<0.1%');
    expect(press('Home')).toBe('availability-known_available');
    expect(press('ArrowLeft')).toBe('availability-unknown');
    expect(press('Tab')).toBe('availability-unknown');
    host.querySelector<HTMLButtonElement>('[aria-label="Next availability status"]')!.click();
    fixture.detectChanges();
    expect(bar.getAttribute('aria-activedescendant')).toBe('availability-known_available');
    host.querySelector<HTMLButtonElement>('[aria-label="Previous availability status"]')!.click();
    fixture.detectChanges();
    expect(bar.getAttribute('aria-activedescendant')).toBe('availability-unknown');
  });
});
