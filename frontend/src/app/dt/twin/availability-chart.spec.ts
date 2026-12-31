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
    expect(parts.filter(p=>p.count).map(p=>p.id)).toEqual(['known_limited','known_unavailable']);
    expect(availabilitySegments(summary(1,99999,0,0)).map(p=>p.percent))
      .toEqual(['<0.1%','>99.9%','0%','0%']);
    expect(availabilitySegments(summary(0,0,0,9)).at(-1)).toMatchObject({percent:'100%',id:'unknown'});
  });

  it('keeps the ring geometry, selectable rows and current summary in sync',()=>{
    const fixture=TestBed.createComponent(AvailabilityChartComponent);
    const host=fixture.nativeElement as HTMLElement;
    fixture.componentRef.setInput('summary',summary(7,0,2,1));
    fixture.detectChanges();
    const values=host.querySelectorAll<HTMLElement>('[role=option]');
    expect(Array.from(values,el=>el.getAttribute('aria-label'))).toEqual([
      'Available · 7 of 10 · 70%','Limited · 0 of 10 · 0%','Unavailable · 2 of 10 · 20%','Unknown · 1 of 10 · 10%',
    ]);
    expect(Array.from(values,el=>el.querySelector('strong')?.textContent)).toEqual(['7','0','2','1']);
    for(const option of Array.from(values)){
      expect(option.textContent?.replace(/\s+/g,' ').trim()).toBe(option.getAttribute('aria-label'));
    }
    const faces=()=>Array.from(host.querySelectorAll('.ring path.surface'),path=>path.getAttribute('data-count'));
    expect(faces()).toEqual(['7','2','1']);
    expect(host.querySelectorAll('.ring path[data-domain]')).toHaveLength(6);
    values[3]!.dispatchEvent(Object.assign(new Event('pointerenter'),{pointerType:'mouse'}));
    fixture.detectChanges();
    expect(host.querySelector('output')?.textContent).toContain('1 of 10 · 10%');
    host.querySelector('[role=listbox]')!.dispatchEvent(new Event('pointerleave'));
    fixture.detectChanges();
    expect(host.querySelector('output')?.textContent).toContain('7 of 10 · 70%');
    values[2]!.click();
    fixture.detectChanges();
    expect(values[2]!.classList.contains('inspected')).toBe(true);
    expect(host.querySelector('output')?.textContent).toContain('2 of 10 · 20%');
    fixture.componentRef.setInput('summary',summary(5,0,0,0));
    fixture.detectChanges();
    expect(values[2]!.getAttribute('aria-selected')).toBe('true');
    expect(host.querySelector('output')?.textContent).toContain('0 of 5 · 0%');
    expect(faces()).toEqual(['5']);
    fixture.componentRef.setInput('summary',summary(0,0,0,0));
    fixture.detectChanges();
    expect(host.querySelector('.ring')).toBeNull();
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
