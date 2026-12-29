import { describe, expect, it } from 'vitest';
import type { Grant, User } from '../api';
import type { Management } from '../../dt/api';
import { assignments, groupByRole, operations, readiness, resolveView, selectOperations, views } from './model';

const grant = (id:string, scope_id:string|null, role_code='DT_VIEWER'):Grant =>
  ({id,scope_id,role_code,granted_at:'2026-01-01T10:00:00Z'});
const account = (id:string, changes:Partial<User>={}):User => ({
  id, username:id, display_name:id, grants:[grant(id,'one')], status:'active', service_account:false,
  must_change_password:false, version:1, ...changes,
});
const exercise = (id:string, state:Management['feed']['state']='running'):Management => ({
  id, generation:id, code:'EX-BRIDGE-01', name:'River crossing', package_version:'1.0.0', status:'open',
  version:1, seq:8, clock_state:'paused', clock_xt:'2026-02-03T12:00:00Z',
  feed:{generation:id,state,not_responding:false,error:null,batch_no:0,pending_id:null,pending:null,
    pause_points_on:false,seq:8,items_sent:0,last_confirmed_at:null,last_contact_at:null,
    clock_xt:'2026-02-03T12:00:00Z',speed:1,version:1},
});

describe('management view boundaries',()=>{
  it('requires the intended permission and rejects unknown route data',()=>{
    expect(views['exercise-operations'].permission).toBe('core.config.manage');
    for(const key of ['role-assignments','account-readiness'] as const) {
      expect(resolveView(key)).toBe(key);
      expect(views[key].permission).toBe('core.user.manage');
    }
    for(const key of [undefined,null,'toString','unknown']) expect(resolveView(key)).toBeNull();
  });

  it('keeps grants distinct from accounts and separates global access from an exercise with a similar ID',()=>{
    const rows=assignments([account('a',{grants:[grant('1',null,'PLATFORM_ADMIN'),grant('2','global'),grant('3','one')]}),
      account('b',{grants:[]}),account('c',{status:'disabled'})]);
    expect(rows).toMatchObject({assigned:2,global:1,codes:['DT_VIEWER','PLATFORM_ADMIN']});
    expect(groupByRole(rows,'','global').map(g=>g.code)).toEqual(['PLATFORM_ADMIN']);
    expect(groupByRole(rows,'DT_VIEWER','exercise/global')[0]?.members.map(m=>m.grant.id)).toEqual(['2']);
    expect(groupByRole(rows,'DT_VIEWER','exercise/one')[0]?.members.map(m=>m.user.id)).toEqual(['a','c']);
    expect(groupByRole(rows,'PLATFORM_ADMIN','exercise/one')).toEqual([]);
    expect(rows.rows.length).toBe(4);
  });

  it('groups each account once per role after filtering and preserves the original grant objects',()=>{
    const a=account('a',{grants:[grant('1','one'),grant('2','two'),grant('3',null,'PLATFORM_ADMIN')]});
    const b=account('b',{grants:[grant('4','one')]});
    const rows=assignments([a,b]);
    const [viewer,admin]=groupByRole(rows,'','');
    expect(viewer!.members).toHaveLength(3);
    expect(viewer!.accounts).toHaveLength(2);
    expect(viewer!.accounts[0]!.user).toBe(a);
    expect(viewer!.accounts[0]!.grants[1]).toBe(a.grants[1]);
    expect(viewer!.accounts[0]!.exercises).toBe(true);
    expect(admin!.accounts[0]).toMatchObject({user:a,grants:[a.grants[2]],exercises:false});
    expect(groupByRole(rows,'DT_VIEWER','exercise/two')[0]!.accounts)
      .toEqual([{user:a,grants:[a.grants[1]],exercises:true}]);
    expect(rows.rows).toHaveLength(4);
  });

  it('distinguishes disabled and service accounts, retaining both checks for a user who needs a role and password change',()=>{
    const checks=readiness([account('ready'),account('service',{service_account:true,must_change_password:true}),
      account('disabled',{status:'disabled',must_change_password:true,grants:[]}),
      account('both',{grants:[],must_change_password:true})]);
    expect(checks).toMatchObject({due:1,disabled:1,ready:1,missing:1});
    expect(checks.rows[0]).toMatchObject({due:true,missing:true,ready:false,user:{id:'both'}});
    expect(readiness([])).toMatchObject({due:0,disabled:0,ready:0,missing:0});
  });

  it('hides previous generation delivery data and prioritises current feed errors without treating closed history as active',()=>{
    const stale=exercise('old');
    stale.feed.generation='previous';
    const unreachable=exercise('unreachable');
    unreachable.feed.not_responding=true;
    const closed=exercise('closed','blocked');
    closed.status='closed';
    const stats=operations([closed,exercise('ok'),stale,unreachable,exercise('paused','paused')]);
    expect(stats).toMatchObject({open:4,alerts:2,paused:1,running:1});
    expect(stats.rows.find(item=>item.row.id==='old')?.feed).toBeNull();
    expect(stats.rows.slice(0,2).every(item=>item.alert)).toBe(true);
    expect(selectOperations(stats.rows,'','Closed').map(item=>item.row.id)).toEqual(['closed']);
    expect(selectOperations(stats.rows,'bridge 01 land','attention')).toHaveLength(2);
    expect(selectOperations(stats.rows,'CROSSING','Running').map(item=>item.row.id)).toEqual(['ok']);
    expect(selectOperations(stats.rows,'missing','open')).toEqual([]);
    expect(stats.rows).toHaveLength(5);
  });
});
