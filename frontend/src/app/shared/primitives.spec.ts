import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import type { Fixture } from '../core/openapi';
import { EffortPipe, ElapsedPipe, ExerciseTimePipe } from './primitives';
import { ReasonDialogComponent } from './reason-dialog';

it('renders effort without inventing zero and displays 24-hour exercise time', () => {
  const pipe = new EffortPipe();
  expect(pipe.transform(null)).toBe('Unknown');
  expect(pipe.transform(0)).toBe('0 staff-minutes');
  expect(pipe.transform(75, true)).toBe('1.25 staff-hours');
  expect(pipe.transform(120, true)).toBe('2.00 staff-hours');
  expect(new ExerciseTimePipe().transform(9 * 3_600_000 + 24 * 60_000)).toBe('09:24');
  expect(new ElapsedPipe().transform(120_000,'remaining')).toContain('remaining');
});

it('keeps a dirty reason and keyboard focus on a live version change', () => {
  const original: Fixture = { id:'x', label:'Record X', version:3, basis:'recorded', staff_minutes:75 };
  const current = signal(original);
  const close = vi.fn();
  TestBed.configureTestingModule({providers:[
    {provide:MAT_DIALOG_DATA,useValue:{ original,current, action:'Save baseline', summary:'Save the selected snapshot.' }},
    {provide:MatDialogRef,useValue:{close}},
  ]});
  const component = TestBed.createComponent(ReasonDialogComponent);
  component.detectChanges();
  const field = component.nativeElement.querySelector('textarea') as HTMLTextAreaElement;
  field.focus();
  field.value = 'Keep my note';
  field.dispatchEvent(new Event('input'));
  current.set({...original,version:4});
  component.detectChanges();
  expect(document.activeElement).toBe(field);
  expect(field.value).toBe('Keep my note');
  expect(component.nativeElement.textContent).toContain('record changed');
  component.componentInstance.confirm();
  expect(close).not.toHaveBeenCalled();
});
