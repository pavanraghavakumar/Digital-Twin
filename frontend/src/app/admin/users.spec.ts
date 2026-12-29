import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { AuthService } from '../core/session';
import type { Grant, User } from './api';
import { UserAdminPageComponent } from './users';

const grant=(id:string,scope_id:string|null,role_code='DT_VIEWER'):Grant=>({
  id,scope_id,role_code,granted_at:'2026-11-01T00:00:00Z',
});
const user=(id:string,grants:Grant[]):User=>({
  id,username:id,display_name:id+' user',grants,version:4,service_account:false,data_origin:'synthetic',
  status:'active',must_change_password:false,
});
const scopes=Array.from({length:17},(_,i)=>({id:'id-'+i,code:'EX-'+i,name:'Depot '+i}));
const items=[
  user('alpha',scopes.map(scope=>grant('g-'+scope.id,scope.id))),
  user('beta',[grant('global',null,'SECURITY_AUDITOR')]),
  user('gamma',[grant('p','id-3','DT_PLANNER'),grant('v','id-1'),grant('old','unlisted')]),
  user('delta',[]),
];

function directory(canManage=true){
  const open=vi.fn(()=>({afterClosed:()=>of(null)}));
  TestBed.configureTestingModule({providers:[provideHttpClient(),provideHttpClientTesting(),
    {provide:MatDialog,useValue:{open}},
    {provide:AuthService,useValue:{allowed:(permission:string)=>canManage && permission==='core.role.manage'}},
  ]});
  const fixture=TestBed.createComponent(UserAdminPageComponent);
  const http=TestBed.inject(HttpTestingController);
  const root:HTMLElement=fixture.nativeElement;
  const render=()=>fixture.detectChanges();
  const flush=()=>{
    http.expectOne('/api/v1/admin/users').flush({items,total:items.length,scopes,next_cursor:null,data_origin:'synthetic'});
    render();
    http.verify();
  };
  flush();
  const toggles=root.querySelectorAll<HTMLButtonElement>('.access-toggle');
  const expand=(i=0)=>{toggles[i]!.click();render();};
  const filter=(term:string)=>{
    const input=root.querySelector<HTMLInputElement>('#user-assignments input')!;
    input.value=term;
    input.dispatchEvent(new Event('input'));
    render();
  };
  return {fixture,root,render,open,flush,toggles,expand,filter};
}

describe('account assignments',()=>{
  it('summarises multiple grants, retains single and global actions and passes the exact filtered grant to confirmation',()=>{
    const {root,open,toggles,expand,filter,render}=directory();
    expect(toggles).toHaveLength(2);
    expect(toggles[0]!.textContent).toContain('17 exercises');
    expect(root.querySelector('.assignment-row')).toBeNull();
    expect(root.querySelector('[aria-label="Revoke SECURITY_AUDITOR for beta in Global"]')).not.toBeNull();
    expect(root.querySelector('[aria-label^="Revoke DT_PLANNER for gamma"]')).not.toBeNull();
    expect(root.textContent).toContain('No active roles');
    expand();
    expect(root.querySelectorAll('.assignment-list li')).toHaveLength(17);
    filter('  EX-13 ');
    expect(root.querySelectorAll('.assignment-list li')).toHaveLength(1);
    expect(root.querySelector('.assignment-list')!.textContent).toContain('Depot 13');
    root.querySelector<HTMLButtonElement>('.assignment-list .revoke')!.click();
    expect(open).toHaveBeenCalledWith(expect.anything(),expect.objectContaining({
      data:expect.objectContaining({action:'revoke',target:items[0],grant:items[0]!.grants[13]}),
    }));
    filter('missing');
    expect(root.querySelector('.no-scopes')!.textContent).toContain('No matching assignments');
    root.querySelector<HTMLButtonElement>('.no-scopes button')!.click();
    render();
    expect(root.querySelectorAll('.assignment-list li')).toHaveLength(17);
  });
  it('isolates each account, handles an unknown scope and restores focus on Escape',()=>{
    const {root,render,toggles,expand,filter}=directory();
    expand();
    filter('depot 13');
    expand(1);
    expect(root.querySelectorAll('#user-assignments')).toHaveLength(1);
    expect(root.querySelectorAll('.assignment-list li')).toHaveLength(2);
    expect(root.querySelector('.assignment-list')!.textContent).toContain('unlisted');
    expect(toggles[0]!.getAttribute('aria-expanded')).toBe('false');
    root.querySelector('#user-assignments input')!.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
    render();
    expect(document.activeElement).toBe(toggles[1]);
    expect(root.querySelector('.assignment-row')).toBeNull();
  });
  it('disables stale assignments while refreshing and closes the panel when the directory changes',()=>{
    const {root,fixture,render,flush,expand}=directory();
    expand();
    fixture.componentInstance.directory.refresh();
    render();
    expect(root.querySelector<HTMLButtonElement>('.assignment-list .revoke')!.disabled).toBe(true);
    flush();
    expect(root.querySelector('.assignment-row')).toBeNull();
    expand();
    fixture.componentInstance.filterStatus('disabled');
    render();
    expect(root.querySelector('.assignment-row')).toBeNull();
  });
  it('allows inspection without exposing grant or revoke for read-only roles',()=>{
    const {root,fixture,expand,open}=directory(false);
    expand();
    expect(root.querySelectorAll('.assignment-list li')).toHaveLength(17);
    expect(root.querySelector('.revoke, [aria-label^="Grant role"]')).toBeNull();
    fixture.componentInstance.open('revoke',items[0],items[0]!.grants[0]);
    expect(open).not.toHaveBeenCalled();
  });
});
