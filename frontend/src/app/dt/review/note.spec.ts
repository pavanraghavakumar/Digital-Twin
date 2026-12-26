import { provideHttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { provideRouter } from '@angular/router';
import { NEVER, Subject } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { SessionStore } from '../../core/session';
import { DtStreamService } from '../../core/stream';
import { ReviewNoteDialogComponent, type NoteTarget } from './note';
import { DtReviewService } from './service';

function note(target:NoteTarget,write=true){
  const owners=new Subject<{id:string;username:string}[]>();
  const save=vi.fn(()=>NEVER);
  TestBed.configureTestingModule({providers:[
    provideRouter([]),provideHttpClient(),
    {provide:MAT_DIALOG_DATA,useValue:target},
    {provide:MatDialogRef,useValue:{close:vi.fn()}},
    {provide:DtStreamService,useValue:{}},
    {provide:DtReviewService,useValue:{owners:()=>owners,save}},
  ]});
  const store=TestBed.inject(SessionStore);
  store.establish({actor:'reviewer',csrf:'token',expiresAt:Date.now()+300000,permissions:[],
    grants:[{exercise:'north',generation:'n1',version:'1',options:[],decisions:[],links:{},
      permissions:['dt.exercise.read',...(write?['dt.review.write']:[])]}]});
  store.select('north','n1');
  const fixture=TestBed.createComponent(ReviewNoteDialogComponent);
  fixture.detectChanges();
  const dialog=fixture.componentInstance;
  dialog.form.patchValue({body:'Review the original report.'});
  return {dialog,fixture,owners,save};
}

describe('Review note target and owner validation',()=>{
  it.each([{label:'No target'},{label:'Ambiguous',decision_id:'d',event_entity_id:'e'}])(
    'prevents an invalid target from reaching the write service ($label)',target=>{
      const {dialog,fixture,save}=note(target);
      dialog.save();
      expect(save).not.toHaveBeenCalled();
      expect(fixture.nativeElement.textContent).toContain('Choose one decision or event');
    });

  it('waits for assignments, retains the draft and prevents reassignment to a stale owner',()=>{
    const {dialog,fixture,owners,save}=note({label:'Plan',decision_id:'d'});
    dialog.form.patchValue({kind:'follow_up',owner:'former-owner',due:'2027-01-15'});
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('button[type="submit"]').disabled).toBe(true);
    dialog.save();
    expect(save).not.toHaveBeenCalled();
    owners.next([{id:'current',username:'Current owner'}]);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('The previous owner is unavailable');
    dialog.save();
    expect(save).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(fixture.nativeElement.querySelector('[formControlName="owner"]'));
    dialog.form.patchValue({owner:'current'});
    dialog.save();
    expect(save).toHaveBeenCalledWith(expect.objectContaining({body:'Review the original report.',
      decision_id:'d',event_entity_id:null,due_date:'2027-01-15',owner_user_id:'current'}));
  });

  it('rejects a direct submit from a read-only participant',()=>{
    const {dialog,save}=note({label:'Receipt',event_entity_id:'e'},false);
    dialog.save();
    expect(save).not.toHaveBeenCalled();
  });
});
