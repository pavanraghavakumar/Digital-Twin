import { afterNextRender, ChangeDetectorRef, Component, computed, DestroyRef, ElementRef, inject, input, output, signal, viewChild } from '@angular/core';
import { names, phaseAt, plans, simulate, snapshot, type Battle } from './battles';
import { comparePlans, picture, relief } from './picture';
import type { Camera, Tag, Viewer } from './viewer';

@Component({
  selector:'app-battle-player',templateUrl:'./player.html',styleUrl:'./player.css',
  host:{'(document:visibilitychange)':'visibility()','(document:keydown.escape)':'escape($event)'},
})
export class BattlePlayerComponent {
  readonly battle=input.required<Battle>();
  readonly run=input.required<number>();
  readonly leave=output<void>();
  readonly variation=output<void>();
  readonly next=output<void>();
  readonly names=names;
  readonly plans=plans;
  readonly views:Camera[]=['Director','Overview','Follow','Overhead'];
  readonly reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
  readonly time=signal(0);
  readonly playing=signal(!this.reduced);
  readonly rate=signal(1);
  readonly camera=signal<Camera>(this.reduced?'Follow':'Director');
  readonly follow=signal(0);
  readonly orders=signal([0,0,0,0]);
  readonly ready=signal(false);
  readonly error=signal(false);
  readonly software=signal(false);
  readonly recovering=signal(false);
  readonly labels=signal(false);
  readonly tags=signal<Tag[]>([]);
  readonly expanded=signal(false);
  readonly surface=signal(0);
  readonly sim=computed(()=>simulate(this.battle(),this.run(),this.orders()));
  readonly state=computed(()=>snapshot(this.sim(),this.time()));
  readonly chart=computed(()=>picture(this.sim(),this.time(),this.state().hp));
  readonly mesh=computed(()=>relief(this.battle()));
  readonly index=computed(()=>phaseAt(this.battle(),this.time()));
  readonly alternatives=computed(()=>comparePlans(this.sim(),this.index()+1));
  readonly end=computed(()=>this.time()>=this.battle().seconds);
  readonly last=computed(()=>this.state().impacts.at(-1));
  readonly current=computed(()=>this.chart().units[this.follow()]!);
  readonly winner=computed(()=>this.state().blue===this.state().red?'Draw':this.state().blue>this.state().red?'Blue wins':'Red wins');
  private readonly canvas=viewChild.required<ElementRef<HTMLCanvasElement>>('surface3d');
  private readonly ref=inject(ChangeDetectorRef);
  private readonly destroy=inject(DestroyRef);
  private viewer?:Viewer;
  private frame=0;
  private previous=0;
  private epoch=0;

  constructor(){
    afterNextRender(()=>{
      this.canvas().nativeElement.focus({preventScroll:true});
      void this.create();
    });
    this.destroy.onDestroy(()=>{this.epoch++;cancelAnimationFrame(this.frame);this.viewer?.dispose();});
  }
  retry(){
    this.playing.set(false);
    this.recovering.set(false);
    void this.create(false,true);
  }
  private async create(cpu=false,replace=false){
    const epoch=++this.epoch;
    cancelAnimationFrame(this.frame);this.viewer?.dispose();this.viewer=undefined;
    this.ready.set(false);this.error.set(false);
    if(cpu || replace){
      this.tags.set([]);
      this.surface.update(n=>n+1);
      this.ref.detectChanges();
      this.canvas().nativeElement.focus({preventScroll:true});
    }
    try {
      const {Viewer}=await import('./viewer');
      if(epoch!==this.epoch)return;
      const viewer=new Viewer(this.canvas().nativeElement,this.sim(),()=>{
        if(epoch===this.epoch)this.recover();
      },cpu);
      this.viewer=viewer;
      this.software.set(viewer.software);
      viewer.camera(this.camera(),this.follow());
      this.tags.set(viewer.render(this.sim(),this.time(),this.reduced));
      this.ready.set(true);this.previous=0;
      this.frame=requestAnimationFrame(this.tick);
    }catch{
      if(epoch!==this.epoch)return;
      if(!cpu)this.recover();
      else {this.error.set(true);this.playing.set(false);}
    }
  }
  private recover(){
    this.playing.set(false);
    this.recovering.set(true);
    void this.create(true);
  }
  private tick=(now:number)=>{
    const viewer=this.viewer;
    if(!viewer)return;
    const dt=this.previous?now-this.previous:0;
    if(!this.previous||dt>=(viewer.software?83:33)){
      this.previous=now;
      const moving=this.playing()&&!document.hidden;
      if(moving){
        this.time.update(t=>Math.min(this.battle().seconds,t+Math.min(.33,dt*.001)*this.rate()));
        if(this.end())this.playing.set(false);
      }
      if(moving||viewer.dirty){
        try {this.tags.set(viewer.render(this.sim(),this.time(),this.reduced));}
        catch {
          if(!viewer.software)this.recover();
          else{this.error.set(true);this.playing.set(false);this.ready.set(false);}
          return;
        }
      }
    }
    this.frame=requestAnimationFrame(this.tick);
  };
  visibility(){if(document.hidden)this.playing.set(false);this.previous=0;}
  escape(e:Event){
    if(e.defaultPrevented)return;
    e.preventDefault();
    if(this.expanded())this.expanded.set(false);
    else this.leave.emit();
  }
  toggle(){
    if(!this.ready())return;
    this.recovering.set(false);
    if(this.end()){this.seek(0);this.playing.set(true);}
    else this.playing.update(on=>!on);
    this.previous=0;
  }
  seek(value:number){
    if(!Number.isFinite(value))return;
    this.playing.set(false);
    this.time.set(Math.max(0,Math.min(this.battle().seconds,value)));
    if(this.viewer)this.viewer.dirty=true;
  }
  choose(index:number){
    const chapter=this.index()+1;
    if(chapter>=4)return;
    this.orders.update(orders=>orders.map((v,i)=>i===chapter?index:v));
    if(this.viewer)this.viewer.dirty=true;
  }
  setCamera(mode:Camera,id=this.follow()){
    this.camera.set(mode);this.follow.set(id);this.viewer?.camera(mode,id);
  }
  keys(e:KeyboardEvent){
    if(!this.ready())return;
    if(e.key===' '){e.preventDefault();this.toggle();return;}
    const action:Record<string,[number,number]>={ArrowLeft:[-.12,1],ArrowRight:[.12,1],'+':[0,.87],'-':[0,1.15]};
    const args=action[e.key];
    if(args){e.preventDefault();this.viewer?.adjust(...args);}
  }
  clock(value:number){
    return Math.floor(value/60).toString().padStart(2,'0')+':'+Math.floor(value%60).toString().padStart(2,'0');
  }
}
