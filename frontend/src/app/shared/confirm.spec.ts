import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA } from '@angular/material/dialog';
import { describe, expect, it } from 'vitest';
import { ConfirmTargetComponent } from './confirm';

describe('Decision confirmation',()=>{
  it('keeps the title and actions outside scrollable evidence and disables stale approval',()=>{
    const current=signal(true);
    const data={title:'Record decision?',action:'Record decision',current,detail:{
      context:'Training',heading:'Plan 1',metrics:[{label:'Staff-minutes',value:'130'}],
      fields:[{label:'Rationale',value:'Complete before the deadline.'}],
      evidence:['Primary run','Supporting run'],
    }};
    TestBed.configureTestingModule({providers:[{provide:MAT_DIALOG_DATA,useValue:data}]});
    const fixture=TestBed.createComponent(ConfirmTargetComponent);
    fixture.detectChanges();
    const host=fixture.nativeElement as HTMLElement;
    const scroll=host.querySelector('mat-dialog-content')!;
    expect(host.classList.contains('decision-dialog')).toBe(true);
    expect(scroll.getAttribute('tabindex')).toBe('0');
    expect(scroll.querySelector('h2,mat-dialog-actions')).toBeNull();
    expect(scroll.querySelector('details')?.textContent).toContain('Supporting run');
    const confirm=host.querySelector<HTMLButtonElement>('mat-dialog-actions button.primary')!;
    expect(confirm.disabled).toBe(false);
    current.set(false);
    fixture.detectChanges();
    expect(confirm.disabled).toBe(true);
    expect(host.querySelector('mat-dialog-actions [role=alert]')).toBeTruthy();
  });
});
