import { HttpErrorResponse, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialog, MatDialogRef } from '@angular/material/dialog';
import { provideRouter } from '@angular/router';
import { EMPTY, NEVER, throwError } from 'rxjs';
import { apiHeaders, Problem } from '../core/api';
import { AuthService, SessionStore } from '../core/session';
import { DtStreamService } from '../core/stream';
import { FeedControlComponent } from '../shared/feed-control';
import { DtExerciseService, ScopedApi } from './api';
import { AssumptionDialogComponent } from './fusion/assumption';
import { EvidencePanelComponent } from './fusion/evidence';
import { DtFusionService, Evidence, Field } from './fusion/service';
import { Geography } from './geography/geography';
import { DtGeographyService } from './geography/service';

function enter(store:SessionStore) {
  store.establish({actor:'u',csrf:'csrf',expiresAt:Date.now()+120_000,permissions:[],
    grants:['north','yard'].map(exercise=>({exercise,generation:exercise+'-1',version:'1',
      options:[],decisions:[],permissions:exercise==='north'
        ? ['dt.exercise.read','dt.assumption.record','dt.feed.control'] : ['dt.exercise.read'],links:{}}))});
  store.select('north','north-1');
}

describe('Geography refresh ownership',()=>{
  afterEach(()=>vi.unstubAllGlobals());
  it('requests one area snapshot per live signal even if status arrives separately',()=>{
    vi.stubGlobal('matchMedia',()=>({matches:false}));
    vi.stubGlobal('requestAnimationFrame',()=>1);
    vi.stubGlobal('cancelAnimationFrame',vi.fn());
    const changed=signal(1), value=signal({generation:'north-1',status:'open'});
    const snapshot=vi.fn(()=>EMPTY);
    TestBed.configureTestingModule({providers:[
      provideRouter([]),
      {provide:DtStreamService,useValue:{changed,status:{value},connection:signal('online')}},
      {provide:DtExerciseService,useValue:{list:()=>NEVER}},
      {provide:DtGeographyService,useValue:{areas:()=>NEVER,snapshot,remember:vi.fn()}},
    ]}).overrideComponent(Geography,{set:{template:'',imports:[]}});
    enter(TestBed.inject(SessionStore));
    const fixture=TestBed.createComponent(Geography);
    fixture.detectChanges();
    fixture.componentInstance.selectedArea.set('hall');
    changed.set(2);
    fixture.detectChanges();
    expect(snapshot).toHaveBeenCalledWith('hall');
    value.set({...value()});
    fixture.detectChanges();
    expect(snapshot).toHaveBeenCalledOnce();
    changed.set(3);
    fixture.detectChanges();
    expect(snapshot).toHaveBeenCalledTimes(2);
  });
});

describe('Starting a draft during live refresh',()=>{
  it('accepts the current record only and requires fresh evidence before saving',()=>{
    const open=vi.fn(()=>({afterClosed:()=>NEVER}));
    TestBed.configureTestingModule({providers:[
      provideHttpClient(),provideHttpClientTesting(),
      {provide:MatDialog,useValue:{open}},
      {provide:DtStreamService,useValue:{changed:signal(0)}},
      {provide:DtFusionService,useValue:{detail:()=>NEVER}},
    ]});
    enter(TestBed.inject(SessionStore));
    const fixture=TestBed.createComponent(EvidencePanelComponent);
    fixture.componentRef.setInput('recordId','r');
    const panel=fixture.componentInstance;
    const field={field_code:'availability',allowed_values:['unknown']} as Field;
    panel.details.value.set({record:{id:'r',exercise_ref:'TF-02',name:'Hall'}} as Evidence);
    panel.details.state.set('refreshing');
    panel.assume(field);
    expect(open).toHaveBeenCalledOnce();
    expect(panel.ready()).toBe(false);
    panel.details.state.set('stale');
    panel.assume(field);
    panel.details.state.set('refreshing');
    fixture.componentRef.setInput('recordId','another');
    panel.assume(field);
    expect(open).toHaveBeenCalledOnce();
  });
});

describe('Exercise request ownership',()=>{
  beforeEach(()=>{
    TestBed.configureTestingModule({providers:[provideHttpClient(withInterceptors([apiHeaders])),provideHttpClientTesting()]});
    enter(TestBed.inject(SessionStore));
  });
  afterEach(()=>TestBed.inject(HttpTestingController).verify());

  it('never sends an old cold write after leaving and re-entering a scope',()=>{
    const store=TestBed.inject(SessionStore);
    const saved=TestBed.inject(ScopedApi).post('/records/r/assumptions',{value:'unknown'});
    store.leaveExercise();
    store.select('north','north-1');
    const failure=vi.fn();
    saved.subscribe({error:failure});
    const unexpected=TestBed.inject(HttpTestingController).match(()=>true);
    expect(unexpected).toHaveLength(0);
    expect(failure).toHaveBeenCalledOnce();
  });

  it('rejects a success for another generation or record even if the URL was correct',()=>{
    const service=TestBed.inject(DtFusionService);
    const server=TestBed.inject(HttpTestingController);
    for (const mismatch of [{generation:'old'},{entity_id:'other'},{field_code:'other'}]) {
      const success=vi.fn(), failure=vi.fn();
      const body={field_code:'availability',value:'unknown',reason:'Awaiting confirmation'};
      service.assume('r',body).subscribe({next:success,error:failure});
      const request=server.expectOne('/api/v1/dt/exercises/north/records/r/assumptions');
      request.flush({...body,id:'a',basis:'assumed',data_origin:'synthetic',generation:'north-1',entity_id:'r',...mismatch});
      expect(success).not.toHaveBeenCalled();
      expect(failure).toHaveBeenCalledOnce();
    }
  });

  it('does not render an unrelated original report',()=>{
    const success=vi.fn(), failure=vi.fn();
    TestBed.inject(DtFusionService).original('a').subscribe({next:success,error:failure});
    TestBed.inject(HttpTestingController).expectOne('/api/v1/dt/exercises/north/reports/a')
      .flush({id:'b',generation:'north-1',data_origin:'synthetic',basis:'recorded'});
    expect(success).not.toHaveBeenCalled();
    expect(failure).toHaveBeenCalledOnce();
  });

  it('resumes a repaired blocked feed once, scoped to the permitted target and current version',()=>{
    const store=TestBed.inject(SessionStore);
    const fixture=TestBed.createComponent(FeedControlComponent);
    const feed={generation:'north-1',state:'blocked',speed:1,items_sent:8,version:18,
      batch_no:2,last_contact_at:null,last_confirmed_at:null,pause_points_on:true,
      error:'Restore the assigned package',data_origin:'synthetic'};
    const target={id:'north',generation:'north-1',version:42,name:'North',status:'open'};
    const control=fixture.componentInstance;
    fixture.componentRef.setInput('target',target);
    fixture.componentRef.setInput('snapshot',feed);
    fixture.detectChanges();
    const buttons=Array.from<HTMLButtonElement>(fixture.nativeElement.querySelectorAll('button'));
    const resume=buttons.find(button=>button.textContent?.trim()==='Resume after repair');
    expect(resume).toBeDefined();
    control.control('pause');
    resume!.click();
    resume!.click();
    const request=TestBed.inject(HttpTestingController).expectOne('/api/v1/dt/exercises/north/feed/start');
    expect(request.request.method).toBe('POST');
    expect(request.request.headers.get('If-Match')).toBe('"18"');
    expect(request.request.headers.get('X-Generation')).toBe('north-1');
    expect(request.request.headers.get('Idempotency-Key')).toBeTruthy();
    request.flush({...feed,state:'running'});
    fixture.componentRef.setInput('snapshot',{...feed,state:'running',not_responding:true});
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Restore the assigned package');
    control.control('start');
    fixture.componentRef.setInput('snapshot',{...feed,generation:'old'});
    control.control('start');
    fixture.componentRef.setInput('snapshot',feed);
    store.select('yard','yard-1');
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).not.toContain('Resume after repair');
    control.control('start');
    TestBed.inject(HttpTestingController).expectNone(()=>true);
    TestBed.inject(AuthService).store.clear();
  });

  it('does not display a feed from another generation under the current status',()=>{
    const success=vi.fn(), failure=vi.fn();
    TestBed.inject(DtExerciseService).status().subscribe({next:success,error:failure});
    TestBed.inject(HttpTestingController).expectOne('/api/v1/dt/exercises/north/status').flush({
      id:'north',data_origin:'synthetic',generation:'north-1',seq:3,clock_xt:'2026-12-25T09:00:00Z',
      views:['picture'],feed:{generation:'old',data_origin:'synthetic'},
    });
    expect(success).not.toHaveBeenCalled();
    expect(failure).toHaveBeenCalledOnce();
  });
});

describe('Assumption review',()=>{
  function open() {
    const field={field_code:'availability',report_id:'r',allowed_values:['unknown','known_available']};
    const evidence=signal({record:{id:'record',generation:'north-1',fields:[field]},
      evidence:{assumptions:[],conflicts:[]}} as unknown as Evidence);
    const ready=signal(true);
    const refreshProblem=signal<Problem|null>(null);
    const refresh=vi.fn();
    const assume=vi.fn(()=>throwError(()=>new HttpErrorResponse({status:409,error:{code:'ASSUMPTION_CHANGED'}})));
    TestBed.configureTestingModule({providers:[
      {provide:MAT_DIALOG_DATA,useValue:{field,target:'North',evidence,ready,refreshProblem,refresh}},
      {provide:MatDialogRef,useValue:{beforeClosed:()=>NEVER,close:vi.fn()}},
      {provide:DtFusionService,useValue:{assume}},
    ]});
    const store=TestBed.inject(SessionStore);
    enter(store);
    const component=TestBed.createComponent(AssumptionDialogComponent);
    const dialog=component.componentInstance;
    dialog.form.setValue({value:'unknown',reason:'Waiting for another report'});
    return {component,dialog,assume,refresh,ready,refreshProblem,store};
  }

  it('only submits a listed choice and 10–1,000 trimmed characters',()=>{
    const {dialog,assume}=open();
    for (const value of ['invalid','']) {
      dialog.form.controls.value.setValue(value);
      dialog.save();
    }
    dialog.form.controls.value.setValue('known_available');
    for (const reason of ['   123456789   ','X'.repeat(1001)]) {
      dialog.form.controls.reason.setValue(reason);
      dialog.save();
    }
    expect(assume).not.toHaveBeenCalled();
    dialog.form.controls.reason.setValue('  1234567890  ');
    dialog.save();
    expect(assume).toHaveBeenCalledWith('record',expect.objectContaining({value:'known_available',reason:'1234567890'}));
  });

  it('does not recreate a prior draft or submit it after switching to a viewer assignment',()=>{
    const {dialog,store,assume}=open();
    store.select('yard','yard-1');
    dialog.form.controls.reason.setValue('Late input from old dialog');
    dialog.save();
    store.select('north','north-1');
    expect(store.draft()).toBeNull();
    expect(assume).not.toHaveBeenCalled();
  });

  it('retries a failed conflict refresh inside the dialog without discarding the reason',()=>{
    const {component,dialog,refresh,ready,refreshProblem,assume}=open();
    dialog.save();
    expect(refresh).toHaveBeenCalledTimes(1);
    ready.set(false);
    refreshProblem.set({code:'OFFLINE',message:'Unavailable',fields:[]});
    component.detectChanges();
    const buttons=Array.from<HTMLElement>(component.nativeElement.querySelectorAll('button'));
    const retry=buttons.find(item=>item.textContent?.trim()==='Retry evidence');
    expect(retry).toBeDefined();
    retry!.click();
    expect(refresh).toHaveBeenCalledTimes(2);
    dialog.review();
    expect(dialog.changed()).toBe(true);
    dialog.save();
    expect(assume).toHaveBeenCalledTimes(1);
    ready.set(true);
    refreshProblem.set(null);
    dialog.review();
    expect(dialog.changed()).toBe(false);
    expect(dialog.form.controls.reason.value).toBe('Waiting for another report');
  });
});
