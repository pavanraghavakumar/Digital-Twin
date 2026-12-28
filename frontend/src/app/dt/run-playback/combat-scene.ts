import { Component, ElementRef, computed, effect, input, linkedSignal, output, signal, viewChild } from '@angular/core';
import type { Viewer } from '../encounters/viewer';
import { names, type Battle } from '../encounters/battles';
import type { Run } from '../runs/service';
import type { Projection } from './projection';
import { activityScene, followActivity, groupSize, laneOrder, replayTags, sceneMotion } from './scene';

@Component({
  selector:'app-combat-replay',
  template:`
    <div class="tools">
      <label>Camera
        <select #camera aria-label="Camera" [value]="view()" (change)="view.set(camera.value)">
          <option value="auto">Follow active task</option>
          <option value="overview">Overview</option>
          <option value="overhead">Overhead</option>
          @for(unit of sim().units;track unit.id){
            <option [value]="unit.id">Follow {{unit.name}} · {{names[unit.kind]}}</option>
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
      <button type="button" class="quiet" (click)="resetCamera()">Reset view</button>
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
    </div>
    @if(state()==='software' || state()==='failed'){
      <div class="actions">
        @if(state()==='software'){<span>Reduced graphics</span>}
        <button type="button" class="quiet" (click)="restart(false)">Retry 3D</button>
      </div>
    }
    <p class="hint">Select a task to follow its model. Drag to rotate and scroll or pinch to zoom.</p>
    <div class="legend" role="group" aria-label="Activity models">
      @for(unit of sim().units;track unit.name){
        <button type="button" class="quiet" [attr.aria-pressed]="view()===unit.id.toString()" (click)="view.set(unit.id.toString())">
          {{unit.name}} · {{names[unit.kind]}} · {{visible()[unit.id]?.state}}
        </button>
      }
    </div>`,
  styles:`
    :host{display:flex;flex-direction:column;min-width:0}
    .tools,.legend{display:flex;gap:6px 12px;align-items:end;flex-wrap:wrap}
    .tools{margin:10px 0 0}
    label{min-width:0;max-width:100%;font-size:.9rem;display:flex;align-items:center;gap:8px;flex-wrap:wrap}
    select{max-width:100%;margin-bottom:0}
    .hint{font-size:.85rem;color:var(--muted);line-height:1.45;margin:8px 0}
    .landscape{order:-1;position:relative;border-radius:12px;overflow:hidden;background:#091828;color:white}
    canvas{width:100%;height:clamp(240px,calc(98dvh - 420px),640px);display:block;touch-action:none}
    .landscape p{position:absolute;top:45%;margin:0;width:100%;text-align:center;color:white}
    .tag{pointer-events:none;position:absolute;transform:translate(-50%,-100%);display:flex;align-items:center;
      padding:3px 7px;gap:7px;font:600 12px/16px var(--font);font-variant-numeric:tabular-nums;box-sizing:border-box;
      white-space:nowrap;border-radius:6px;background:#061d35ed;color:#8be9ff;box-shadow:0 1px 4px #061d3566}
    .tag span{min-width:0;overflow:hidden;text-overflow:ellipsis;color:white}
    .tag::after{content:'';position:absolute;top:100%;left:50%;transform:translateX(-50%);
      border:4px solid transparent;border-top-color:#061d35ed}
    .tag.below::after{top:auto;bottom:100%;border-color:transparent transparent #061d35ed}
    .tag.done{color:#91f3cb}
    .legend{gap:5px}
    .legend button{font-size:.8rem;white-space:normal;overflow-wrap:anywhere;min-height:40px;padding:6px 9px;max-width:100%;border:1px solid var(--line)}
    .legend button[aria-pressed=true]{background:var(--selected);border-color:var(--selected-line)}
  `,
})
export class CombatReplayComponent {
  readonly run=input.required<Run>();
  readonly rows=input.required<Projection[]>();
  readonly at=input.required<number>();
  readonly battle=input.required<Battle>();
  readonly suspended=output<void>();
  readonly names=names;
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
  private readonly reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
  readonly view=linkedSignal<string>(()=>{this.sim();return this.reduced?'overview':'auto';});
  readonly state=signal<'loading'|'webgl'|'software'|'failed'>('loading');
  readonly tags=signal<ReturnType<typeof replayTags>>([]);
  private readonly attempt=signal({cpu:false});
  readonly surfaceKey=computed(()=>({scene:this.sim(),attempt:this.attempt()}));
  private readonly canvas=viewChild<ElementRef<HTMLCanvasElement>>('stage');
  private readonly reset=signal(0);
  resetCamera(){this.reset.update(n=>n+1);}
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
      let disposed=false,viewer:Viewer|undefined,frame=0,last=0,prior=-1,priorCamera='';
      this.state.set('loading');
      this.tags.set([]);
      const recover=()=>{
        if(disposed)return;
        if(!attempt.cpu)this.restart(true);
        else {this.suspended.emit();this.state.set('failed');}
      };
      const draw=(stamp:number)=>{
        if(!viewer || disposed)return;
        const rows=this.visible(),at=this.at(),view=this.view();
        const focus=view==='auto'?this.active():Number(view);
        const camera=view+':'+focus+':'+this.reset();
        try {
          if(camera!==priorCamera){
            const mode=view==='overview'?'Overview':view==='overhead'?'Overhead':'Follow';
            viewer.camera(mode,mode==='Follow'?focus:0);
            priorCamera=camera;
          }
          if((viewer.dirty || at!==prior) && (!last || stamp-last>=(viewer.software?80:32))){
            prior=at;last=stamp;
            const elapsed=Math.max(0,(at-baseline)/60000);
            const anchors=viewer.render(scene,elapsed,this.reduced,sceneMotion(scene.battle,rows));
            // Publish percentages and positions together, including on a throttled software frame.
            this.tags.set(replayTags(anchors,rows,focus,canvas.clientWidth,canvas.clientHeight));
            this.state.set(viewer.software?'software':'webgl');
          }
          frame=requestAnimationFrame(draw);
        }catch{recover();}
      };
      void import('../encounters/viewer').then(({Viewer})=>{
        if(disposed || !canvas.isConnected)return;
        viewer=new Viewer(canvas,scene,recover,attempt.cpu);
        frame=requestAnimationFrame(draw);
      }).catch(recover);
      cleanup(()=>{disposed=true;cancelAnimationFrame(frame);viewer?.dispose();});
    });
  }
}
