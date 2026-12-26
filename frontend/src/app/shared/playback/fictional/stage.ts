import { Component, DestroyRef, ElementRef, computed, effect, inject, input, output, signal, untracked, viewChild } from '@angular/core';
import type { Frame } from './story';
import type { BasinRenderer, ScreenName } from './renderer';

@Component({
  selector:'app-story-map',
  template:`
   <svg viewBox="-2 -3 94 67" role="img" [attr.aria-label]="'Lantern Basin, north up, at minute '+frame().time.toFixed(1)">
    <rect x="-2" y="-3" width="94" height="67" fill="#112c35"/>
    <path d="M0 12H90M0 24H90M0 36H90M0 48H90M15 0V60M30 0V60M45 0V60M60 0V60M75 0V60" stroke="#2b4651" stroke-width=".28"/>
    <path d="M42 5V31L21 43H76" fill="none" stroke="#52605f" stroke-width="4"/>
    <path d="M6 30H26V57H6ZM31 19H53V37H31ZM66 29H85V45H66Z" fill="#244750" stroke="#7a9a9b" stroke-width=".5"/>
    <path d="M37 11V6H47V11" fill="none" stroke="#d9a663" stroke-width="1.5"/>
    <g fill="#dff4ff" font-size="3.4" font-weight="600" text-anchor="middle">
      <text x="42" y="3">Painted arch</text><text x="42" y="41">Square</text>
      <text x="16" y="61">Glass Yard</text><text x="75" y="27">Lantern Hall</text><text x="85" y="5">↑ N</text>
    </g>
    @for (mark of marks();track mark.key) {
      <g [attr.transform]="'translate('+mark.x+' '+mark.y+')'">
        <title>{{mark.name}} · {{mark.state}}</title>
        <rect x="-2.1" y="-1.9" width="4.2" height="3.8" [attr.rx]="mark.team?1.9:.35" [attr.transform]="mark.id.startsWith('S')?'rotate(45)':null"
          [attr.fill]="mark.color" stroke="#071e27" stroke-width=".32"/>
        <text y=".93" text-anchor="middle" fill="#091a1d" font-size="2.8" font-weight="800">{{mark.id}}</text>
        @if(mark.damaged){<path d="M-2.1 -2L2.1 2M2.1 -2L-2.1 2" stroke="#ff5545" stroke-width=".8"/>}
      </g>
    }
   </svg>
   <p>L · Luma &nbsp; V · Vale &nbsp; S · Sunbird &nbsp; D · Dusk &nbsp; × · Scripted damage</p>
  `,
  styles:`:host{display:block;min-width:0}svg{display:block;width:100%;height:auto;aspect-ratio:94/67;max-height:38dvh;stroke:none;stroke-width:0;fill:none}p{margin:.4rem 0;font-size:.84rem;line-height:1.5;color:var(--muted)}`
})
export class StoryMap {
  readonly frame=input.required<Frame>();
  readonly marks=computed(()=>this.frame().actors.flatMap(({actor,pose,clip,damaged})=>{
    const kind=actor.model_key,team=kind==='Luma'||kind==='Vale';
    if(actor.parent||kind==='Set'||team&&!actor.actor_key.endsWith('-2'))return [];
    return [{key:actor.actor_key,name:team?kind:actor.label,state:clip,damaged,team,
      color:kind==='Luma'?'#82f9d6':kind==='Vale'?'#f3f0a9':kind==='Sunbird'?'#f8ba60':'#d6b0fc',
      x:pose[0],y:60-pose[1],id:kind.slice(0,1)+(team?'':actor.actor_key.slice(-1))}];
  }));
}

@Component({
  selector:'app-story-stage',
  imports:[StoryMap],
  host:{'[class.map-only]':'failed()'},
  template:`
  @if(failed()){
    <div class="fallback">
      <div role="alert">3D unavailable. Use Play or Next event to continue with the map, captions and cast list. Retry 3D returns to the same point in the story.</div>
      <button (click)="retry()">Retry 3D</button>
      <app-story-map [frame]="frame()"/>
    </div>
  }@else{
    <canvas #surface aria-label="Lantern Basin fictional 3D view" [attr.data-ready]="ready()"></canvas>
    @if(!ready()){<span class="load">Preparing local 3D…</span>}
    @for(name of names();track name.label){
      <span class="name" aria-hidden="true" [attr.data-kind]="name.kind" [style.left.%]="name.x" [style.top.%]="name.y">{{name.label}}</span>
    }
  }`,
  styles:`
    :host{display:block;position:relative;background:#162b36;overflow:hidden;border-radius:.55rem;min-width:0}
    canvas{display:block;width:100%;height:100%;position:absolute;inset:0}
    .name,.load{position:absolute;transform:translate(-50%,-100%);background:#08222ced;border-radius:.24rem;
      padding:.15rem .35rem;color:#fff;font-size:clamp(.68rem,1vw,.85rem);pointer-events:none;white-space:nowrap}
    .load{top:48%;left:50%}.name[data-kind=Dusk]{background:#43295c}.name[data-kind=Sunbird]{background:#623b13}
    .name[data-kind=Luma],.name[data-kind=Vale]{background:#064a48}
    :host(.map-only){aspect-ratio:auto}
    .fallback{padding:1rem}button{min-height:42px;margin:.6rem 0}
  `
})
export class StoryStage {
  readonly frame=input.required<Frame>();
  readonly lost=output<void>();
  readonly failed=signal(false);
  readonly ready=signal(false);
  readonly names=signal<ScreenName[]>([]);
  private readonly surface=viewChild<ElementRef<HTMLCanvasElement>>('surface');
  private readonly destroy=inject(DestroyRef);
  private renderer?:BasinRenderer;
  constructor(){
    effect(onCleanup=>{
      const canvas=this.surface()?.nativeElement;
      if(!canvas)return;
      let live=true;
      const resize=new ResizeObserver(()=>this.draw());
      resize.observe(canvas);
      import('./renderer').then(({BasinRenderer})=>{
        if(!live||this.destroy.destroyed)return;
        this.renderer=new BasinRenderer(canvas,()=>this.failure());this.draw();
      }).catch(()=>{if(live)this.failure();});
      onCleanup(()=>{live=false;resize.disconnect();this.renderer?.dispose();this.renderer=undefined;});
    });
    effect(()=>{const frame=this.frame();untracked(()=>this.draw(frame));});
  }
  private draw(frame=this.frame()){
    if(!this.renderer||this.destroy.destroyed||this.failed())return;
    try{this.names.set(this.renderer.render(frame));this.ready.set(true);}
    catch{this.failure();}
  }
  private failure(){
    if(this.destroy.destroyed||this.failed())return;
    this.failed.set(true);this.ready.set(false);this.names.set([]);this.lost.emit();
  }
  retry(){this.failed.set(false);}
}
