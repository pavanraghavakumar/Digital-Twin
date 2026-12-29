import { Component, DOCUMENT, DestroyRef, TemplateRef, afterNextRender, computed, effect, inject, signal, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink } from '@angular/router';
import { filter, map, of } from 'rxjs';
import type { GetExerciseJourneyResponse } from '../../core/openapi';
import { DtStreamService } from '../../core/stream';
import { WorkflowHeader } from '../../core/workflow-header';
import { ScopedApi } from '../api';
import { View } from '../planning/state';
import { destination, selection, stages, stageState } from './navigation';

@Component({
  selector:'app-journey-bar',imports:[RouterLink],templateUrl:'./bar.html',styleUrl:'./bar.css',
  host:{
    '(document:pointerdown)':'dismissOutside($event)',
    '(document:focusin)':'dismissOutside($event)',
  },
})
export class JourneyBarComponent {
  private readonly api=inject(ScopedApi);
  private readonly document=inject(DOCUMENT);
  private readonly headerTemplate=viewChild.required<TemplateRef<unknown>>('headerTemplate');
  private readonly briefTemplate=viewChild.required<TemplateRef<unknown>>('briefTemplate');
  readonly canFeed=computed(()=>this.api.allows('dt.feed.control'));
  readonly canCapture=computed(()=>this.api.allows('dt.baseline.create'));
  readonly canRun=computed(()=>this.api.allows('dt.run.execute'));
  readonly canReview=computed(()=>this.active()?.pin.kind==='comparison' &&
    this.context()?.comparison_id && !this.context()?.decision_id && this.api.allows('dt.decision.record'));
  review(){
    const target=this.document.getElementById('review-plan');
    if(target && this.canReview()){
      this.expanded.set(false);
      target.focus({preventScroll:true});
      target.scrollIntoView({block:'start'});
    }
  }
  private readonly stream=inject(DtStreamService,{optional:true});
  private readonly router=inject(Router);
  private readonly url=toSignal(this.router.events.pipe(
    filter(event=>event instanceof NavigationEnd),map(event=>event.urlAfterRedirects),
  ),{initialValue:this.router.url});
  readonly active=computed(()=>{
    const tree=this.router.parseUrl(this.url());
    const parts=tree.root.children['primary']?.segments.map(p=>p.path)??[];
    const scope=this.api.store.scope();
    const page=parts[3]??'';
    const index=stages.findIndex(s=>s.pages.includes(page));
    if(!scope || parts[0]!=='dt' || parts[1]!=='exercises' || parts[2]!==scope.exercise || index<0 ||
      (tree.queryParamMap.has('generation') && tree.queryParamMap.get('generation')!==scope.generation))return null;
    return {scope,index,page,pin:selection(page,parts[4],tree.queryParamMap)};
  });
  readonly expanded=signal(false);
  dismissOutside(event:Event){
    if(this.expanded() && !this.document.getElementById('exercise-workflow')?.contains(event.target as Node)){
      this.expanded.set(false);
    }
  }
  collapse(toggle:HTMLButtonElement){
    if(!this.expanded())return;
    this.expanded.set(false);
    toggle.focus({preventScroll:true});
  }
  readonly steps=stages;
  readonly summary=new View(()=>{
    const pin=this.active()?.pin;
    if(!pin || (pin.kind!=='workspace' && (!pin.key || pin.key.length>160)))return of(null);
    return this.api.get<GetExerciseJourneyResponse>('/journey',pin.kind==='workspace'?{}:pin);
  },()=>JSON.stringify([this.active()?.scope.generation,this.active()?.page,this.active()?.pin]));
  readonly context=computed(()=>{
    const value=this.summary.value();
    return ['ready','refreshing'].includes(this.summary.state()) && value?.available &&
      value.generation===this.active()?.scope.generation?value:undefined;
  });
  readonly links=computed(()=>{
    const active=this.active();
    if(!active)return [];
    const x=this.context();
    return stages.map((s,i)=>{
      const {path,params}=destination(i,active.scope.generation,x,active.index);
      return {...s,state:stageState(i,x),route:['/dt/exercises',active.scope.exercise,...path],params};
    });
  });
  readonly next=computed(()=>{
    const a=this.active(),x=this.context();
    if(!a || a.index===7)return null;
    if(a.page==='information')return 1;
    // Keep a planner on a specific projection while it is still being evaluated.
    if(a.index===4 && !x?.run_id && a.page!=='runs')return 4;
    return a.index+1;
  });
  constructor(){
    const header=inject(WorkflowHeader);
    const destroy=inject(DestroyRef);
    afterNextRender(()=>{
      const template=this.headerTemplate();
      const brief=this.briefTemplate();
      header.content.set(template);
      header.brief.set(brief);
      destroy.onDestroy(()=>{
        // An outgoing route must never clear the next exercise's selector.
        if(header.content()===template)header.content.set(null);
        if(header.brief()===brief)header.brief.set(null);
      });
    });
    effect(()=>{this.url();this.expanded.set(false);});
    effect(cleanup=>{
      // Feed bursts can contain hundreds of changes. The bar needs a new
      // snapshot only when results or approvals can be changing in place.
      const a=this.active();
      if(!this.stream || !a || !['twin','runs','baselines','options','analysis','comparisons','decisions','review'].includes(a.page))return;
      this.stream.changed();
      const timer=setTimeout(()=>{if(!this.summary.busy())this.summary.refresh();},900);
      cleanup(()=>clearTimeout(timer));
    });
  }
}
