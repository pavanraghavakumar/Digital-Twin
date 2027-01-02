import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { of, Subject, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { AuthService } from '../../core/session';
import { AdminApi, type AuditEvent, type Filters, type User } from '../api';
import { RoleDashboardComponent } from './page';

function user(id:string, fields:Partial<User>={}):User {
  return {
    id,username:id,display_name:id+' account',version:1,status:'active',
    must_change_password:false,service_account:false,grants:[],...fields,
  };
}

function event(seq:number, action:string):AuditEvent {
  return {
    seq,action,occurred_at:'2026-12-24T03:04:05Z',actor_role_code:'DT_VIEWER',actor_user_id:'actor-id',
    scope_id:null,exercise_id:null,operation_id:'operation-'+seq,exercise_xt:null,correlation_id:'abc',object_type:'identity',
    object_id:'object-id',previous:{private:'old'},new:{private:'new'},reason:'private details',
  };
}

async function open(view:string, permissions:string[], people:User[]=[], events:AuditEvent[]=[]) {
  const users=vi.fn(() => of({items:people,total:people.length}));
  const audit=vi.fn((filters:Filters) => {
    const action=filters['action'];
    const counts:Record<string,number>={'auth.signed_in':83,'auth.failed':12,'auth.locked':2};
    return of({items:action ? [] : events,total:!events.length ? 0 : action ? counts[action] : 217});
  });
  TestBed.configureTestingModule({providers:[
    provideRouter([{path:'dashboard',component:RoleDashboardComponent,data:{view}}]),
    {provide:AuthService,useValue:{allowed:(permission:string)=>permissions.includes(permission)}},
    {provide:AdminApi,useValue:{users,audit}},
  ]});
  const harness=await RouterTestingHarness.create();
  const page=await harness.navigateByUrl('/dashboard',RoleDashboardComponent);
  const root=harness.routeNativeElement!;
  const metrics=()=>Array.from(root.querySelectorAll('.metrics strong'),el=>el.textContent);
  const render=()=>harness.detectChanges();
  return {page,root,users,audit,metrics,render};
}

describe('Role dashboard',()=>{
  it.each([
    ['administration','core.audit.read'],['audit','core.user.manage'],
    ['administration','core.config.manage'],['other','core.user.manage'],
  ])('does not load %s with only %s',async(view,permission)=>{
    const {page,root,users,audit}=await open(view,[permission]);
    page.refresh();
    expect(users).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
    expect(root.querySelector('.metrics, a')).toBeNull();
  });

  it('shows the built-in installer label and leaves ordinary usernames intact',async()=>{
    const installer='demo-package-installer';
    const {root}=await open('administration',['core.user.manage'],[
      user(installer,{display_name:'Offline package installer',status:'disabled'}),
      user('other',{username:'demo-operator'}),
    ]);
    expect(root.textContent).toContain('Built-in installer');
    expect(root.textContent).not.toContain(installer);
    expect(root.textContent).toContain('@demo-operator');
  });

  it('counts readiness overlaps and distinct role holders',async()=>{
    const grants=['north','south'].map(scope_id=>({
      id:scope_id,scope_id,role_code:'DT_PLANNER',granted_at:'2026-12-20T15:00:00Z',
    }));
    const {root,metrics,users,audit}=await open('administration',['core.user.manage'],[
      user('complete',{grants}),user('disabled',{status:'disabled'}),user('pending',{must_change_password:true}),
    ]);
    expect(users).toHaveBeenCalledWith({limit:'200'});
    expect(audit).not.toHaveBeenCalled();
    expect(metrics()).toEqual(['3','1','1','1']);
    expect(root.querySelector('.metrics a, .metrics button')).toBeNull();
    expect(root.querySelector('.activity li')!.textContent).toContain('pending');
    expect(root.querySelector('dd')!.textContent).toBe('1');
    expect(root.querySelector('dt')!.textContent).toBe('Planner');
  });

  it('omits the exercise shortcuts even for configuration managers',async()=>{
    const {root}=await open('administration',['core.user.manage','core.config.manage'],[user('complete')]);
    expect(root.querySelector('a[href="/admin/role-assignments"]')).not.toBeNull();
    expect(root.querySelector('[aria-label="Exercise administration"]')).toBeNull();
    expect(root.querySelector('a[href="/admin/exercise-operations"]')).toBeNull();
    expect(root.querySelector('a[href="/admin/settings/scenarios"]')).toBeNull();
  });

  it('limits the account preview, labels a partial sample and clears it on denial',async()=>{
    const {page,root,render,users}=await open('administration',['core.user.manage','core.config.manage']);
    expect(root.querySelector('.activity .empty')).not.toBeNull();
    const next=new Subject<{items:User[];total:number}>();
    users.mockReturnValueOnce(next);
    page.refresh();
    render();
    expect(root.querySelector<HTMLButtonElement>('.controls button')!.disabled).toBe(true);
    page.refresh();
    expect(users).toHaveBeenCalledTimes(2);
    next.next({items:Array.from({length:200},(_,i)=>user('entry'+i)),total:230});
    next.complete();
    render();
    expect(root.querySelector('.subtitle')!.textContent).toContain('200 of 230 accounts');
    expect(root.querySelectorAll('.activity .row')).toHaveLength(6);
    users.mockReturnValueOnce(throwError(()=>new HttpErrorResponse({status:403})));
    page.refresh();
    render();
    expect(page.records.state()).toBe('denied');
    expect(root.querySelector('.activity, .metrics')).toBeNull();
    expect(root.textContent).toContain('Retry');
  });

  it('uses a common UTC range and server totals independent of the latest activity sample',async()=>{
    const events=Array.from({length:100},(_,i)=>event(120-i,i<12?'auth.failed':'auth.signed_in'));
    const {root,metrics,users,audit}=await open('audit',['core.audit.read'],[],events);
    expect(users).not.toHaveBeenCalled();
    expect(audit).toHaveBeenCalledTimes(4);
    const first=audit.mock.calls[0]![0];
    expect(Date.parse(first['to_at']!)-Date.parse(first['from_at']!)).toBe(86_400_000);
    for (const [query] of audit.mock.calls) {
      expect(query).toMatchObject({
        from_at:first['from_at'],to_at:first['to_at'],limit:query['action'] ? '1' : '100',
      });
    }
    expect(metrics()).toEqual(['217','83','12','2']);
    expect(root.querySelectorAll('.activity .row')).toHaveLength(6);
    expect(root.querySelector('.chart-card .caption')!.textContent).toContain('100 of 217');
    expect(root.querySelector('dd')!.textContent).toBe('88');
    expect(root.textContent).not.toContain('private');
    expect(root.textContent).not.toContain('actor-id');
    expect(root.querySelector('a[href="/admin/users"]')).toBeNull();
  });

  it('shows an empty window, keeps counts together on a transient failure and retries',async()=>{
    const {page,root,metrics,render,audit}=await open('audit',['core.audit.read']);
    expect(root.querySelector('.activity .empty')).not.toBeNull();
    expect(metrics()).toEqual(['0','0','0','0']);
    audit.mockReturnValueOnce(throwError(()=>new HttpErrorResponse({status:503})));
    page.refresh();
    render();
    expect(page.records.state()).toBe('stale');
    expect(root.querySelector('app-problem-panel')).not.toBeNull();
    root.querySelector<HTMLButtonElement>('.controls button')!.click();
    render();
    expect(page.records.state()).toBe('ready');
    expect(root.querySelector('app-problem-panel')).toBeNull();
  });
});
