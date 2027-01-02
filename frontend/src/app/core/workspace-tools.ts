import {Component, ElementRef, computed, inject, input, linkedSignal, signal, viewChild} from '@angular/core';
import {NavigationStart, Router} from '@angular/router';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {DatePipe} from '@angular/common';
import {IconComponent, type IconName} from '../shared/icon';
import {AuthService} from './session';
import {WorkspaceNotifications, type Notice} from './workspace-notifications';
import {ExerciseMenu} from './exercise-menu';
import {searchTerms} from '../dt/exercises/catalogue';

type Destination = {label:string; detail:string; icon:IconName; commands:string[]; generation?:string; exercise?:boolean};
type Area = {url:string; label:string; group:string; icon:IconName};

@Component({
  selector:'app-workspace-tools',
  imports:[IconComponent,DatePipe],
  providers:[WorkspaceNotifications],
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
  readonly inbox=inject(WorkspaceNotifications);

  constructor(){
    this.router.events.pipe(takeUntilDestroyed()).subscribe(event=>{
      if(event instanceof NavigationStart)this.close();
    });
    this.auth.store.accessLost.pipe(takeUntilDestroyed()).subscribe(()=>this.close());
  }

  openNotice(event:MouseEvent,item:Notice){
    if(event.ctrlKey||event.metaKey||event.shiftKey||event.altKey||event.button!==0)return;
    event.preventDefault();
    this.inbox.markRead(item,()=>{
      if(this.panel()==='notifications'){
        this.close();
        void this.router.navigateByUrl(item.href);
      }
    });
  }
  toggleBell(){
    if(this.panel()==='notifications'){ this.close(); return; }
    this.close();
    this.panel.set('notifications');
    this.inbox.refresh();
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
