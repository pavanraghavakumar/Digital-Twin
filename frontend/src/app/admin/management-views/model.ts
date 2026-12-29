import type { Grant, User } from '../api';
import type { Management } from '../../dt/api';
import { activity } from '../../dt/exercises/activity';
import { domains, profile, searchTerms } from '../../dt/exercises/catalogue';

export const views = {
  'role-assignments': {
    title:'Role assignments', permission:'core.user.manage',
    subtitle:'Review each role across exercises and check which accounts hold global access.',
  },
  'account-readiness': {
    title:'Account readiness', permission:'core.user.manage',
    subtitle:'Check password changes, missing assignments and disabled accounts before an exercise.',
  },
  'exercise-operations': {
    title:'Exercise operations', permission:'core.config.manage',
    subtitle:'Check synthetic feeds, inspect delivery and identify exercises that need attention.',
  },
} as const;
export type View = keyof typeof views;

export function resolveView(value:unknown):View|null {
  return typeof value === 'string' && Object.hasOwn(views,value) ? value as View : null;
}

export function assignments(users:User[]) {
  const rows = users.flatMap(user => user.grants.map(grant => ({user,grant})));
  const codes = [...new Set(rows.map(({grant}) => grant.role_code))].sort();
  const scopes = [...new Set(rows.map(({grant}) => grant.scope_id))];
  const global = rows.filter(({grant}) => grant.scope_id === null).length;
  return {rows,codes,scopes,global,assigned:users.filter(user => user.grants.length).length};
}

export interface RoleHolder {
  user:User;
  grants:Grant[];
  exercises:boolean;
}

export function groupByRole(index:ReturnType<typeof assignments>, role:string, scope:string) {
  return index.codes.filter(code => !role || code===role).map(code => {
    const members=index.rows.filter(({grant}) => grant.role_code===code &&
      (!scope || (scope==='global' ? grant.scope_id===null : scope==='exercise/'+grant.scope_id)));
    // Group after filtering so a scope selection only exposes its matching grants.
    const accounts=new Map<string,RoleHolder>();
    for (const {user,grant} of members) {
      let holder=accounts.get(user.id);
      if (!holder) {
        holder={user,grants:[],exercises:true};
        accounts.set(user.id,holder);
      }
      holder.grants.push(grant);
      if (grant.scope_id===null) holder.exercises=false;
    }
    return {code,members,accounts:[...accounts.values()]};
  }).filter(group => group.members.length);
}

export function readiness(users:User[]) {
  const rows = users.map(user => {
    const disabled = user.status==='disabled';
    const due = !disabled && !user.service_account && user.must_change_password;
    const missing = !disabled && user.grants.length===0;
    const ready = !user.service_account && !disabled && !due && !missing;
    return {user,due,missing,disabled,ready,service:user.service_account};
  }).sort((a,b) => Number(b.due || b.missing)-Number(a.due || a.missing));
  return {rows, due:rows.filter(r=>r.due).length, missing:rows.filter(r=>r.missing).length,
    disabled:rows.filter(r=>r.disabled).length, ready:rows.filter(r=>r.ready).length};
}

export function operations(exercises:Management[]) {
  const rows = exercises.map(row => {
    const status = activity(row);
    const brief = profile(row);
    const feed = row.feed?.generation===row.generation ? row.feed : null;
    const search = searchTerms([row.code,row.name,domains[brief.domain],row.package_version].join(' ')).join(' ');
    return {row,brief,search,feed,...status};
  }).sort((a,b) => Number(b.alert)-Number(a.alert) || Number(b.open)-Number(a.open) ||
    a.row.name.localeCompare(b.row.name));
  return {rows, open:rows.filter(r=>r.open).length, running:rows.filter(r=>r.running).length,
    paused:rows.filter(r=>r.state==='Paused').length, alerts:rows.filter(r=>r.alert).length};
}

export function selectOperations(rows:ReturnType<typeof operations>['rows'], text:string, filter:string) {
  const words = searchTerms(text);
  return rows.filter(r => (!filter || (filter==='attention' ? r.alert : filter==='open' ? r.open : r.state===filter)) &&
    words.every(word => r.search.includes(word)));
}
