import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { ActivatedRoute, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { AuthService } from '../../core/session';
import { DtExerciseService } from '../../dt/api';
import { AdminApi, Grant, User } from '../api';
import { ManagementViewComponent } from './page';

function load(view:string, permissions:string[]) {
  const person:User={id:'u1',username:'first',display_name:'First',status:'active',version:1,
    service_account:false,must_change_password:false,grants:[]};
  const users=vi.fn(()=>of({items:[person],total:1,next_cursor:null,scopes:[]}));
  const management=vi.fn(()=>of({items:[],total:0,next_cursor:null}));
  const open=vi.fn(()=>({afterClosed:()=>of(undefined)}));
  TestBed.configureTestingModule({providers:[
    {provide:ActivatedRoute,useValue:{snapshot:{data:{view}}}},
    {provide:AuthService,useValue:{allowed:(permission:string)=>permissions.includes(permission)}},
    {provide:AdminApi,useValue:{users}},
    {provide:DtExerciseService,useValue:{management}},
    {provide:MatDialog,useValue:{open}},
  ]});
  const page=TestBed.runInInjectionContext(()=>new ManagementViewComponent());
  return {page,users,management,person,open};
}

describe('management view access',()=>{
  it.each([
    ['role-assignments','core.config.manage'],
    ['account-readiness','core.role.manage'],
    ['exercise-operations','core.user.manage'],
    ['unknown','core.user.manage'],
  ])('makes no request for %s with only %s', (view,permission)=>{
    const {page,users,management}=load(view,[permission]);
    page.refresh();
    page.find();
    expect(page.permitted()).toBe(false);
    expect(users).not.toHaveBeenCalled();
    expect(management).not.toHaveBeenCalled();
  });

  it('searches only the user directory and prevents grant actions without role management',()=>{
    const {page,users,management,person,open}=load('account-readiness',['core.user.manage']);
    page.query.set(' first ');
    page.find();
    expect(users).toHaveBeenLastCalledWith({q:'first'});
    expect(management).not.toHaveBeenCalled();
    page.open('grant',person);
    expect(open).not.toHaveBeenCalled();
    page.open('edit',person);
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('refuses actions with stale results or a target outside the current page',()=>{
    const {page,open,person}=load('role-assignments',['core.user.manage','core.role.manage']);
    page.open('grant',{...person,id:'other'});
    page.open('revoke',person);
    page.snapshot.state.set('stale');
    page.open('grant',person);
    expect(open).not.toHaveBeenCalled();
  });

  it('loads configuration data separately and requires feed control permission',()=>{
    const {page,users,management}=load('exercise-operations',['core.config.manage']);
    expect(management).toHaveBeenCalledOnce();
    expect(users).not.toHaveBeenCalled();
    expect(page.canControl()).toBe(false);
  });
});

async function roleList(manage=true) {
  const scopes=Array.from({length:24},(_,i)=>({id:'id-'+i,code:'EX-'+i,name:'Depot '+i}));
  const grant=(id:string,scope_id:string|null,role_code='DT_VIEWER'):Grant=>
    ({id,scope_id,role_code,granted_at:'2026-01-01T10:00:00Z'});
  const user=(id:string,grants:Grant[]):User=>({id,username:id,display_name:id+' user',version:1,
    status:'active',service_account:false,must_change_password:false,grants});
  const first=user('first',scopes.map(scope=>grant(scope.code,scope.id)));
  const second=user('second',[grant('a','id-1'),grant('b','unlisted'),grant('c',null,'SECURITY_AUDITOR')]);
  const users=()=>of({items:[first,second],total:2,scopes,next_cursor:null});
  const open=vi.fn(()=>({afterClosed:()=>of(undefined)}));
  const allowed=(permission:string)=>permission==='core.user.manage' || (manage && permission==='core.role.manage');
  TestBed.configureTestingModule({providers:[
    provideRouter([{path:'roles',component:ManagementViewComponent,data:{view:'role-assignments'}}]),
    {provide:AuthService,useValue:{allowed}}, {provide:AdminApi,useValue:{users}},
    {provide:DtExerciseService,useValue:{}}, {provide:MatDialog,useValue:{open}},
  ]});
  const harness=await RouterTestingHarness.create();
  const page=await harness.navigateByUrl('/roles',ManagementViewComponent);
  const root=harness.routeNativeElement!;
  const render=()=>harness.detectChanges();
  const toggles=root.querySelectorAll<HTMLButtonElement>('.access-toggle');
  const expand=(i=0)=>{toggles[i]!.click();render();};
  const filter=(term:string)=>{
    const input=root.querySelector<HTMLInputElement>('#role-assignments input')!;
    input.value=term;
    input.dispatchEvent(new Event('input'));
    render();
  };
  return {page,root,render,open,first,toggles,expand,filter};
}

describe('role assignment rows',()=>{
  it('keeps single grants inline, counts every grant and sends the exact filtered assignment for confirmation',async()=>{
    const {root,render,open,first,toggles,expand,filter}=await roleList();
    expect(root.querySelectorAll('.role-group .row')).toHaveLength(3);
    expect(root.querySelector('.role-group h3')!.textContent).toContain('26 assignments');
    expect(toggles[0]!.textContent).toContain('24 exercises');
    expect(root.querySelector('.assignment-list')).toBeNull();
    expect(root.querySelector('[aria-label="Revoke SECURITY_AUDITOR for second in Global"]')).not.toBeNull();
    expand();
    expect(root.querySelectorAll('.assignment-list li')).toHaveLength(24);
    filter('  ex-13 ');
    expect(root.querySelectorAll('.assignment-list li')).toHaveLength(1);
    expect(root.querySelector('.assignment-list')!.textContent).toContain('Depot 13');
    expect(root.querySelector('.assignment-list')!.textContent).toContain('10:00 UTC');
    root.querySelector<HTMLButtonElement>('.assignment-list .revoke')!.click();
    expect(open).toHaveBeenCalledWith(expect.anything(),expect.objectContaining({
      data:expect.objectContaining({action:'revoke',target:first,grant:first.grants[13]}),
    }));
    filter('missing');
    root.querySelector<HTMLButtonElement>('.no-scopes button')!.click();
    render();
    expect(root.querySelectorAll('.assignment-list li')).toHaveLength(24);
  });

  it('isolates read-only expansions, handles unknown scopes and restores focus on Escape',async()=>{
    const {root,render,toggles,expand,filter}=await roleList(false);
    expand();
    filter('depot 17');
    expect(root.querySelectorAll('.assignment-list li')).toHaveLength(1);
    expand(1);
    expect(root.querySelectorAll('#role-assignments')).toHaveLength(1);
    expect(root.querySelectorAll('.assignment-list li')).toHaveLength(2);
    expect(root.querySelector('.assignment-list')!.textContent).toContain('unlisted');
    expect(root.querySelector('.revoke')).toBeNull();
    expect(toggles[0]!.getAttribute('aria-expanded')).toBe('false');
    root.querySelector('#role-assignments input')!.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
    render();
    expect(document.activeElement).toBe(toggles[1]);
    expect(root.querySelector('#role-assignments')).toBeNull();
  });

  it('disables stale actions and closes on refresh, role or scope change',async()=>{
    const {page,root,render,expand}=await roleList();
    expand();
    page.snapshot.state.set('stale');
    render();
    expect(root.querySelector<HTMLButtonElement>('.assignment-list .revoke')!.disabled).toBe(true);
    page.directory.refresh();
    render();
    expect(root.querySelector('#role-assignments')).toBeNull();
    expand();
    page.role.set('DT_VIEWER');
    render();
    expect(root.querySelector('#role-assignments')).toBeNull();
    expand();
    page.scope.set('exercise/id-13');
    render();
    expect(root.querySelector('#role-assignments, .access-toggle')).toBeNull();
    expect(root.querySelectorAll('.role-group .row')).toHaveLength(1);
    expect(root.querySelector('.role-group .row')!.textContent).toContain('Depot 13');
  });
});
