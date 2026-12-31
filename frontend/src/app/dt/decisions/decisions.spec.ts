import { provideHttpClient } from '@angular/common/http';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of, Subject } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { SessionStore } from '../../core/session';
import { DtStreamService } from '../../core/stream';
import { DtComparisonService } from '../comparisons/service';
import { ReviewPageComponent } from '../review/review';
import { DtReviewService } from '../review/service';
import { DecisionListPageComponent } from './decisions';
import { DtDecisionService } from './service';

const now='2026-12-25T09:30:00.000Z';
function setup(){
  const list=vi.fn().mockReturnValue(of([]));
  const comparisons=vi.fn().mockReturnValue(of([]));
  const replay=vi.fn();
  TestBed.configureTestingModule({providers:[
    provideRouter([]),provideHttpClient(),
    {provide:DtStreamService,useValue:{changed:signal(0),status:{value:signal({clock_xt:now})}}},
    {provide:DtDecisionService,useValue:{list}},
    {provide:DtComparisonService,useValue:{list:comparisons}},
    {provide:DtReviewService,useValue:{timeline:()=>of([]),notes:()=>of([]),replay}},
  ]}).overrideComponent(ReviewPageComponent,{set:{template:'',imports:[]}});
  const store=TestBed.inject(SessionStore);
  store.establish({actor:'viewer',csrf:'token',expiresAt:Date.now()+300000,permissions:[],
    grants:[{exercise:'north',generation:'n1',version:'1',options:[],decisions:[],links:{},permissions:['dt.exercise.read']}]});
  store.select('north','n1');
  return {list,comparisons,replay};
}

describe('Decision evidence totals',()=>{
  it('links to scoped evidence without counting the same projection or plan twice',()=>{
    const {comparisons}=setup();
    const run={run_id:'r1',option_version_id:'v1'};
    comparisons.mockReturnValue(of([
      {id:'older',name:'Earlier',created_at:'2026-12-25T09:00:00Z',runs:[run]},
      {id:'recent',name:'Latest',created_at:now,runs:[run,{...run,run_id:'r2'}]},
    ]));
    const fixture=TestBed.createComponent(DecisionListPageComponent);
    fixture.detectChanges();
    expect(fixture.componentInstance.totals().map(item=>item.count)).toEqual([2,2,1,0]);
    const el=fixture.nativeElement as HTMLElement;
    const cards=el.querySelectorAll('.recent a');
    expect(cards[0]?.getAttribute('href')).toBe('/dt/exercises/north/comparisons/recent?generation=n1');
    expect(cards[0]?.querySelector('time')?.getAttribute('datetime')).toBe(now);
    expect(Array.from(cards,a=>a.querySelector('.projections')?.textContent)).toEqual(['2 projections','1 projection']);
    expect(el.querySelector('app-plan-totals :is(a,button)')).toBeNull();
    expect(el.textContent).toContain('No decision recorded');
  });

  it('uses the active revision for assumptions and the entire history for supporting evidence',()=>{
    const {list,comparisons}=setup();
    list.mockReturnValue(of([
      {id:'d1',current:false,run_ids:['a','b'],outstanding_assumptions:['older'],decided_xt:now},
      {id:'d2',current:true,run_ids:['b','c'],outstanding_assumptions:['one','two'],decided_xt:now},
    ]));
    const fixture=TestBed.createComponent(DecisionListPageComponent);
    fixture.detectChanges();
    expect(fixture.componentInstance.totals().map(item=>item.count)).toEqual([2,1,3,2]);
    expect(comparisons).not.toHaveBeenCalled();
  });

  it('never shows stale snapshot counts while a new cursor time is loading',()=>{
    const {replay}=setup();
    const pending=new Subject<unknown>();
    replay.mockImplementation((at:string)=>at===now?of({at,records:[
      {freshness:'stale'},{freshness:'current'},{freshness:'unreported'},{freshness:'current'},
    ]}):pending);
    const fixture=TestBed.createComponent(ReviewPageComponent);
    fixture.detectChanges();
    const page=fixture.componentInstance;
    expect(page.totals().map(item=>item.count)).toEqual([4,2,1,1]);
    page.at.set(Date.parse(now)-60_000);
    expect(page.totals()).toEqual([]);
    fixture.detectChanges();
    pending.next({at:page.instant(),records:[{freshness:'current'}]});
    expect(page.totals().map(item=>item.count)).toEqual([1,1,0,0]);
  });
});
