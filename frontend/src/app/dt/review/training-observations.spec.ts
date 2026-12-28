import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { describe, expect, it, vi } from 'vitest';
import { SessionStore } from '../../core/session';
import { TrainingObservationsComponent } from './training-observations';

const clock='2026-12-25T14:11:00Z';
const path='/api/v1/dt/exercises/air/executions/active/observations';
const status={code:'EX-AIR-01',package_version:'1.1.0',id:'air',generation:'g1',status:'open',
  feed:{state:'paused',generation:'g1'},clock_state:'paused',clock_xt:clock};
const review={
  generation:'g1',decision:{current:true,id:'d',primary_run_id:'r',option_version_id:'v',plan_name:'Reporting check'},
  execution:{state:'active',id:'active',decision_id:'d',run_id:'r',option_version_id:'v',attempt_no:1,started_xt:'2026-12-25T14:08:00Z'},
  activities:[{activity_code:'CHECK',projected_finish_xt:'2026-12-25T14:10:00Z',projected_staff_min:2}],
};

function screen(write=true){
  TestBed.configureTestingModule({providers:[provideRouter([]),provideHttpClient(),provideHttpClientTesting()]});
  const store=TestBed.inject(SessionStore);
  store.establish({actor:'tester',csrf:'token',expiresAt:Date.now()+300000,permissions:[],
    grants:[{exercise:'air',generation:'g1',version:'1',options:[],decisions:[],links:{},
      permissions:['dt.exercise.read',...(write?['dt.update.apply']:[])]}]});
  store.select('air','g1');
  const http=TestBed.inject(HttpTestingController);
  const fixture=TestBed.createComponent(TrainingObservationsComponent);
  fixture.componentRef.setInput('status',status);
  fixture.componentRef.setInput('review',review);
  fixture.componentRef.setInput('current',true);
  fixture.detectChanges();
  const host=fixture.nativeElement as HTMLElement;
  const component=fixture.componentInstance;
  const saved=vi.fn();
  component.saved.subscribe(saved);
  const button=(name:string)=>[...host.querySelectorAll('button')].find(b=>b.textContent.trim()===name)!;
  const click=(name:string)=>{button(name).click();fixture.detectChanges();};
  const fill=(selector:string,value:string)=>{
    const f=host.querySelector<HTMLInputElement>(selector)!;
    f.value=value;
    f.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  };
  const prepare=()=>{
    click('Record training observations');
    expect(button('Review observations').disabled).toBe(true);
    for(const field of host.querySelectorAll<HTMLInputElement>('input,textarea'))expect(field.value).toBe('');
    fill('input[type=datetime-local]','2026-12-25T14:10:18');
    fill('input[type=number]','4');
    fill('textarea','  Read the exercise desk register. ');
    click('Review observations');
    expect(button('Save observations').disabled).toBe(true);
    component.save();
    http.expectNone(path);
    host.querySelector<HTMLInputElement>('input[type=checkbox]')!.click();
    fixture.detectChanges();
  };
  return {component,fixture,host,http,button,click,prepare,saved};
}

describe('Training observation review and confirmation',()=>{
  it('submits only manually entered observations for the confirmed scoped attempt and validates the receipt',()=>{
    const {prepare,click,component,http,saved,fixture,host}=screen();
    prepare();
    click('Save observations');
    component.save();
    const req=http.expectOne({method:'POST',url:path});
    expect(req.request.headers.get('Idempotency-Key')).toBeTruthy();
    expect(req.request.headers.get('X-Generation')).toBe('g1');
    expect(req.request.body).toEqual({decision_id:'d',run_id:'r',observations:[
      {activity_code:'CHECK',completed_xt:'2026-12-25T14:10:18.000Z',staff_min:4,summary:'Read the exercise desk register.'},
    ]});
    req.flush({data_origin:'synthetic',generation:'g1',execution_id:'active',imported_count:1});
    fixture.detectChanges();
    expect(saved).toHaveBeenCalledOnce();
    expect(host.textContent).toContain('Training observations saved.');
    http.verify();
  });

  it('does not offer observation entry to a read-only participant',()=>{
    const {host,component,http}=screen(false);
    expect(host.querySelector('button')).toBeNull();
    component.start();
    component.save();
    http.verify();
  });

  it('requires a new review when the paused interval changes',()=>{
    const {prepare,component,fixture,http}=screen();
    prepare();
    fixture.componentRef.setInput('status',{...status,clock_xt:'2026-12-25T14:12:00Z'});
    fixture.detectChanges();
    expect(component.confirmed()).toBe(false);
    expect(component.phase()).toBe('idle');
    component.save();
    http.verify();
  });

  it('rejects a receipt for another execution and keeps the draft available without automatic retry',()=>{
    const {prepare,click,http,fixture,host,button,saved}=screen();
    prepare();
    click('Save observations');
    http.expectOne(path).flush({data_origin:'synthetic',generation:'g1',execution_id:'wrong',imported_count:1});
    fixture.detectChanges();
    expect(saved).not.toHaveBeenCalled();
    expect(button('Save observations').disabled).toBe(true);
    click('Edit observations');
    expect(host.querySelector('textarea')!.value).toContain('Read the exercise desk register.');
    http.verify();
  });
});
