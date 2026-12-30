import { DatePipe, DecimalPipe } from '@angular/common';
import { Component, DestroyRef, computed, inject } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { forkJoin, map } from 'rxjs';
import { ProblemHandler, Snapshot } from '../../core/api';
import { AuthService } from '../../core/session';
import { DepthBarComponent } from '../../shared/depth-bar';
import { IconComponent, type IconName, initials } from '../../shared/icon';
import { AdminApi, type AuditEvent, type User } from '../api';
import { actionLabel, authenticationActions, groupEvents } from '../audit-views/evidence';
import { assignments, groupByRole, readiness } from '../management-views/model';
import { LoadStatusComponent } from '../results';
import { accountLabel } from '../account-label';
import { roleLabels } from '../user-dialog';

const metric = (icon:IconName, label:string, value:number) => ({icon,label,value});
function actionName(action:string) {
  const known=authenticationActions.find(([code])=>code===action);
  if (known) return known[1];
  // Use readable summaries here. Audit history retains the original action codes.
  const words=actionLabel(action).replace(/^(dt|security)\./,'').replace(/[._]+/g,' ').trim().toLowerCase();
  return words.charAt(0).toUpperCase()+words.slice(1);
}
const roleName = (code:string) => Object.hasOwn(roleLabels,code) ? roleLabels[code]! : code;

function administration(users:User[], total:number) {
  const checks=readiness(users);
  const groups=groupByRole(assignments(users),'','');
  return {
    view:'administration' as const, total, sample:users.length,
    metrics:[
      metric('users','Accounts checked',users.length), metric('active','Ready users',checks.ready),
      metric('key','Password due',checks.due), metric('alertCircle','Missing roles',checks.missing),
    ],
    rows:checks.rows.slice(0,6).map(({user,due,missing,disabled,service,ready}) => ({
      id:user.id, name:user.display_name, handle:accountLabel(user,'@'), attention:due || missing,
      status:disabled ? 'Disabled' : due && missing ? 'Password and role due' : due ? 'Password due' :
        missing ? 'No role' : service ? 'Service account' : 'Ready',
      ready,
    })),
    // Count each account once per role, including roles granted in several exercises.
    groups:groups.map(g=>({key:g.code,label:roleName(g.code),count:g.accounts.length}))
      .sort((a,b)=>b.count-a.count || a.label.localeCompare(b.label)),
  };
}

function audit(events:AuditEvent[], total:number, signedIn:number, failed:number, locked:number, end:string) {
  return {
    view:'audit' as const, total, sample:events.length, end,
    metrics:[
      metric('history','Events',total), metric('active','Sign-ins',signedIn),
      metric('alertCircle','Failed sign-ins',failed), metric('lock','Lockouts',locked),
    ],
    rows:events.slice(0,6).map(e=>({
      seq:e.seq, time:e.occurred_at, label:actionName(e.action),
      role:e.actor_role_code ? roleName(e.actor_role_code) : 'No role recorded',
      warning:e.action==='auth.failed' || e.action==='auth.locked',
    })),
    groups:groupEvents('activity',events,true).slice(0,6).map(g=>({
      key:g.key, label:actionName(g.title), count:g.events.length,
    })),
  };
}

@Component({
  selector:'app-role-dashboard',
  imports:[DatePipe, DecimalPipe, DepthBarComponent, IconComponent, LoadStatusComponent, RouterLink],
  templateUrl:'./page.html',
  styleUrls:['../page-heading.css','./page.css'],
})
export class RoleDashboardComponent {
  private readonly auth=inject(AuthService);
  private readonly api=inject(AdminApi);
  readonly view:unknown=inject(ActivatedRoute).snapshot.data['view'];
  readonly permitted=computed(()=>this.view==='administration' ? this.auth.allowed('core.user.manage') :
    this.view==='audit' && this.auth.allowed('core.audit.read'));
  readonly canManageFeeds=computed(()=>this.view==='administration' && this.auth.allowed('core.config.manage'));
  readonly records=new Snapshot<ReturnType<typeof administration> | ReturnType<typeof audit>>(inject(ProblemHandler));
  readonly initials=initials;

  constructor() {
    inject(DestroyRef).onDestroy(()=>this.records.clear());
    this.load();
  }

  refresh() {
    if (!this.records.busy()) this.load();
  }

  private load() {
    if (!this.permitted()) {
      this.records.clear();
      return;
    }
    if (this.view==='administration') {
      this.records.load(this.api.users({limit:'200'}).pipe(map(page=>administration(page.items,page.total))));
      return;
    }
    // All four reads share one UTC window. Count queries use the server totals,
    // while the activity chart only describes the bounded sample it can inspect.
    const end=Date.now();
    const range={from_at:new Date(end-86_400_000).toISOString(),to_at:new Date(end).toISOString()};
    const count=(action:string)=>this.api.audit({...range,action,limit:'1'}).pipe(map(page=>page.total));
    this.records.load(forkJoin({
      recent:this.api.audit({...range,limit:'100'}), signedIn:count('auth.signed_in'),
      failed:count('auth.failed'), locked:count('auth.locked'),
    }).pipe(map(({recent,signedIn,failed,locked})=>
      audit(recent.items,recent.total,signedIn,failed,locked,range.to_at))));
  }
}
