import {provideHttpClient, withInterceptors} from '@angular/common/http';
import {HttpTestingController, provideHttpClientTesting} from '@angular/common/http/testing';
import {TestBed} from '@angular/core/testing';
import {afterEach,describe,expect,it} from 'vitest';
import {apiHeaders} from '../core/api';
import {SessionStore} from '../core/session';
import {FeedControlComponent} from './feed-control';

const base='/api/v1/dt/exercises/training/feed/';
const initial={data_origin:'synthetic',state:'paused',version:1,generation:'g1',items_sent:0,batch_no:0,
  clock_xt:'2026-12-25T08:00:00Z',last_contact_at:null,last_confirmed_at:null,speed:4,pause_points_on:true};
function setup(){
  TestBed.configureTestingModule({providers:[provideHttpClient(withInterceptors([apiHeaders])),provideHttpClientTesting()]});
  const session=TestBed.inject(SessionStore);
  session.establish({actor:'planner',csrf:'csrf',expiresAt:Date.now()+120000,permissions:[],
    grants:[{exercise:'training',generation:'g1',version:'1',options:[],decisions:[],links:{},
      permissions:['dt.exercise.read','dt.feed.control']}]});
  session.select('training','g1');
  const fixture=TestBed.createComponent(FeedControlComponent);
  const component=fixture.componentInstance;
  const target={id:'training',generation:'g1',version:1,name:'Workshop',status:'open'};
  const set=(value:object)=>{
    fixture.componentRef.setInput('snapshot',{...initial,...value});
    fixture.detectChanges();
  };
  fixture.componentRef.setInput('target',target);
  set({});
  const root=fixture.nativeElement as HTMLElement;
  const button=()=>root.querySelector<HTMLButtonElement>('.feed-toggle')!;
  const label=()=>button().textContent?.trim();
  return {fixture,component,target,session,button,label,root,set,http:TestBed.inject(HttpTestingController)};
}

describe('Feed command feedback',()=>{
  afterEach(()=>TestBed.inject(HttpTestingController).verify());
  it('uses the confirmed start immediately, ignores stale reads, and resumes the next batch without resetting',()=>{
    const {fixture,button,component,set,root,label,http}=setup();
    expect(label()).toBe('Start');
    button().click();
    button().click();
    fixture.detectChanges();
    expect(label()).toBe('Starting…');
    expect(button().disabled).toBe(true);
    const start=http.expectOne(base+'start');
    const running={...initial,version:2,state:'running',last_contact_at:new Date().toISOString()};
    start.flush(running);
    fixture.detectChanges();
    expect(label()).toBe('Pause');
    set(initial);
    component.control('start');
    button().dispatchEvent(new MouseEvent('click',{detail:2}));
    http.expectNone(()=>true);
    const checkpoint={version:3,batch_no:1,items_sent:5,clock_xt:'2026-12-25T08:05:00Z'};
    set(checkpoint);
    expect(label()).toBe('Resume');
    expect(root.textContent).toContain('Batch 1 confirmed');
    expect(root.textContent).toContain('Paused at 08:05:00');
    button().click();
    fixture.detectChanges();
    expect(label()).toBe('Resuming…');
    const resume=http.expectOne(base+'start');
    expect(resume.request.headers.get('If-Match')).toBe('"3"');
    set({...checkpoint,version:5,batch_no:2,clock_xt:'2026-12-25T08:10:00Z'});
    resume.flush({...running,version:4});
    fixture.detectChanges();
    expect(label()).toBe('Resume');
    expect(root.textContent).toContain('Batch 2 confirmed');
    expect(root.textContent).toContain('Paused at 08:10:00');
  });
  it('waits for confirmation before allowing another action and respects the manual clock',()=>{
    const {fixture,button,component,target,label,set,http}=setup();
    set({state:'running'});
    button().click();
    http.expectOne(base+'pause').flush({...initial,version:2,state:'pausing'});
    fixture.detectChanges();
    expect(label()).toBe('Pausing…');
    expect(button().disabled).toBe(true);
    set({version:3,last_contact_at:new Date().toISOString()});
    expect(label()).toBe('Resume');
    fixture.componentRef.setInput('target',{...target,clock_state:'running'});
    fixture.detectChanges();
    expect(button().disabled).toBe(true);
    component.control('start');
    http.expectNone(()=>true);
  });
  it('cannot apply an accepted action after the operator leaves its exercise',()=>{
    const {fixture,session,button,root,http}=setup();
    button().click();
    const start=http.expectOne(base+'start');
    session.clear();
    start.flush({...initial,version:2,state:'running'});
    fixture.detectChanges();
    expect(root.querySelector('.feed-toggle')).toBeNull();
    expect(root.textContent).not.toContain('Feed Running');
  });
});
