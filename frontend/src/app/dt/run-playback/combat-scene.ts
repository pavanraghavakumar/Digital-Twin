import { Component, ElementRef, computed, effect, input, linkedSignal, output, signal, viewChild } from '@angular/core';
import type { Viewer } from '../encounters/viewer';
import { names, type Battle } from '../encounters/battles';
import type { Run } from '../runs/service';
import type { Projection } from './projection';
import { activityScene, followActivity, groupSize, laneOrder, mapMarkers, mapPaths, replayTags, sceneMotion } from './scene';
import { ActivityMapComponent } from './activity-map';
import { IconComponent } from '../../shared/icon';
import { XtPipe } from '../api';
import { activityLabels } from './activity-kind';

@Component({
  selector:'app-combat-replay',
  imports:[ActivityMapComponent,IconComponent,XtPipe],
  host:{'[class.wide-map]':'wideMap()'},
  template:`
    <div class="tools" role="group" aria-label="Scene camera">
      <label>Camera
        <select #camera aria-label="Camera" [value]="view()" (change)="view.set(camera.value)">
          <option value="auto">Follow active task</option>
          <option value="overview">Overview</option>
          <option value="overhead">Overhead</option>
          @for(unit of sim().units;track unit.id){
            <option [value]="unit.id">Follow {{unit.name}} · {{labels[sim().pads[unit.id]?.kind??'travel']}}</option>
          }
        </select>
      </label>
      @if(pages().length>1){
        <label>Activity group
          <select #group [value]="page()" (change)="page.set(+group.value)">
            @for(label of pages();track $index){<option [value]="$index">{{label}}</option>}
          </select>
        </label>
      }
      <button type="button" class="quiet" (click)="view.set(view()==='overhead'?'auto':'overhead')">
        {{view()==='overhead'?'Follow active task':'Show all tasks'}}
      </button>
      <button type="button" class="quiet" (click)="resetCamera()"><app-icon name="rotate"/>Reset view</button>
      <div class="zoom">
        <button type="button" aria-label="Zoom out" title="Zoom out" [disabled]="!ready()" (click)="adjust(1.25)">−</button>
        <button type="button" aria-label="Zoom in" title="Zoom in" [disabled]="!ready()" (click)="adjust(.8)">+</button>
      </div>
    </div>
    <div class="landscape" [attr.data-scene]="battle().id" [attr.data-run]="run().id" [attr.data-renderer]="state()">
      @for(surface of [surfaceKey()];track surface){
        <canvas #stage aria-hidden="true"></canvas>
      }
      @if(state()==='loading'){<p role="status">Loading 3D scene…</p>}
      @if(state()==='failed'){<p role="alert">Scene unavailable. The saved timeline is still available.</p>}
      @for(tag of tags();track tag.id){
        <span aria-hidden="true" class="tag" [style.left.px]="tag.x" [style.top.px]="tag.y"
          [style.max-width.px]="tag.width" [class.done]="tag.row.finished" [class.below]="tag.below">
          <span>{{tag.row.activity.activity_code}}</span> {{tag.row.percent}}%
        </span>
      }
      @if(state()==='software' || state()==='failed'){
        <button type="button" class="retry" (click)="restart(false)">
          @if(state()==='software'){Reduced graphics · }Retry 3D
        </button>
      }
    </div>
    <aside class="model-map" aria-label="Activity blueprint">
      <div class="map-heading">
        <h3><app-icon name="layers"/>Blueprint</h3>
        <button type="button" class="resize" [attr.aria-pressed]="wideMap()" (click)="wideMap.set(!wideMap())">
          <app-icon name="bounds"/>{{wideMap()?'Shrink':'Enlarge'}}
        </button>
      </div>
      <app-activity-map [markers]="markers()" [paths]="paths()" [focus]="focusIndex()"
        [taskNames]="taskNames()" (picked)="follow($event)"/>
      <p class="hint">Select a number or a task to follow it in 3D.</p>
      <div class="legend" role="group" aria-label="Activity models">
        @for(unit of sim().units;track unit.name){
          @let row=visible()[unit.id]!;
          <button type="button" [class.current]="focusIndex()===unit.id" [class.done]="row.finished"
            [attr.aria-pressed]="view()===unit.id.toString()" (click)="follow(unit.id)">
            <b>{{unit.id+1}}</b>
            <span class="model" [attr.data-activity-kind]="sim().pads[unit.id]?.kind??'travel'">
              <strong>{{unit.name}}</strong> · {{labels[sim().pads[unit.id]?.kind??'travel']}} · {{names[unit.kind]}}
            </span>
            <span class="state">{{row.state}}</span>
            <span class="percent">{{row.percent}}%</span>
            <span class="timing">
              {{row.activity.start_xt?(row.activity.start_xt|xt):'No start'}} → {{row.activity.end_xt?(row.activity.end_xt|xt):'No finish'}}
              · {{row.activity.staff}} staff
            </span>
            <span class="meter" aria-hidden="true"><i [style.width.%]="row.percent"></i></span>
          </button>
        }
      </div>
    </aside>`,
  styleUrl:'./combat-scene.css',
})
export class CombatReplayComponent {
  readonly run=input.required<Run>();
  readonly rows=input.required<Projection[]>();
  readonly at=input.required<number>();
  readonly battle=input.required<Battle>();
  readonly suspended=output<void>();
  readonly names=names;
  readonly labels=activityLabels;
  readonly wideMap=signal(false);
  readonly pages=computed(()=>{
    const n=this.run().activities.length;
    return Array.from({length:Math.ceil(n/groupSize)},(_,i)=>
      (i*groupSize+1)+'–'+Math.min((i+1)*groupSize,n)+' of '+n);
  });
  readonly page=linkedSignal(()=>{this.run();return 0;});
  private readonly start=computed(()=>this.page()*groupSize);
  private readonly lanes=computed(()=>laneOrder(this.run().activities).slice(this.start(),this.start()+groupSize));
  readonly visible=computed(()=>this.lanes().map(i=>this.rows()[i]!));
  private readonly active=computed(()=>followActivity(this.visible()));
  readonly sim=computed(()=>activityScene(this.battle(),this.lanes().map(i=>this.run().activities[i]!)));
  readonly taskNames=computed(()=>this.sim().units.map(unit=>unit.name));
  private readonly reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
  readonly view=linkedSignal<string>(()=>{this.sim();return this.reduced?'overview':'auto';});
  readonly focusIndex=computed(()=>this.view()==='auto'?this.active():Number(this.view()));
  readonly paths=computed(()=>mapPaths(this.sim()));
  readonly markers=computed(()=>mapMarkers(this.sim(),this.visible(),this.focusIndex()));
  readonly state=signal<'loading'|'webgl'|'software'|'failed'>('loading');
  readonly ready=computed(()=>this.state()==='webgl' || this.state()==='software');
  readonly tags=signal<ReturnType<typeof replayTags>>([]);
  private readonly attempt=signal({cpu:false});
  readonly surfaceKey=computed(()=>({scene:this.sim(),attempt:this.attempt()}));
  private readonly canvas=viewChild<ElementRef<HTMLCanvasElement>>('stage');
  private readonly reset=signal(0);
  private viewer?:Viewer;
  private wake?:()=>void;
  resetCamera(){this.reset.update(n=>n+1);}
  adjust(scale:number){this.viewer?.adjust(0,scale);}
  follow(id:number){
    this.view.set(String(id));
    this.resetCamera();
  }
  focus(code:string){
    const order=laneOrder(this.run().activities);
    const index=order.findIndex(i=>this.run().activities[i]?.activity_code===code);
    if(index<0)return;
    this.page.set(Math.floor(index/groupSize));
    this.follow(index%groupSize);
  }
  restart(cpu:boolean){
    this.suspended.emit();
    this.attempt.set({cpu});
  }

  constructor(){
    effect(cleanup=>{
      const canvas=this.canvas()?.nativeElement;
      if(!canvas)return;
      const {scene,attempt}=this.surfaceKey();
      const baseline=Date.parse(this.run().baseline_xt);
      const horizon=Date.parse(this.run().horizon_xt);
      let disposed=false,viewer:Viewer|undefined,frame=0,last=0,prior=-1,priorCamera='';
      this.state.set('loading');
      this.tags.set([]);
      const recover=()=>{
        if(disposed)return;
        if(!attempt.cpu)this.restart(true);
        else {this.suspended.emit();this.state.set('failed');}
      };
      const wake=()=>{if(!disposed && viewer && !frame)frame=requestAnimationFrame(draw);};
      const draw=(stamp:number)=>{
        frame=0;
        if(!viewer || disposed)return;
        const rows=this.visible(),at=this.at(),view=this.view();
        const focus=this.focusIndex();
        const camera=view+':'+focus+':'+this.reset();
        try {
          if(camera!==priorCamera){
            const mode=view==='overview'?'Overview':view==='overhead'?'Overhead':'Follow';
            viewer.camera(mode,mode==='Follow'?focus:0);
            priorCamera=camera;
          }
          if(viewer.dirty || at!==prior){
            if(last && stamp-last<(viewer.software?80:32)){wake();return;}
            prior=at;last=stamp;
            const elapsed=Math.max(0,(Math.min(horizon,at)-baseline)/60000);
            const motion=sceneMotion(scene.battle,rows).map((clock,i)=>({...clock,finished:rows[i]!.finished}));
            const anchors=viewer.render(scene,elapsed,this.reduced,motion);
            // Publish percentages and positions together, including on a throttled software frame.
            this.tags.set(replayTags(anchors,rows,focus,canvas.clientWidth,canvas.clientHeight));
            this.state.set(viewer.software?'software':'webgl');
          }
        }catch{recover();}
      };
      void import('../encounters/viewer').then(async({Viewer})=>{
        if(disposed || !canvas.isConnected)return;
        this.viewer=viewer=new Viewer(canvas,scene,recover,attempt.cpu,wake,scene.pads);
        await viewer.loaded;
        if(disposed)return;
        this.wake=wake;
        wake();
      }).catch(recover);
      cleanup(()=>{disposed=true;cancelAnimationFrame(frame);viewer?.dispose(true);this.viewer=undefined;this.wake=undefined;});
    });
    // A paused scene only needs a frame when the camera, canvas or saved time changes.
    effect(()=>{this.at();this.view();this.reset();this.wake?.();});
  }
}
