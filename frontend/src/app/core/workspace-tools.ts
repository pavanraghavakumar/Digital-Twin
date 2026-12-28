import {Component, DestroyRef, ElementRef, computed, inject, input, linkedSignal, signal, viewChild} from '@angular/core';
import {NavigationStart, Router, RouterLink} from '@angular/router';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {DatePipe} from '@angular/common';
import {Subscription, forkJoin, map, of, timeout} from 'rxjs';
import {IconComponent, type IconName} from '../shared/icon';
import {AuthService} from './session';
import {ApiClient} from './api';
import {AdminApi} from '../admin/api';
import {ExerciseMenu} from './exercise-menu';
import {DtExerciseService} from '../dt/api';
import {searchTerms} from '../dt/exercises/catalogue';

type Destination = {label:string; detail:string; icon:IconName; commands:string[]; generation?:string; exercise?:boolean};
type Area = {url:string; label:string; group:string; icon:IconName};
type Notice = Destination & {key:string};

@Component({
  selector:'app-workspace-tools',
  imports:[IconComponent,RouterLink,DatePipe],
  templateUrl:'./workspace-tools.html',
  styleUrl:'./workspace-tools.css',
  host:{
    '(document:pointerdown)':'outside($event)',
    '(document:focusin)':'outside($event)',
    '(document:keydown)':'shortcut($event)',
  },
})
export class WorkspaceTools {
  readonly areas=input.required<readonly Area[]>();
  private readonly auth=inject(AuthService);
  private readonly menu=inject(ExerciseMenu);
  private readonly exercises=inject(DtExerciseService);
  private readonly client=inject(ApiClient);
  private readonly admin=inject(AdminApi);
  private readonly router=inject(Router);
  private readonly host=inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly field=viewChild.required<ElementRef<HTMLInputElement>>('field');
  private readonly mobileButton=viewChild.required<ElementRef<HTMLButtonElement>>('mobileButton');
  private readonly bell=viewChild.required<ElementRef<HTMLButtonElement>>('bell');
  readonly panel=signal<'search'|'notifications'|null>(null);
  readonly query=signal('');
  readonly operator=computed(()=>this.auth.allowed('dt.exercise.read'));

  // Reuse the sidebar's filtered pages and generation-pinned choices. Search text
  // stays in this component and never becomes a request or a route parameter.
  private readonly pages=computed<Destination[]>(()=>{
    const current=this.menu.current();
    const pages=this.areas().map(({url,label,group,icon}):Destination=>
      url==='/dt/combat' && current ?
        {label,icon,detail:current.name,commands:['/dt/exercises',current.id,'combat'],generation:current.generation} :
        {label,icon,detail:group,commands:[url]});
    if(current)for(const page of this.menu.pages()){
      pages.push({label:page.label,icon:page.icon,detail:current.name+' · '+current.code,
        commands:['/dt/exercises',current.id,page.route],generation:current.generation});
    }
    for(const row of this.menu.choices()){
      pages.push({label:row.name,detail:'Exercise · '+row.code,icon:'layers',exercise:true,
        commands:['/dt/exercises',row.id,'twin'],generation:row.generation});
    }
    return pages;
  });
  readonly results=computed(()=>{
    const words=searchTerms(this.query());
    const matches=this.pages().filter(page=>{
      const text=searchTerms(page.label+' '+page.detail).join(' ');
      return words.every(word=>text.includes(word));
    });
    // A name or code should take the user to the exercise before its subpages.
    if(words.length) matches.sort((a,b)=>score(b)-score(a));
    return matches;
    function score(item:Destination){
      const label=searchTerms(item.label).join(' ');
      return Number(!!item.exercise)+
        Number(words.every(word=>label.includes(word)))*2;
    }
  });
  readonly active=linkedSignal<number>(()=>this.results().length ? 0 : -1);
  readonly busy=signal(false);
  readonly problem=signal(false);
  readonly checked=signal<Date|null>(null);
  private request?:Subscription;
  private readonly extra=signal<Notice[]>([]);
  readonly notifications=computed(()=>{
    const items:Notice[]=[];
    if(this.auth.store.warning()){
      items.push({key:'session',label:'Session ending soon',detail:'Use Keep working to extend your session.',
        icon:'clock',commands:['/account/security']});
    }
    for(const row of this.menu.choices()){
      if(row.review)items.push({key:JSON.stringify([row.id,row.generation,row.review]),
        label:row.name,detail:row.review,icon:'alertCircle',
        commands:['/dt/exercises',row.id,'picture'],generation:row.generation});
    }
    return [...items,...this.extra()];
  });
  // A resolved issue that later returns is new. Read state belongs to this session only.
  readonly read=linkedSignal<Notice[],Set<string>>({
    source:this.notifications,
    computation:(items,previous)=>new Set(items.map(item=>item.key).filter(key=>previous?.value.has(key))),
  });
  readonly unread=computed(()=>this.notifications().filter(item=>!this.read().has(item.key)).length);

  constructor(){
    this.router.events.pipe(takeUntilDestroyed()).subscribe(event=>{
      if(event instanceof NavigationStart)this.close();
    });
    this.auth.store.accessLost.pipe(takeUntilDestroyed()).subscribe(()=>{
      this.close();
      this.extra.set([]);
      this.read.set(new Set());
      this.checked.set(null);
      this.problem.set(false);
    });
    inject(DestroyRef).onDestroy(()=>this.request?.unsubscribe());
  }

  refresh(){
    if(this.busy())return;
    this.busy.set(true);
    this.problem.set(false);
    const health=this.auth.allowed('core.config.manage') ? this.client.health().pipe(map((h):Notice[]=>{
      if(h.status==='ok')return [];
      const detail=[h.database!=='ok' && 'Database unavailable',h.worker==='offline' && 'Worker offline',
        h.feed==='offline' && 'Feed offline',h.failed_jobs && h.failed_jobs+' failed jobs'].filter(Boolean).join(' · ');
      return [{key:'health:'+detail,icon:'server',label:'Service degradation',
        detail:detail || 'Check system overview',commands:['/']}];
    })) : of([]);
    const audit=this.auth.allowed('core.audit.read') ? this.admin.audit({
      action:'auth.failed',from_at:new Date(Date.now()-86_400_000).toISOString(),
    }).pipe(map((page):Notice[]=>page.total ? [{
      key:'audit:'+page.total+':'+page.items[0]?.seq,icon:'lock',label:'Failed sign-ins',
      detail:page.total+' in the past 24 hours',commands:['/admin/audit/authentication'],
    }] : [])) : of([]);
    // No background polling that could extend an idle login. Directory and scoped
    // status reads already update the badge while an exercise is in use.
    this.request=forkJoin({directory:this.operator()?this.exercises.directory(false):of([]),health,audit})
      .pipe(timeout(10_000)).subscribe({
        next:({health,audit})=>{
          this.extra.set([...health,...audit]);
          this.checked.set(new Date());
          this.busy.set(false);
        },
        error:()=>{this.problem.set(true);this.busy.set(false);},
      });
  }

  markRead(item?:Notice){
    this.read.set(item ? new Set([...this.read(),item.key]) : new Set(this.notifications().map(row=>row.key)));
  }
  toggleBell(){
    if(this.panel()==='notifications'){ this.close(); return; }
    this.close();
    this.panel.set('notifications');
    this.refresh();
  }
  search(){
    if(this.panel()==='notifications')this.close();
    this.panel.set('search');
  }
  focusSearch(){
    this.search();
    const field=this.field().nativeElement;
    requestAnimationFrame(()=>{ if(this.panel()==='search')field.focus(); });
  }
  close(restore=false){
    const old=this.panel();
    this.request?.unsubscribe();
    this.busy.set(false);
    this.query.set('');
    this.panel.set(null);
    if(restore && old==='notifications')this.bell().nativeElement.focus();
    if(restore && old==='search' && this.mobileButton().nativeElement.offsetWidth)this.mobileButton().nativeElement.focus();
  }
  outside(event:Event){
    if(this.panel() && !this.host.nativeElement.contains(event.target as Node))this.close();
  }
  shortcut(event:KeyboardEvent){
    if(event.defaultPrevented || event.isComposing)return;
    if(event.key==='Escape' && this.panel()){
      event.preventDefault();
      this.close(true);
    }else if((event.ctrlKey||event.metaKey) && !event.altKey && !event.shiftKey &&
      event.key.toLowerCase()==='k' && !document.querySelector('dialog[open],.cdk-overlay-pane')){
      event.preventDefault();
      this.focusSearch();
    }
  }
  keys(event:KeyboardEvent){
    if(event.isComposing)return;
    if(event.key==='Tab'){ this.close(); return; }
    if(!['ArrowDown','ArrowUp','Enter'].includes(event.key))return;
    event.preventDefault();
    if(this.panel()!=='search'){ this.search(); return; }
    const n=this.results().length;
    if(!n)return;
    if(event.key==='Enter'){ this.go(this.results()[this.active()]!); return; }
    this.active.update(i=>(i+(event.key==='ArrowDown'?1:-1)+n)%n);
    this.host.nativeElement.querySelector('#jump-'+this.active())?.scrollIntoView({block:'nearest'});
  }
  go(result:Destination){
    this.close();
    const mode=result.commands.at(-1)==='combat'?'practice':undefined;
    void this.router.navigate(result.commands,{queryParams:result.generation ? {generation:result.generation,mode} : null});
  }
}
