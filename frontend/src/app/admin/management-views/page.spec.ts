import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { ActivatedRoute } from '@angular/router';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { AuthService } from '../../core/session';
import { DtExerciseService } from '../../dt/api';
import { AdminApi, User } from '../api';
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
