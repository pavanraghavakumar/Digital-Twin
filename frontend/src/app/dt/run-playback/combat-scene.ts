import { Component, ElementRef, computed, effect, input, linkedSignal, output, signal, viewChild } from '@angular/core';
import type { Tag, Viewer } from '../encounters/viewer';
import { names, type Battle } from '../encounters/battles';
import type { Run } from '../runs/service';
import type { Projection } from './projection';
import { activityScene, followActivity, groupSize, laneOrder, sceneMotion } from './scene';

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
      <button type="button" class="quiet" (click)="resetCamera()">Reset view</button>
    </div>
    <div class="landscape" [attr.data-scene]="battle().id" [attr.data-run]="run().id" [attr.data-renderer]="state()">
      @for(surface of [surfaceKey()];track surface){
        <canvas #stage aria-hidden="true"></canvas>
      }
      @if(state()==='loading'){<p role="status">Loading 3D scene…</p>}
      @if(state()==='failed'){<p role="alert">Scene unavailable. The saved timeline is still available.</p>}
      @for(tag of tags();track tag.id){
        @if(visible()[tag.id];as row){
          <span class="tag" [style.left.%]="tag.x" [style.top.%]="tag.y" [class.done]="row.finished">
            {{row.activity.activity_code}} · {{row.percent}}%
          </span>
        }
      }
    </div>
    @if(state()==='software' || state()==='failed'){
      <div class="actions">
        @if(state()==='software'){<span>Reduced graphics</span>}
        <button type="button" class="quiet" (click)="restart(false)">Retry 3D</button>
      </div>
    }
    <div class="legend" aria-label="Activity models">
      @for(unit of sim().units;track unit.name){
        <button type="button" class="quiet" [attr.aria-pressed]="view()===unit.id.toString()" (click)="view.set(unit.id.toString())">
          {{unit.name}} · {{names[unit.kind]}} · {{visible()[unit.id]?.state}}
        </button>
      }
    </div>`,
  styles:`
    :host{display:flex;flex-direction:column;min-width:0}
    .tools,.legend{display:flex;gap:6px 12px;align-items:end;flex-wrap:wrap}
    .tools{margin:8px 0 12px}
    label{min-width:0;max-width:100%;font-size:.9rem}
    select{max-width:100%;margin-bottom:0}
    .landscape{order:-1;position:relative;border-radius:12px;overflow:hidden;background:#091828;color:white}
    canvas{width:100%;height:clamp(240px,calc(98dvh - 420px),640px);display:block;touch-action:none}
    .landscape p{position:absolute;top:45%;margin:0;width:100%;text-align:center;color:white}
    .tag{pointer-events:none;position:absolute;transform:translate(-50%,-100%);font:600 .75rem var(--font);
      white-space:nowrap;max-width:45%;text-overflow:ellipsis;overflow:hidden;padding:3px 7px;border-radius:5px;
      background:#061d35ed;color:white;border-bottom:2px solid #66cbff}
    .tag.done{border-color:#7ef2c2}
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
  readonly tags=signal<Tag[]>([]);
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
            this.tags.set(viewer.render(scene,elapsed,this.reduced,sceneMotion(scene.battle,rows)));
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
