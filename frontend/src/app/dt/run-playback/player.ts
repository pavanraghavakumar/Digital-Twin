import { LiveTime } from '../../shared/live-time';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, ElementRef, afterRenderEffect, computed, effect, inject, linkedSignal, signal, untracked, viewChild } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogModule } from '@angular/material/dialog';
import { EMPTY, catchError, from, map, mergeMap, throwError, toArray } from 'rxjs';
import { BasisLabelComponent, EffortPipe, SyntheticBannerComponent } from '../../shared/primitives';
import { InvalidPayload } from '../../core/identity';
import { ScopedApi, XtPipe } from '../api';
import { speeds } from '../geography/playback';
import { QueryStatusComponent, View, margin } from '../planning/state';
import { DtSimulationService } from '../runs/service';
import type { Run } from '../runs/service';
import type { RunSelection } from './launcher';
import { activityStats, replayClock, rowsAt, type ReplayCursor } from './projection';
import { matchesSample } from './sample';
import { ReplayTimelineComponent } from './timeline';
import { ObjectiveOutcomePipe } from '../runs/objective';
import type { ProjectedStage } from './stage';
import { battles } from '../encounters/battles';
import { ExerciseCalendar, exerciseLabel, type CalendarOffset } from '../exercise-time';
import { CombatReplayComponent } from './combat-scene';
import { defaultScene, siteMarkers } from './scene';
import { ActivityMapComponent } from './activity-map';
import { landscapes, runLandscape, sameBaseline } from '../exercise-scene/locations';
import { ExerciseReplay } from '../exercise-scene/replay';
import { WorkflowBattleComponent, canPlayBattle } from './workflow-battle';

/** Use only changes frozen with the projection, never the current event catalogue. */
export function replayConditions(run:Pick<Run,'conditions'|'case_id'>,offset:CalendarOffset=null){
  const conditions=run.conditions;
  const labels:string[]=[];
  const injection=conditions['injection_xt'];
  if(conditions['injection_id']){
    const stamp=typeof injection==='string'?Date.parse(injection):NaN;
    labels.push(Number.isFinite(stamp)?'Event '+exerciseLabel(stamp,offset):'Prepared event');
  }
  const changes=conditions['changes'];
  if(Array.isArray(changes)){
    for(const change of changes){
      if(!change || typeof change!=='object')continue;
      if((change.kind==='duration'||change.kind==='delay_activity') && typeof change.code==='string' &&
        Number.isInteger(change.minutes) && change.minutes>=0)labels.push(change.code+' +'+change.minutes+' min');
      else if(change.kind==='headcount' && Number.isInteger(change.people) && change.people>0)
        labels.push(change.people+' staff');
    }
  }
  if(labels.length)return labels.join(' · ');
  if(run.case_id)return 'Case '+run.case_id.slice(0,8);
  return Array.isArray(changes)&&changes.length?'Changed conditions':'Base case';
}

@Component({
  selector:'app-run-playback',host:{'[class.planning]':'!activeBattle()','(document:fullscreenchange)':'syncFullscreen()'},
  imports:[LiveTime, MatDialogModule,XtPipe,EffortPipe,SyntheticBannerComponent,BasisLabelComponent,QueryStatusComponent,
    CombatReplayComponent,ExerciseReplay,ReplayTimelineComponent,ObjectiveOutcomePipe,ActivityMapComponent,WorkflowBattleComponent],
  templateUrl:'./player.html',
  styleUrl:'./player.css',
})
export class RunPlaybackComponent {
  private api=inject(DtSimulationService);
  private data=inject<RunSelection>(MAT_DIALOG_DATA);
  private destroy=inject(DestroyRef);
  private host=inject<ElementRef<HTMLElement>>(ElementRef);
  private body=viewChild('body',{read:ElementRef<HTMLElement>});
  private viewer=viewChild<ElementRef<HTMLElement>>('viewer');
  private activities=viewChild<ElementRef<HTMLElement>>('activities');
  private sceneChoice=viewChild<ElementRef<HTMLSelectElement>>('settingChoice');
  private canvas=viewChild<ElementRef<HTMLCanvasElement>>('stage');
  private combat=viewChild(CombatReplayComponent);
  private exercise=viewChild(ExerciseReplay);
  private frame=0;
  private renderer?:ProjectedStage;
  private refresh=signal(0);
  private low=false;
  private resume?:ReplayCursor;
  readonly fullscreen=signal(false);
  readonly showingDetails=signal(false);
  readonly screenNotice=signal('');
  readonly sample=this.data.sample;
  readonly exerciseTitle=this.data.exerciseTitle;
  private scoped=inject(ScopedApi);
  readonly canPlay=computed(()=>!!this.data.reviewPractice && !this.sample &&
    this.selected()===this.data.id && canPlayBattle(this.scoped));
  readonly battleMode=signal(!!this.data.battle);
  readonly activeBattle=computed(()=>{
    const run=this.run();
    return this.battleMode() && this.canPlay() && run?.status==='succeeded' && this.options.state()==='ready'?run:null;
  });
  readonly reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
  readonly selected=signal(this.data.id);
  readonly options=new View(()=>from(this.data.choices).pipe(
    mergeMap(id=>this.api.playback(id).pipe(map(run=>{
      if(this.sample && !matchesSample(this.sample,run))throw new InvalidPayload();
      return run;
    }),catchError((error:unknown)=>{
      // A missing peer is optional. A lost session, permission or generation
      // invalidates the entire comparison, even if the selected run arrived first.
      const accessChanged=error instanceof HttpErrorResponse && [401,403,409].includes(error.status);
      return id===this.selected() || accessChanged ? throwError(()=>error) : EMPTY;
    })),4),
    toArray(),map(runs=>runs.sort((a,b)=>this.data.choices.indexOf(a.id)-this.data.choices.indexOf(b.id)))
  ));
  readonly unavailableChoices=computed(()=>this.data.choices.length-(this.options.value()?.length??0));
  readonly run=computed(()=>this.options.value()?.find(r=>r.id===this.selected()));
  readonly scenes=['Land','Sea','Air'].map(domain=>({domain,items:battles.filter(b=>b.domain===domain)}));
  readonly setting=signal<string|undefined>(this.data.scene);
  readonly unavailable=linkedSignal(()=>{this.run();this.setting();return false;});
  readonly terrain=landscapes;
  readonly area=computed(()=>runLandscape(this.run()));
  readonly areaView=computed(()=>!this.setting()||this.setting()==='area'?this.area():null);
  readonly savedMap=computed(()=>{
    // A view query may see the new child before Angular binds its required
    // inputs. Wait for the matching sealed snapshot, also when switching runs.
    const area=this.exercise(),snapshot=area?.snapshot(),run=this.run();
    return area && snapshot && run && sameBaseline(run,snapshot)?siteMarkers(area.sites(),area.selected()):[];
  });
  readonly scene=computed(()=>{
    const run=this.run(),setting=this.setting();
    if(!run || !run.activities.length || setting==='stations'||this.areaView())return undefined;
    if(setting)return battles.find(b=>b.id===setting);
    if(!run.artwork_available)return undefined;
    // An exercise launch must never fall through to the library's first battle.
    if(this.exerciseTitle && run.scene_id!=='cloud-field' && run.scene_id!=='blue-quay')return undefined;
    return defaultScene(run.scene_id);
  });
  readonly window=computed(()=>{
    const runs=this.options.value();
    return runs?.length?replayClock(runs,this.resume):null;
  });
  readonly now=computed(()=>{
    this.refresh();
    const window=this.window();
    return window?window.start+window.clock.position*60_000:0;
  });
  readonly rows=computed(()=>{
    const run=this.run();
    return run?rowsAt(run,this.now()):[];
  });
  readonly stats=computed(()=>activityStats(this.rows()));
  readonly stations=computed(()=>this.rows().filter(row=>!!row.activity.binding));
  readonly selectedStation=linkedSignal(()=>{this.run();this.setting();return -1;});
  readonly stationZoom=linkedSignal(()=>{this.run();this.setting();return 1;});
  readonly alternatives=computed(()=>this.options.value()?.filter(r=>r.id!==this.selected() && r.status==='succeeded')??[]);
  readonly peerId=linkedSignal(()=>this.alternatives()[0]?.id);
  readonly peer=computed(()=>this.alternatives().find(r=>r.id===this.peerId()));
  readonly comparison=computed(()=>{
    const a=this.run(),b=this.peer();
    if(!a || !b || a.status!=='succeeded')return null;
    return [{run:a,stats:this.stats()},{run:b,stats:activityStats(rowsAt(b,this.now()))}];
  });
  readonly rates=speeds;
  readonly margin=margin;
  private readonly calendar=inject(ExerciseCalendar);
  readonly conditions=(run:Run)=>replayConditions(run,this.calendar.offset());
  readonly parse=Date.parse;
  constructor(){
    // The title, selectors and timeline can wrap independently at browser zoom.
    // Measure their actual space without tying canvas height to the scroll position.
    afterRenderEffect(cleanup=>{
      const body=this.body()?.nativeElement,viewer=this.viewer()?.nativeElement;
      if(!body || !viewer || !this.combat() || typeof ResizeObserver==='undefined')return;
      const fit=()=>{
        const offset=viewer.getBoundingClientRect().top-body.getBoundingClientRect().top+body.scrollTop;
        const room=Math.max(344,Math.floor(body.clientHeight-offset-10));
        viewer.style.setProperty('--scene-room',room+'px');
        this.updateSection();
      };
      const resize=new ResizeObserver(fit);
      resize.observe(body);
      for(const child of body.children){
        if(child===viewer)break;
        resize.observe(child);
      }
      fit();
      cleanup(()=>resize.disconnect());
    });
    effect(onCleanup=>{
      const canvas=this.canvas()?.nativeElement;
      const run=this.run();
      if(!canvas || !run || !run.activities.length || run.status!=='succeeded')return;
      let cancelled=false;
      const failed=()=>{if(!cancelled)this.stationFailure();};
      const lose=(e:Event)=>{e.preventDefault();failed();};
      canvas.addEventListener('webglcontextlost',lose);
      import('./stage').then(({ProjectedStage})=>{
        if(cancelled || this.unavailable())return;
        this.renderer=new ProjectedStage(canvas,this.stations(),this.low,failed,this.reduced);
        this.camera();
      }).catch(failed);
      onCleanup(()=>{cancelled=true;canvas.removeEventListener('webglcontextlost',lose);this.renderer?.dispose();this.renderer=undefined;});
    });
    effect(()=>{this.rows();untracked(()=>this.draw());});
    effect(()=>{this.stationZoom();this.selectedStation();untracked(()=>this.camera());});
    this.destroy.onDestroy(()=>cancelAnimationFrame(this.frame));
  }
  private camera(){
    if(this.unavailable())return;
    try{this.renderer?.cameraView(this.selectedStation(),this.stationZoom());}catch{this.stationFailure();}
  }
  station(index:number){
    this.selectedStation.set(index);
    this.stationZoom.set(1);
  }
  zoom(scale:number){this.stationZoom.update(z=>Math.max(.75,Math.min(2.5,z*scale)));}
  syncFullscreen(){this.fullscreen.set(document.fullscreenElement===this.host.nativeElement);}
  updateSection(){
    const body=this.body()?.nativeElement,heading=this.activities()?.nativeElement;
    if(!body || !heading || !this.combat())return;
    this.showingDetails.set(heading.getBoundingClientRect().top<body.getBoundingClientRect().bottom-40);
  }
  switchSection(){
    const body=this.body()?.nativeElement,heading=this.activities()?.nativeElement;
    if(!body || !heading)return;
    if(this.showingDetails()){
      body.scrollTop=0;
      this.sceneChoice()?.nativeElement.focus({preventScroll:true});
    }else{
      heading.scrollIntoView({block:'start',behavior:'instant'});
      heading.focus({preventScroll:true});
    }
  }
  async toggleScreen(){
    this.screenNotice.set('');
    try{
      if(this.fullscreen())await document.exitFullscreen();
      else await this.host.nativeElement.requestFullscreen();
      this.syncFullscreen();
    }catch{this.screenNotice.set('Full screen is unavailable in this browser. The replay controls remain active.');}
  }
  private draw(){
    if(this.unavailable())return;
    try{this.renderer?.render(this.stations());}catch{this.stationFailure();}
  }
  private stationFailure(){
    if(this.unavailable())return;
    this.pause();
    // Removing the failed canvas also releases its renderer and resize listener.
    this.unavailable.set(true);
  }
  private update(){this.refresh.update(value=>value+1);}
  retryChoices(){
    if(this.options.busy())return;
    this.pause();
    const window=this.window();
    this.resume=window ? {at:this.now(),rate:window.clock.rate}:undefined;
    this.options.refresh();
  }
  change(id:string){
    this.pause();
    const previous=this.selected();
    if(id!==previous && this.options.value()?.some(run=>run.id===id)){
      this.selected.set(id);
      this.peerId.set(previous);
    }
  }
  jump(event:{at:number;code?:string}){
    const window=this.window();
    if(!window)return;
    this.pause();
    window.clock.seek((event.at-window.start)/60_000);
    this.update();
    if(!event.code)return;
    if(this.scene())this.combat()?.focus(event.code);
    else if(this.areaView()){
      const area=this.exercise(),site=area?.sites().find(s=>s.activity===event.code);
      if(site)area?.focus.set(site.key);
    }else this.station(this.stations().findIndex(row=>row.activity.activity_code===event.code));
  }
  // The slider is in minutes. Decimal fractions for one second made the
  // browser round End down to one second before the final saved state.
  seek(value:number){
    this.pause();
    const clock=this.window()?.clock;
    if(clock)clock.seek(value>=clock.duration?clock.duration:Math.round(value*60)/60);
    this.update();
  }
  stepSecond(event:KeyboardEvent){
    const clock=this.window()?.clock;
    if(!clock || event.ctrlKey || event.metaKey || event.altKey)return;
    const direction=event.key==='ArrowRight'||event.key==='ArrowUp'?1:
      event.key==='ArrowLeft'||event.key==='ArrowDown'?-1:0;
    if(!direction)return;
    event.preventDefault();
    this.seek((Math.round(clock.position*60)+direction)/60);
  }
  step(direction:1|-1){this.pause();this.window()?.clock.step(direction);this.update();}
  speed(value:number){this.window()?.clock.speed(value);this.update();}
  reset(){this.pause();this.window()?.clock.reset();this.update();}
  pause(){cancelAnimationFrame(this.frame);this.window()?.clock.pause();this.update();}
  switchMode(battle:boolean){
    if(battle && !this.canPlay())return;
    this.pause();
    if(document.fullscreenElement && this.host.nativeElement.contains(document.fullscreenElement)){
      void document.exitFullscreen().catch(()=>this.syncFullscreen());
    }
    this.battleMode.set(battle);
    if(!battle){
      this.showingDetails.set(false);
      requestAnimationFrame(()=>this.sceneChoice()?.nativeElement.focus({preventScroll:true}));
    }
  }
  retry(){this.low=true;this.unavailable.set(false);}
  play(){
    this.pause();
    const clock=this.window()?.clock;
    if(!clock)return;
    clock.play();
    const tick=()=>{clock.tick();this.update();if(clock.playing)this.frame=requestAnimationFrame(tick);};
    tick();
  }
}
