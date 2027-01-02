import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { describe, expect, it } from 'vitest';
import { SessionStore } from '../core/session';
import { ExerciseCalendar, exerciseInput, exerciseLabel, inputInstant } from './exercise-time';

describe('Exercise calendar',()=>{
  it('uses the local date at Start and preserves the exact stored instant when editing',()=>{
    const start=new Date(2027,0,2,23,58,12).valueOf();
    const raw=Date.parse('2027-01-02T07:51:12Z');
    const offset=start-raw;
    const pause=new Date(raw+300_000).toISOString();
    expect(exerciseLabel(pause,offset,true,true)).toBe('2027-01-03 00:03:12');
    expect(exerciseInput(pause,offset)).toBe('2027-01-03T00:03:12');
    expect(inputInstant('2027-01-03T00:03:12',offset)).toBe(pause);
    expect(inputInstant('2027-02-30T08:00',offset)).toBeNull();
    expect(inputInstant('',offset)).toBeNull();
  });
  it('handles a zero offset as local and keeps old, unanchored records on their stored calendar',()=>{
    const local=new Date(2027,0,2,14,25).toISOString();
    expect(exerciseLabel(local,0)).toBe('14:25');
    expect(exerciseInput('2026-12-25T08:05:00Z',null)).toBe('2026-12-25T08:05');
    expect(inputInstant('2026-12-25T08:05',null)).toBe('2026-12-25T08:05:00.000Z');
    expect(exerciseLabel('2026-12-25T08:05:00Z',undefined)).toBe('08:05');
    expect(exerciseLabel(null,0)).toBe('Unknown');
  });
  it('ignores late status responses after the user switches exercises',()=>{
    const scope=signal<{generation:string}|null>({generation:'one'});
    TestBed.configureTestingModule({providers:[{provide:SessionStore,useValue:{scope}}]});
    const calendar=TestBed.inject(ExerciseCalendar);
    calendar.set('one',1000);
    expect(calendar.offset()).toBe(1000);
    scope.set({generation:'two'});
    expect(calendar.offset()).toBeNull();
    calendar.set('two',2000);
    calendar.set('one',3000);
    expect(calendar.offset()).toBe(2000);
    scope.set(null);
    expect(calendar.offset()).toBeNull();
  });
});
