import { describe, expect, it } from 'vitest';
import type { AuditEvent } from '../api';
import { accessSubject, groupEvents, initialQuery, pageCounts, pageEvents, queryFilters } from './evidence';

function event(seq:number, fields:Partial<AuditEvent>={}):AuditEvent {
  return {
    seq, occurred_at:'2026-12-26T10:00:00.000Z', exercise_xt:null, actor_user_id:'owner',
    actor_role_code:'ADMIN', scope_id:null, exercise_id:null, operation_id:'op',
    action:'auth.signed_in', object_type:'identity', object_id:'owner', correlation_id:'request',
    previous:null, new:null, reason:null, ...fields,
  };
}

describe('Audit review views', () => {
  it('submits exact, trimmed server filters for the current view only', () => {
    const values={...initialQuery, actor:' owner ', action:'auth.failed', scope:'north', generation:'v1',
      object:' subject ', operation:' op '};
    expect(queryFilters('activity',values)).toEqual({action:'auth.failed'});
    expect(queryFilters('authentication',values)).toEqual({
      object_type:'identity', actor_user_id:'owner', action:'auth.failed',
    });
    expect(queryFilters('access',values)).toEqual({object_type:'role_assignment',actor_user_id:'owner'});
    expect(queryFilters('access',{...initialQuery,type:'user'})).toEqual({object_type:'user'});
    expect(queryFilters('actors',values)).toEqual({actor_user_id:'owner'});
    expect(queryFilters('operations',values)).toEqual({operation_id:'op',object_id:'subject'});
    expect(queryFilters('exercises',values)).toEqual({scope_id:'north',exercise_id:'v1'});
  });

  it('includes both UTC date boundaries and omits blank optional filters', () => {
    expect(queryFilters('activity',{...initialQuery,from:'2026-12-25',to:'2026-12-26',action:' '}))
      .toEqual({from_at:'2026-12-25T00:00:00.000Z',to_at:'2026-12-26T23:59:59.999Z'});
    expect(queryFilters('authentication',initialQuery)).toEqual({object_type:'identity'});
  });

  it('uses UTC for daily trends and ranks actions by observed count', () => {
    const events=[event(3,{action:'auth.failed'}),event(2),event(1,{occurred_at:'2026-12-26T00:25:00+02:00'})];
    expect(groupEvents('activity',events).map(g=>g.title)).toEqual(['2026-12-26','2026-12-25']);
    expect(groupEvents('activity',events,true).map(g=>g.title)).toEqual(['auth.signed_in','auth.failed']);
    expect(pageCounts('activity',events).map(c=>c.value)).toEqual([3,2,2,1]);
  });

  it('distinguishes failed attempts, locks, successful sessions and password changes', () => {
    const events=['auth.signed_in','auth.locked','auth.failed','auth.signed_out','auth.failed','auth.password_changed']
      .map((action,index)=>event(index,{action}));
    expect(pageCounts('authentication',events).map(c=>c.value)).toEqual([1,2,1,1]);
    expect(pageCounts('authentication',[]).every(c=>c.value===0)).toBe(true);
  });

  it('never substitutes the acting administrator for a missing role recipient', () => {
    const subject={user_id:'recipient',role_code:'REVIEWER',scope_id:'north'};
    const expected={id:'recipient',label:'REVIEWER',context:'north'};
    const grant=event(1,{object_type:'role_assignment',action:'role.granted',new:subject});
    expect(accessSubject(grant)).toEqual(expected);
    expect(accessSubject({...grant,action:'role.revoked',previous:subject,new:{active:false}})).toEqual(expected);
    expect(accessSubject({...grant,new:null}).id).toBeUndefined();
    expect(accessSubject(event(2,{object_type:'user',object_id:'new-user',new:{status:'active'}})).id).toBe('new-user');
  });

  it('separates exercise generations, including records with only scope or generation', () => {
    const rows=[event(5),event(4,{scope_id:'north'}),event(3,{scope_id:'north',exercise_id:'v2'}),
      event(2,{scope_id:'north',exercise_id:'v1'}),event(1,{exercise_id:'v1'})];
    const scoped=pageEvents('exercises',rows);
    expect(scoped).toHaveLength(4);
    expect(groupEvents('exercises',scoped)).toHaveLength(4);
    expect(pageCounts('exercises',scoped).map(c=>c.value)).toEqual([4,1,2,1]);
    expect(pageEvents('activity',rows)).toHaveLength(5);
  });

  it('groups roles by actor without treating missing IDs as identified actors', () => {
    const events=[event(3,{actor_user_id:null,actor_role_code:null}),event(2,{actor_role_code:'REVIEWER'}),event(1)];
    const groups=groupEvents('actors',events);
    expect(groups[0]?.roles).toEqual(['REVIEWER','ADMIN']);
    expect(groups[1]?.key).toBeNull();
    expect(pageCounts('actors',events).map(c=>c.value)).toEqual([1,2,1,1]);
  });

  it('traces each operation in sequence without reordering the underlying audit page', () => {
    const input=[event(4,{correlation_id:'second'}),event(3,{operation_id:'other'}),event(2),event(1)];
    const groups=groupEvents('operations',input);
    expect(groups[0]?.events.map(e=>e.seq)).toEqual([1,2,4]);
    expect(groups[0]?.correlations).toHaveLength(2);
    expect(groups[1]?.events.map(e=>e.seq)).toEqual([3]);
    expect(input.map(e=>e.seq)).toEqual([4,3,2,1]);
  });
});
