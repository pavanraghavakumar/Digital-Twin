import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { provideRouter } from '@angular/router';
import { describe, expect, it, vi } from 'vitest';
import { SessionStore } from '../../core/session';
import { DtStreamService } from '../../core/stream';
import { OriginalReportDialogComponent } from '../fusion/report';
import { AreaChangesComponent, positionChange } from './area-changes';

const endpoint='/api/v1/dt/exercises/north/changes';
const move={
  id:'move',exercise_id:'g1',field_code:'area',entity_id:'unit-1',exercise_ref:'U1',name:'Room',
  old_value:'West',new_value:'East',cause_report_id:'receipt-1',source:'Desk',
  observed_xt:'2026-12-25T09:26:00Z',received_xt:'2026-12-25T09:40:00Z',
  previous_point_m:[0,20,0],position_action:'cleared' as const,applied_to_current:true,
};
const page={data_origin:'synthetic',generation:'g1',committed_seq:4,
  items:[move],total:2,next_cursor:'older'};

function setup(){
  const changed=signal(0);
  const close=vi.fn(),open=vi.fn(()=>({close}));
  TestBed.configureTestingModule({providers:[
    provideRouter([]),provideHttpClient(),provideHttpClientTesting(),
    {provide:DtStreamService,useValue:{changed}},{provide:MatDialog,useValue:{open}},
  ]});
  const http=TestBed.inject(HttpTestingController);
  const store=TestBed.inject(SessionStore);
  store.establish({actor:'reader',csrf:'token',expiresAt:Date.now()+300000,permissions:[],
    grants:[{exercise:'north',generation:'g1',version:'1',options:[],decisions:[],links:{},
      permissions:['dt.exercise.read']}]});
  store.select('north','g1');
  const fixture=TestBed.createComponent(AreaChangesComponent);
  fixture.componentRef.setInput('generation','g1');
  fixture.detectChanges();
  const root=fixture.nativeElement as HTMLElement;
  const toggle=(on:boolean)=>{
    const details=root.querySelector('details')!;
    details.open=on;
    details.dispatchEvent(new Event('toggle'));
    fixture.detectChanges();
  };
  const read=()=>http.expectOne(request=>request.url===endpoint);
  const press=(text:string)=>Array.from(root.querySelectorAll('button')).find(b=>b.textContent.trim()===text)!.click();
  return {fixture,root,http,store,changed,toggle,read,press,open,close};
}

describe('area evidence disclosure',()=>{
  it('loads only while open, pins scope, and discards stale pages after a committed change',()=>{
    const {fixture,root,http,changed,toggle,read,press}=setup();
    changed.set(1);fixture.detectChanges();http.verify();
    toggle(true);
    const first=read();
    expect(first.request.headers.get('X-Generation')).toBe('g1');
    expect(first.request.params.get('field')).toBe('area');
    expect(first.request.params.get('limit')).toBe('6');
    first.flush(page);fixture.detectChanges();
    expect(root.textContent).toContain('West → East');
    expect(root.textContent).toContain('U1 · Room');
    expect(root.textContent).toContain('Position cleared · was (0, 20, 0) m');
    press('Older changes');
    const old=read();
    expect(old.request.params.get('cursor')).toBe('older');
    changed.set(2);fixture.detectChanges();
    expect(old.cancelled).toBe(true);
    const latest=read();
    expect(latest.request.params.has('cursor')).toBe(false);
    latest.flush({...page,items:[],total:0,next_cursor:null});fixture.detectChanges();
    expect(root.textContent).toContain('No area changes');
    toggle(false);changed.set(3);fixture.detectChanges();http.verify();
  });
  it('retries a failed page, distinguishes unapplied evidence and drops it with authority',()=>{
    const {fixture,root,http,store,toggle,read,press,open,close}=setup();
    toggle(true);
    read().flush({}, {status:503,statusText:'Offline'});fixture.detectChanges();
    press('Retry area changes');
    read().flush({...page,items:[{...move,applied_to_current:false,position_action:'retained'}]});
    fixture.detectChanges();
    expect(root.textContent).toContain('History only');
    const selected=vi.fn();
    fixture.componentInstance.select.subscribe(selected);
    press('View record');expect(selected).toHaveBeenCalledWith('unit-1');
    press('Original report');
    expect(open).toHaveBeenCalledWith(OriginalReportDialogComponent,expect.objectContaining({data:'receipt-1'}));
    store.clear();fixture.detectChanges();
    expect(close).toHaveBeenCalled();
    expect(root.textContent).not.toContain('West');
    http.verify();
  });
  it('shows both local points when a move supplies replacement coordinates',()=>{
    expect(positionChange({...move,position_action:'replaced',replacement_point_m:[8,0,1]}))
      .toBe('Position replaced · (0, 20, 0) m → (8, 0, 1) m');
  });
});
