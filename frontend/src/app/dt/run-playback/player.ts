import { Component, DestroyRef, ElementRef, computed, effect, inject, linkedSignal, signal, untracked, viewChild } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogModule } from '@angular/material/dialog';
import { EMPTY, catchError, from, map, mergeMap, throwError, toArray } from 'rxjs';
import { BasisLabelComponent, EffortPipe, SyntheticBannerComponent } from '../../shared/primitives';
import { XtPipe } from '../api';
import { speeds } from '../geography/playback';
import { QueryStatusComponent, View, margin } from '../planning/state';
import { DtSimulationService } from '../runs/service';
import type { Run } from '../runs/service';
import type { RunSelection } from './launcher';
import { replayClock, project, type ReplayCursor } from './projection';
import type { ProjectedStage } from './stage';
import { battles } from '../encounters/battles';
import { CombatReplayComponent } from './combat-scene';
import { defaultScene } from './scene';
import { landscapes, runLandscape } from '../exercise-scene/locations';
import { ExerciseReplay } from '../exercise-scene/replay';

/** Use only changes frozen with the projection, never the current event catalogue. */
export function replayConditions(run:Pick<Run,'conditions'|'case_id'>){
  const conditions=run.conditions;
  const labels:string[]=[];
  const injection=conditions['injection_xt'];
  if(conditions['injection_id']){
    const stamp=typeof injection==='string'?Date.parse(injection):NaN;
    labels.push(Number.isFinite(stamp)?'Event '+new Date(stamp).toISOString().slice(11,16):'Prepared event');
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
  selector:'app-run-playback',host:{class:'planning'},
  imports:[MatDialogModule,XtPipe,EffortPipe,SyntheticBannerComponent,BasisLabelComponent,QueryStatusComponent,CombatReplayComponent,ExerciseReplay],
  templateUrl:'./player.html',
  styles:`
    :host {display:flex;flex-direction:column;height:100%;max-height:98dvh;min-height:0}
    :host .playback-body.mat-mdc-dialog-content {max-height:none;min-height:0;flex:1;padding-top:0}
    .replay-title {display:flex;align-items:center;justify-content:space-between;gap:4px 14px;padding:12px 24px;border-bottom:1px solid var(--line);background:linear-gradient(110deg,#0f3859,#041c33)}
    .replay-title h2[mat-dialog-title] {margin:0;padding:0;line-height:1.25;font-size:1.25rem}
    .replay-title h2[mat-dialog-title]::before {display:none}
    .playback-body .intro {margin:12px 0;display:flex;align-items:center;gap:8px 18px;justify-content:space-between}
    .playback-body .intro p {margin:3px 0 0}
    .playback-body .intro label {display:flex;align-items:center;gap:8px;font-size:.88rem}
    .playback-body .intro select {width:auto;max-width:100%;margin:0}
    :host .mat-mdc-dialog-actions {min-height:0;padding-block:6px}
    .intro>*,.actions>*,.viewer>* {min-width:0;max-width:100%}
    .intro select {width:100%;max-width:100%}
    .transport {background:#061b32;border:1px solid #315069;border-radius:12px;padding:12px 16px;margin-bottom:16px}
    .transport .actions {gap:6px 10px}
    .transport .count {font-family:var(--mono);letter-spacing:.01em;margin-inline-end:auto}
    .transport button.primary,.transport button.primary:enabled:hover {min-width:76px;background:#75e8f7;color:#06213a;border-color:#75e8f7}
    .transport button.primary:enabled:hover {background:#b8f9ff}
    .transport button.quiet {background:var(--surface);border-color:var(--line);color:#ddf0ff}
    .transport button.quiet:enabled:hover {background:var(--selected);border-color:var(--selected-line)}
    .transport input[type=range]{accent-color:var(--ice);cursor:pointer}
    .transport label {display:flex;align-items:center;gap:8px}
    .transport select {margin:0;min-inline-size:74px}
    .transport .bar-labels {font-variant-numeric:tabular-nums}
    .phase p {font-size:14px;color:var(--muted);margin-block:3px}
    .phase p.warning {color:var(--amber)}
    .phase.done strong {color:var(--aqua)}
    .phase .timeline-rail {height:12px;margin-bottom:2px}
    .phase .timeline-rail .segment {top:3px;bottom:3px}
    .phase.done .timeline-rail .segment {background:var(--aqua)}
    .viewer {display:grid;grid-template-columns:minmax(0,2.25fr) minmax(278px,1fr);gap:20px}
    .viewer h3{margin-top:0}
    .scene-select {display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:.9rem}
    .scene-select select {width:auto;max-width:100%;margin:0}
    .scene-caption {font-size:.875rem;color:var(--muted);margin:8px 0;line-height:1.45}
    .screen {--stage-height:clamp(185px,34vh,390px);background:#091828;border-radius:10px;border:1px solid var(--line);overflow:hidden}
    canvas {display:block;width:100%;height:var(--stage-height)}
    .station-recovery {display:grid;align-content:center;justify-items:center;gap:12px;text-align:center;padding:12px;min-height:var(--stage-height)}
    .station-recovery p {margin:0;max-width:38ch}
    .stations {display:flex;flex-wrap:wrap;gap:.5rem;justify-content:space-around;padding:.6rem;font-size:.85rem;color:var(--blue)}
    .stations span {display:inline-grid;text-align:center;gap:2px;font-variant-numeric:tabular-nums}
    .stations span::before{content:"";border-top:3px solid currentColor}
    .phase {border-left:3px solid var(--blue);padding:8px 12px;margin-bottom:.75rem;border-radius:0 9px 9px 0;background:#123451}
    .done {border-color:var(--aqua)}
    .count {font-size:1.25rem;font-variant-numeric:tabular-nums;color:var(--blue)}
    @media(max-width:760px){
      .replay-title {flex-wrap:wrap;padding:8px 14px}
      .replay-title app-synthetic-banner {justify-content:flex-start}
      .playback-body .intro label {display:grid;grid-template-columns:minmax(0,1fr);gap:3px}
      .playback-body .intro select {width:100%;min-width:0}
      .viewer {grid-template-columns:minmax(0,1fr)}
      mat-dialog-content {padding-inline:14px}
      .intro {margin-block:12px}
      .intro label {flex:1 0 100%}
      .transport {padding:12px}
      .transport .actions {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px}
      .transport label {display:grid;gap:3px}
      .transport button {min-height:44px;padding:8px 5px}
      .transport .count {font-size:clamp(15px,4vw,20px);margin:0}
      .transport .actions button.primary {min-width:0}
      .transport .bar-labels {flex-wrap:wrap}
      .transport .bar-labels span:nth-child(2) {order:3;flex-basis:100%;text-align:left}
      .stations span {max-width:100%}
    }
    @media(max-height:490px){
      mat-dialog-actions {padding-block:4px;min-height:0}
      h2[mat-dialog-title] {font-size:16px;padding-block:0}
    }
  `,
})
export class RunPlaybackComponent {
  private api=inject(DtSimulationService);
  private data=inject<RunSelection>(MAT_DIALOG_DATA);
  private destroy=inject(DestroyRef);
  private canvas=viewChild<ElementRef<HTMLCanvasElement>>('stage');
  private frame=0;
  private renderer?:ProjectedStage;
  private refresh=signal(0);
  private low=false;
  private resume?:ReplayCursor;
  readonly reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
  readonly selected=signal(this.data.id);
  readonly options=new View(()=>from(this.data.choices).pipe(
    mergeMap(id=>this.api.playback(id).pipe(catchError(error=>id===this.selected()?throwError(()=>error):EMPTY)),4),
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
  readonly scene=computed(()=>{
    const run=this.run(),setting=this.setting();
    if(!run || !run.activities.length || setting==='stations'||this.areaView())return undefined;
    if(setting)return battles.find(b=>b.id===setting);
    if(!run.artwork_available)return undefined;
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
    return run?.activities.map(row=>project(row,this.now(),Date.parse(run.horizon_xt),Date.parse(run.baseline_xt)))??[];
  });
  readonly stations=computed(()=>this.rows().filter(row=>!!row.activity.binding));
  readonly rates=speeds;
  readonly margin=margin;
  readonly conditions=replayConditions;
  readonly parse=Date.parse;
  constructor(){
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
        this.renderer=new ProjectedStage(canvas,this.stations(),this.low,failed);
      }).catch(failed);
      onCleanup(()=>{cancelled=true;canvas.removeEventListener('webglcontextlost',lose);this.renderer?.dispose();this.renderer=undefined;});
    });
    effect(()=>{this.rows();untracked(()=>this.draw());});
    this.destroy.onDestroy(()=>cancelAnimationFrame(this.frame));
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
    if(this.options.value()?.some(run=>run.id===id))this.selected.set(id);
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
