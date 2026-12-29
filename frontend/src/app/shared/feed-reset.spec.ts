import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { Subject } from 'rxjs';
import { afterEach, describe, expect, it } from 'vitest';
import { apiHeaders } from '../core/api';
import { SessionStore } from '../core/session';
import { FeedControlComponent } from './feed-control';

describe('Exercise reset during the confirmation close animation',()=>{
  const target={id:'north',generation:'n1',name:'North',code:'EX-NORTH',status:'open',version:42};
  const directory='/api/v1/dt/exercises';
  const endpoint=directory+'/north/feed/reset';

  function open(){
    const closed=new Subject<boolean>();
    TestBed.configureTestingModule({providers:[
      provideHttpClient(withInterceptors([apiHeaders])),provideHttpClientTesting(),
      {provide:MatDialog,useValue:{open:()=>({afterClosed:()=>closed})}},
    ]});
    const store=TestBed.inject(SessionStore);
    store.establish({actor:'planner',csrf:'csrf',expiresAt:Date.now()+120_000,permissions:[],
      grants:[{exercise:'north',generation:'n1',version:'1',options:[],decisions:[],links:{},
        permissions:['dt.exercise.read','dt.feed.control','dt.exercise.reset']}]});
    store.select('north','n1');
    const fixture=TestBed.createComponent(FeedControlComponent);
    const ref=fixture.componentRef, control=fixture.componentInstance;
    ref.setInput('target',target);
    ref.setInput('snapshot',{generation:'n1',state:'paused',speed:1,version:8});
    control.reset();
    ref.setInput('available',false);
    ref.setInput('refreshingOnline',true);
    return {ref,control,store,closed,http:TestBed.inject(HttpTestingController)};
  }
  afterEach(()=>TestBed.inject(HttpTestingController).verify());

  it('rechecks the exact online generation once and keeps feed commands disabled',()=>{
    const {control,closed,http}=open();
    expect(control.disabled()).toBe(true);
    control.control('start');
    http.expectNone(()=>true);
    closed.next(true);
    http.expectNone(endpoint);
    http.expectOne(directory).flush({data_origin:'synthetic',items:[target]});
    const post=http.expectOne(endpoint);
    expect(post.request.method).toBe('POST');
    expect(post.request.body).toEqual({confirm:'North'});
    expect(post.request.headers.get('X-Generation')).toBe('n1');
    expect(post.request.headers.get('If-Match')).toBe('"42"');
    expect(post.request.headers.get('Idempotency-Key')).toBeTruthy();
    // A competing reset after the recheck must be surfaced without a retry.
    post.flush({code:'TARGET_CHANGED'},{status:409,statusText:'Conflict'});
    expect(control.busy()).toBe(false);
    expect(control.error()?.code).toBe('TARGET_CHANGED');
    http.expectNone(endpoint);
  });

  it('never writes if the authoritative directory has advanced',()=>{
    const {closed,http,control}=open();
    closed.next(true);
    http.expectOne(directory).flush({data_origin:'synthetic',items:[{...target,version:43}]});
    expect(control.error()?.code).toBe('TARGET_CHANGED');
    http.expectNone(endpoint);
  });

  it.each(['cancel','offline','revoked','generation','snapshot','version','name','status','mode'])(
    'does not apply an old confirmation after %s',reason=>{
      const {ref,store,control,closed,http}=open();
      if(reason==='offline')ref.setInput('refreshingOnline',false);
      if(reason==='revoked')store.invalidateScope();
      if(reason==='generation')ref.setInput('target',{...target,generation:'n2'});
      if(reason==='snapshot')ref.setInput('snapshot',null);
      if(reason==='version')ref.setInput('target',{...target,version:43});
      if(reason==='name')ref.setInput('target',{...target,name:'New north'});
      if(reason==='status')ref.setInput('target',{...target,status:'closed'});
      if(reason==='mode')ref.setInput('management',true);
      closed.next(reason!=='cancel');
      http.expectNone(()=>true);
      if(reason==='cancel')expect(control.error()).toBeNull();
      else expect(control.error()?.message).toContain('No reset was requested');
    });
});
