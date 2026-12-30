import { accountReference } from '../account-label';
import type { AuditEvent, Filters } from '../api';
import type { IconName } from '../../shared/icon';

export const views = {
  activity: {title:'Activity trends', description:'Compare recorded activity by UTC day or action.'},
  authentication: {title:'Authentication', description:'Review sign-ins, failures, lockouts and password changes.'},
  access: {title:'Access changes', description:'Check who changed account access and the reason they recorded.'},
  exercises: {title:'Exercise events', description:'Follow recorded changes within each exercise and generation.'},
  actors: {title:'Actor activity', description:'Review each actor’s actions and effective roles at the time of each event.'},
  operations: {title:'Operation trace', description:'Follow each operation in sequence and inspect its correlation IDs.'},
} as const;
export type AuditView = keyof typeof views;
export const authenticationActions = [
  ['auth.signed_in','Signed in'], ['auth.failed','Failed sign-in'], ['auth.locked','Locked'],
  ['auth.signed_out','Signed out'], ['auth.password_changed','Password changed'],
] as const;
export const accessTypes = [['role_assignment','Role assignments'],['user','User accounts']] as const;

export const initialQuery = {from:'',to:'',actor:'',action:'',scope:'',generation:'',operation:'',object:'',type:'role_assignment'};

// Only the exact fields supported by the read-only audit endpoint are sent.
// A full UTC day ends at the last millisecond accepted by the API.
export function queryFilters(view:AuditView, query:typeof initialQuery):Filters {
  const filters:Filters = {};
  if (query.from) filters['from_at']=query.from+'T00:00:00.000Z';
  if (query.to) filters['to_at']=query.to+'T23:59:59.999Z';
  if (view==='authentication') filters['object_type']='identity';
  if (view==='access') filters['object_type']=query.type==='user'?'user':'role_assignment';
  if (view==='authentication' || view==='activity') filters['action']=query.action.trim();
  if (view==='actors' || view==='access' || view==='authentication') filters['actor_user_id']=query.actor.trim();
  if (view==='exercises') {
    filters['scope_id']=query.scope.trim();
    filters['exercise_id']=query.generation.trim();
  }
  if (view==='operations') {
    filters['operation_id']=query.operation.trim();
    filters['object_id']=query.object.trim();
  }
  return Object.fromEntries(Object.entries(filters).filter(([,value])=>value));
}

export function pageEvents(view:AuditView, rows:AuditEvent[]) {
  if (view==='exercises') return rows.filter(row=>!!(row.scope_id || row.exercise_id));
  return rows;
}

function distinct(values:(string|null)[]) {
  return [...new Set(values.filter((id):id is string=>!!id))];
}
function count(label:string, value:number, icon:IconName) { return {label,value,icon}; }
function day(row:AuditEvent) { return new Date(row.occurred_at).toISOString().slice(0,10); }

export function pageCounts(view:AuditView, rows:AuditEvent[]) {
  const actions=count('Distinct actions',distinct(rows.map(r=>r.action)).length,'layers');
  const actors=count('Identified actors',distinct(rows.map(r=>r.actor_user_id)).length,'users');
  const events=count('Events',rows.length,'history');
  const scopes=count('Exercise scopes',distinct(rows.map(r=>r.scope_id)).length,'location');
  const occurrences=(action:string)=>rows.filter(r=>r.action===action).length;
  switch (view) {
    case 'activity': return [events,count('Active days',distinct(rows.map(day)).length,'clock'),actions,actors];
    case 'authentication': return [
      count('Signed in',occurrences('auth.signed_in'),'active'),
      count('Failed sign-ins',occurrences('auth.failed'),'alertCircle'),
      count('Lockouts',occurrences('auth.locked'),'lock'),
      count('Password changes',occurrences('auth.password_changed'),'key'),
    ];
    case 'access': return [
      events,actors,actions,count('With a reason',rows.filter(r=>r.reason?.trim()).length,'edit'),
    ];
    case 'exercises': return [events,scopes,count('Generations',distinct(rows.map(r=>r.exercise_id)).length,'layers'),actors];
    case 'actors': return [
      actors,count('Effective roles',distinct(rows.map(r=>r.actor_role_code)).length,'grant'),actions,
      count('Without actor ID',rows.filter(r=>!r.actor_user_id).length,'user'),
    ];
    case 'operations': return [
      events,count('Operations',distinct(rows.map(r=>r.operation_id)).length,'history'),
      count('Correlations',distinct(rows.map(r=>r.correlation_id)).length,'layers'),actors,
    ];
  }
}

// Summarise known installation messages in the list. Inspect always shows
// the original audit event, including its verbatim reason and object IDs.
export function actionLabel(action:string) {
  return action==='provision.demo.completed' ? 'Initial accounts created' : action;
}

export function objectLabel(event:AuditEvent) {
  if(event.action==='provision.demo.completed' && event.object_type==='provision' && event.object_id==='demo')
    return 'Initial setup';
  return accountReference(event.object_id);
}

export function accessReason(event:AuditEvent) {
  const reason=event.reason || 'No reason recorded';
  if (event.object_type!=='role_assignment') return reason;
  if (reason==='Extend the original demo role to a new bundled exercise' ||
      reason==='Extend original demo access to a newly installed bundled exercise')
    return 'Extend existing access to a new bundled exercise';
  return reason.replace(/^Match existing demo exercise role on newly installed defence training package /i,
    'Match existing exercise role on training package ');
}

function textField(value:unknown, key:string):string|undefined {
  if (!value || typeof value!=='object') return;
  const field=(value as Record<string,unknown>)[key];
  return typeof field==='string' && field.trim() ? field : undefined;
}

// A revocation records its subject in "previous", while a grant uses "new".
// Never use the initiating actor as a substitute for the affected identity.
export function accessSubject(event:AuditEvent) {
  const field=(key:string)=>textField(event.new,key) ?? textField(event.previous,key);
  return event.object_type==='role_assignment'
    ? {id:field('user_id'), label:field('role_code'), context:event.scope_id ?? field('scope_id')}
    : {id:event.object_id, label:field('display_name') ?? field('username'), context:field('status')};
}

export function groupEvents(view:AuditView, rows:AuditEvent[], byAction=false) {
  const groups = new Map<string|null,AuditEvent[]>();
  for (const row of rows) {
    const key = view==='activity' ? (byAction ? row.action : day(row)) :
      view==='actors' ? row.actor_user_id : view==='operations' ? row.operation_id :
      JSON.stringify([row.scope_id,row.exercise_id]);
    const group=groups.get(key);
    if (group) group.push(row);
    else groups.set(key,[row]);
  }
  const result=Array.from(groups,([key,events])=>{
    const first=events[0]!;
    const roles=distinct(events.map(r=>r.actor_role_code));
    const actions=distinct(events.map(r=>r.action));
    const title=view==='activity' && byAction ? actionLabel(first.action) :
      view==='exercises' ? first.scope_id || 'Scope unavailable' :
      view==='actors' && key ? accountReference(key) : key ?? 'Unattributed events';
    if (view==='operations') events.sort((a,b)=>a.seq-b.seq);
    return {key,title,events,roles,actions,generation:first.exercise_id,
      correlations:distinct(events.map(r=>r.correlation_id))};
  });
  if (view==='activity' && !byAction) result.sort((a,b)=>b.title.localeCompare(a.title));
  else if (view==='actors' || view==='activity') result.sort((a,b)=>b.events.length-a.events.length);
  return result;
}
