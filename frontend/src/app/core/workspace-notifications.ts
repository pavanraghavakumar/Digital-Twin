import {DestroyRef, Injectable, computed, effect, inject, signal, untracked} from '@angular/core';
import {HttpClient} from '@angular/common/http';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {Router} from '@angular/router';
import {Subscription, fromEvent, interval, map, merge, of, switchMap, timeout} from 'rxjs';
import type {IconName} from '../shared/icon';
import type {NotificationList, ReadNotices, WorkspaceNotice} from './openapi';
import {AuthService} from './session';
import {ExerciseMenu} from './exercise-menu';

const endpoint='/api/v1/notifications';
const icons:Record<WorkspaceNotice['kind'],IconName>={
  exercise:'alertCircle',health:'server',authentication:'lock',session:'clock',
};
export type Notice=WorkspaceNotice & {icon:IconName;href:string};

/** Read markers are owned by the account. Only the latest verified list lives in the page. */
@Injectable()
export class WorkspaceNotifications {
  private readonly http=inject(HttpClient);
  private readonly auth=inject(AuthService);
  private readonly menu=inject(ExerciseMenu);
  private readonly router=inject(Router);
  private readonly updates=typeof BroadcastChannel==='undefined'?null:new BroadcastChannel('aimi-notifications');
  private readonly snapshot=signal<NotificationList|null>(null);
  private request?:Subscription;
  readonly loading=signal(false);
  readonly saving=signal(false);
  readonly problem=signal<'refresh'|'save'|null>(null);
  readonly checked=computed(()=>this.snapshot()?.checked_at);
  readonly items=computed<Notice[]>(()=>{
    const data=this.snapshot(),account=this.auth.store.session();
    if(!account||account.forced||data?.actor!==account.actor)return [];
    return data.items.flatMap(item=>{
      let href:string;
      switch(item.kind){
        case 'exercise':
          if(!item.scope_id||!item.generation||!account.grants.some(g=>g.exercise===item.scope_id&&
            g.generation===item.generation&&g.permissions.includes('dt.exercise.read')))return [];
          href=this.router.serializeUrl(this.router.createUrlTree(['/dt/exercises',item.scope_id,'picture'],
            {queryParams:{generation:item.generation}}));
          break;
        case 'session':
          if(!this.auth.store.warning())return [];
          href='/account/security';
          break;
        case 'health':
          if(!this.auth.allowed('core.config.manage'))return [];
          href=this.auth.landing();
          break;
        case 'authentication':
          if(!this.auth.allowed('core.audit.read'))return [];
          href='/admin/audit/authentication';
          break;
        default:return [];
      }
      return [{...item,href,icon:icons[item.kind]}];
    }).sort((a,b)=>Number(a.read)-Number(b.read));
  });
  readonly unread=computed(()=>this.items().filter(item=>!item.read).length);

  // Watch issue changes from the exercise stream without fetching on each
  // clock tick, session touch or change of route. Poll other assignments too.
  private readonly changes=computed(()=>{
    const account=this.auth.store.session();
    if(!account||account.forced)return '';
    return JSON.stringify([account.actor,this.auth.store.warning(),
      this.menu.choices().filter(row=>row.review).map(row=>[row.generation,row.review])]);
  });

  constructor(){
    effect(()=>{
      const changes=this.changes();
      if(changes)untracked(()=>this.refresh());
    });
    merge(interval(15_000),fromEvent(document,'visibilitychange'),fromEvent(window,'online'))
      .pipe(takeUntilDestroyed()).subscribe(()=>this.refresh());
    // Other tabs recheck their own account. Never broadcast the alert data.
    if(this.updates)this.updates.onmessage=()=>this.refresh();
    this.auth.store.accessLost.pipe(takeUntilDestroyed()).subscribe(()=>{
      this.request?.unsubscribe();
      this.snapshot.set(null);
      this.loading.set(false);
      this.saving.set(false);
      this.problem.set(null);
    });
    inject(DestroyRef).onDestroy(()=>{
      this.request?.unsubscribe();
      this.updates?.close();
    });
  }

  private verify(data:NotificationList,actor:string){
    if(data?.actor!==actor){
      this.snapshot.set(null);
      throw Error('Notification owner changed');
    }
    if(!Number.isFinite(Date.parse(data.checked_at))||!Array.isArray(data.items)||
        data.items.some(item=>!item?.label||!item.detail||typeof item.read!=='boolean'||!/^[a-f0-9]{64}$/.test(item.key))||
        new Set(data.items.map(item=>item.key)).size!==data.items.length)throw Error('Unverified notifications');
    return data;
  }
  private acknowledge(keys:string[]){
    return this.http.post<NotificationList>(endpoint+'/read',{keys} satisfies ReadNotices);
  }
  refresh(){
    const account=this.auth.store.session();
    if(document.hidden||!account||account.forced||this.loading()||this.saving())return;
    this.loading.set(true);
    this.request=this.http.get<NotificationList>(endpoint).pipe(
      map(data=>this.verify(data,account.actor)),
      // After a recovery, retire obsolete acknowledgements. An empty list
      // cannot mark a newly arrived issue as read.
      switchMap(data=>{
        if(!data.needs_cleanup)return of(data);
        // The GET already confirmed which issues were resolved. If cleanup
        // fails, keep that result and retry housekeeping on the next check.
        this.snapshot.set(data);
        return this.acknowledge([]).pipe(map(value=>this.verify(value,account.actor)));
      }),
      timeout(10_000),
    ).subscribe({
      next:data=>{
        this.snapshot.set(data);
        this.problem.set(null);
        this.loading.set(false);
      },
      error:()=>{this.loading.set(false);this.problem.set('refresh');},
    });
  }
  markRead(item?:Notice,after?:()=>void){
    const account=this.auth.store.session();
    if(!account||account.forced||this.saving())return;
    const keys=this.items().filter(row=>!row.read&&(!item||row.key===item.key)).map(row=>row.key);
    if(!keys.length){after?.();return;}
    // Never let a slower GET replace the result of this write.
    this.request?.unsubscribe();
    this.loading.set(false);
    this.saving.set(true);
    this.request=this.acknowledge(keys).pipe(timeout(10_000),map(data=>this.verify(data,account.actor))).subscribe({
      next:data=>{
        this.snapshot.set(data);
        this.problem.set(null);
        this.saving.set(false);
        this.updates?.postMessage('changed');
        after?.();
      },
      error:()=>{this.saving.set(false);this.problem.set('save');},
    });
  }
}
