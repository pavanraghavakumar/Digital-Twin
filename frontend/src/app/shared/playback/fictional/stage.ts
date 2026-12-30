import { Component, DestroyRef, ElementRef, computed, effect, inject, input, output, signal, untracked, viewChild } from '@angular/core';
import type { Frame } from './story';
import type { BasinRenderer, BasinView, ScreenName } from './renderer';
import { CameraGesture, cameraShortcut } from '../../../dt/geography/viewport';
import { IconComponent } from '../../icon';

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
        @if(mark.damaged){<path d="M-2.1 -2L2.1 2M2.1 -2L-2.1 2" [attr.stroke]="frame().safetyDrill?'#ffc04d':'#ff5545'" stroke-width=".8"/>}
      </g>
    }
   </svg>
   <p>L · Luma &nbsp; V · Vale &nbsp; S · Sunbird &nbsp; D · Dusk &nbsp; × · {{frame().safetyDrill?'Maintenance':'Scripted damage'}}</p>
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
  imports:[StoryMap,IconComponent],
  host:{'[class.map-only]':'failed()'},
  template:`
  @if(failed()){
    <div class="fallback">
      <div role="alert">3D unavailable. Use Play or Next event to continue with the map, captions and cast list. Retry 3D returns to the same point in the story.</div>
      <button (click)="retry()">Retry 3D</button>
      <app-story-map [frame]="frame()"/>
    </div>
  }@else{
    <div class="orbit" role="group" aria-label="3D yard controls">
      <span>Drag to orbit · Select a point to move closer</span>
      <button type="button" aria-label="Rotate yard left" title="Rotate left" (click)="turn(-.32,0)"><app-icon name="rotate"/></button>
      <button type="button" aria-label="Rotate yard right" title="Rotate right" (click)="turn(.32,0)"><app-icon name="rotate" class="mirror"/></button>
      <button type="button" aria-label="Zoom out of yard" title="Zoom out" [disabled]="zoom()<=1" (click)="step(-1)">−</button>
      <b>{{zoom()}}×</b>
      <button type="button" aria-label="Zoom into yard" title="Zoom in" [disabled]="zoom()>=4" (click)="step(1)">+</button>
      <button type="button" (click)="resetView()">Reset view</button>
      <button type="button" [attr.aria-pressed]="showNames()" (click)="toggleNames()">Labels</button>
    </div>
    <div class="scene">
    <canvas #surface aria-label="Lantern Basin fictional 3D view" [attr.data-ready]="ready()" tabindex="0"
      aria-description="Drag or use arrows to orbit. Click the yard to focus. Use plus, minus and Home for zoom and reset."
      (pointerdown)="start($event)" (pointermove)="move($event)" (pointerup)="end($event)"
      (pointercancel)="cancel($event)" (lostpointercapture)="cancel($event)"
      (keydown)="keys($event)" (wheel)="wheel($event)"></canvas>
    @if(!ready()){<span class="load">Preparing local 3D…</span>}
    @for(name of showNames()?names():[];track name.label){
      <span class="name" aria-hidden="true" [attr.data-kind]="name.kind" [style.left.%]="name.x" [style.top.%]="name.y">{{name.label}}</span>
    }
    </div>
  }`,
  styles:`
    :host{display:grid;grid-template-rows:auto minmax(0,1fr);position:relative;background:#162b36;overflow:hidden;border-radius:.55rem;min-width:0;container:yard / inline-size}
    .scene{position:relative;overflow:hidden}
    canvas{display:block;width:100%;height:100%;position:absolute;inset:0;cursor:grab;touch-action:none}
    canvas:active{cursor:grabbing}
    canvas:focus-visible{outline:2px solid #9dffec;outline-offset:-2px}
    .orbit{display:flex;align-items:center;gap:.25rem;padding:.4rem;flex-wrap:wrap;background:#081e32;color:#d2e5f4;font-size:.8rem}
    .orbit span{margin-inline:.45rem auto}
    .orbit b{text-align:center;min-width:2.2rem;color:#98f2fa}
    .orbit button{margin:0;padding:.25rem .56rem;min-height:32px;min-width:32px;font:inherit;font-weight:650;color:#e6f6ff;
      background:#11344e;border:1px solid #55768c;border-radius:.42rem;cursor:pointer;--icon-size:16px}
    .orbit button:enabled:hover,.orbit button[aria-pressed=true]{background:#13505e;color:#90fff1;border-color:#6bded7}
    .orbit button:disabled{opacity:.5;cursor:default}
    .orbit button:focus-visible{outline:2px solid #ffc682}
    .mirror{transform:scaleX(-1)}
    @container yard (max-width:42rem){.orbit span{display:none}.orbit{justify-content:center}}
    @container yard (max-width:23rem){.orbit{gap:.16rem;padding:.25rem}.orbit button{min-width:26px;padding:.18rem;font-size:.71rem}.orbit b{min-width:1.4rem}}
    .name,.load{position:absolute;transform:translate(-50%,-100%);background:#08222ced;border-radius:.24rem;
      padding:.15rem .35rem;color:#fff;font-size:clamp(.68rem,1vw,.85rem);pointer-events:none;white-space:nowrap}
    .load{top:48%;left:50%}.name[data-kind=Dusk]{background:#43295c}.name[data-kind=Sunbird]{background:#623b13}
    .name[data-kind=Luma],.name[data-kind=Vale]{background:#064a48}
    :host(.map-only){aspect-ratio:auto;display:block}
    .fallback{padding:1rem}button{min-height:42px;margin:.6rem 0}
  `
})
export class StoryStage {
  readonly frame=input.required<Frame>();
  readonly playing=input(false);
  readonly lost=output<void>();
  readonly failed=signal(false);
  readonly ready=signal(false);
  readonly names=signal<ScreenName[]>([]);
  readonly showNames=signal(true);
  readonly zoom=signal(1);
  private readonly camera=new CameraGesture();
  private readonly view:BasinView={angle:-.28,pitch:.56,zoom:1};
  toggleNames(){this.showNames.update(value=>!value);}
  resetView(){
    this.zoom.set(1);
    Object.assign(this.view,{angle:-.28,pitch:.56,zoom:1,focus:undefined});
    this.draw();
  }
  turn(angle:number,tilt:number){
    this.view.angle+=angle;
    this.view.pitch=Math.max(.26,Math.min(1.49,this.view.pitch+tilt));
    this.draw();
  }
  step(change:number){
    const z=Math.max(1,Math.min(4,this.zoom()+change*.5));
    this.zoom.set(z);this.view.zoom=z;
    if(z===1)this.view.focus=undefined;
    this.draw();
  }
  start(e:PointerEvent){
    if(!this.camera.begin(e))return;
    const canvas=e.currentTarget as HTMLCanvasElement;
    canvas.focus({preventScroll:true});canvas.setPointerCapture(e.pointerId);
  }
  move(e:PointerEvent){
    const motion=this.camera.move(e);
    if(motion)this.turn(-motion.dx*.008,motion.dy*.006);
  }
  cancel(e:PointerEvent){this.camera.cancel(e.pointerId);}
  end(e:PointerEvent){
    if(!this.camera.end(e))return;
    const focus=this.renderer?.point(e.clientX,e.clientY);
    if(focus){this.view.focus=focus;this.step(this.zoom()<2?2:0);}
  }
  wheel(e:WheelEvent){
    if(document.activeElement!==e.target||!e.deltaY||e.ctrlKey||e.metaKey||e.altKey)return;
    e.preventDefault();this.step(-Math.sign(e.deltaY));
  }
  keys(e:KeyboardEvent){
    switch(cameraShortcut(e)){
      case 'left':this.turn(-.25,0);break;
      case 'right':this.turn(.25,0);break;
      case 'north':this.turn(0,.12);break;
      case 'south':this.turn(0,-.12);break;
      case 'closer':this.step(1);break;
      case 'farther':this.step(-1);break;
      case 'fit':this.resetView();break;
      default:return;
    }
    e.preventDefault();
  }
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
    effect(()=>{
      const frame=this.frame(),playing=this.playing();
      untracked(()=>this.draw(frame,playing));
    });
  }
  private draw(frame=this.frame(),playing=this.playing()){
    if(!this.renderer||this.destroy.destroyed||this.failed())return;
    try{this.names.set(this.renderer.render(frame,this.view,playing));this.ready.set(true);}
    catch{this.failure();}
  }
  private failure(){
    if(this.destroy.destroyed||this.failed())return;
    this.failed.set(true);this.ready.set(false);this.names.set([]);this.lost.emit();
  }
  retry(){this.failed.set(false);}
}
