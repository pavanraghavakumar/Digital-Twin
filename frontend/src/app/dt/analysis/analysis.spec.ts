import { computed, signal } from '@angular/core';
import { describe, expect, it } from 'vitest';
import { attemptCount, numbers, studyHistory, studyStatus, visibleCells } from './analysis';
import { formatAssumption } from '../planning/state';
import { eligibleEvidence, eligiblePrimary } from '../decisions/form';

describe('scenario analysis', () => {
  it('reconciles pending fixed and Monte Carlo history with terminal batch polls, preserving the page', () => {
    const row={id:'batch',status:'pending'};
    const done={id:row.id,finished:true,cancelled_at:null,failed:0};
    const status=(batch:Parameters<typeof studyStatus>[4])=>
      studyStatus(row,'batches','batches',row.id,batch,null);
    expect(status(null)).toBe('pending');
    expect(status({...done,finished:false})).toBe('pending');
    expect(status(done)).toBe('complete');
    expect(status({...done,failed:2})).toBe('failed');
    expect(status({...done,failed:1,cancelled_at:'2026-12-01T12:00:00Z'})).toBe('cancelled');
    expect(status({...done,id:'earlier'})).toBe('pending');
    expect(studyStatus(row,'batches','batches','other',done,null)).toBe('pending');
    expect(studyStatus(row,'recommendations','batches',row.id,done,null)).toBe('pending');
    expect(row.status).toBe('pending');
  });
  it('uses the selected rehearsal result without replacing unrelated or newer history', () => {
    const row={id:'trial',status:'pending'};
    for(const status of ['complete','failed','mismatched']){
      const result={id:row.id,status};
      expect(studyStatus(row,'rehearsals','rehearsals',row.id,null,result)).toBe(status);
      expect(studyStatus(row,'rehearsals','rehearsals',row.id,null,{...result,id:'other'})).toBe('pending');
      expect(studyStatus({...row,status:'complete'},'rehearsals','rehearsals',row.id,null,result)).toBe('complete');
    }
  });
  it('pluralizes attempts and labels only structured availability assignments', () => {
    expect([0,1,2].map(attemptCount)).toEqual(['0 attempts','1 attempt','2 attempts']);
    expect(formatAssumption('TF-02 availability = known_available')).toMatch(/known available/i);
    expect(formatAssumption('A_1 availability = known_limited')).toMatch(/known limited/i);
    for(const text of ['Keep known_available intact','A notes = known_available','TF-02 availability = known_available pending review']){
      expect(formatAssumption(text)).toBe(text);
    }
  });
  it('follows each opened study and preserves manual history browsing across refreshes', () => {
    const route=signal<{id:string;kind:'batches'|'recommendations'|'rehearsals'}>({
      id:'',kind:'recommendations',
    });
    const {tab,cursor}=studyHistory(computed(()=>route().id),computed(()=>route().kind));
    expect(tab()).toBe('batches');
    route.set({id:'model-1',kind:'recommendations'});
    expect(tab()).toBe('recommendations');
    tab.set('rehearsals');
    cursor.set('older');
    route.update(current=>({...current}));
    expect(tab()).toBe('rehearsals');
    expect(cursor()).toBe('older');
    route.set({id:'model-2',kind:'recommendations'});
    expect(tab()).toBe('recommendations');
    expect(cursor()).toBe('');
    route.set({id:'trial-1',kind:'rehearsals'});
    expect(tab()).toBe('rehearsals');
    tab.set('batches');
    expect(tab()).toBe('batches');
  });
  it('keeps zero and decimal inputs, rejecting a broken distribution in full', () => {
    expect(numbers(' 0, 2.5,10 ')).toEqual([0, 2.5, 10]);
    for (const bad of ['', '2,', '1,,3', '1,  ', '2, -3', '1e5', '0x10', '1,NaN', '9'.repeat(400)]) {
      expect(numbers(bad)).toEqual([]);
    }
  });
  it('combines status and exact case number or partial ID/name without changing the source', () => {
    const first={name:'Lean',sample_id:'Alpha',case_no:1,status:'failed'};
    const next={name:'Fast',sample_id:'Beta',case_no:10,status:'succeeded'};
    const rows=[first,next];
    expect(visibleCells(rows,'','1')).toEqual([first]);
    expect(visibleCells(rows,'failed','FaST')).toEqual([]);
    expect(visibleCells(rows,'succeeded',' ETA ')).toEqual([next]);
    expect(visibleCells(rows,'','ea')).toEqual([first]);
    expect(rows).toEqual([first,next]);
  });
  it('prevents study-only, unmatched or failed projections from being selected for approval', () => {
    const valid = {study_only:false, matched:true, status:'succeeded'};
    expect(eligibleEvidence(valid)).toBe(true);
    expect(eligiblePrimary({...valid,finish_xt:null})).toBe(false);
    expect(eligiblePrimary({...valid,finish_xt:'09:57'})).toBe(true);
    for (const invalid of [{study_only:true}, {matched:false}, {status:'failed'}, {status:'cancelled'}]) {
      expect(eligibleEvidence({...valid,...invalid})).toBe(false);
      expect(eligiblePrimary({...valid,...invalid,finish_xt:'09:57'})).toBe(false);
    }
  });
});
