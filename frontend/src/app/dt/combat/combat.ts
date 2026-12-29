import { Component, computed, DestroyRef, ElementRef, inject, signal, viewChild, afterNextRender } from '@angular/core';
import { IconComponent } from '../../shared/icon';
import { actions, cues, duration, exchange, heightField, moves, opening, position, rounds, scoreLabel, suggestions, turnSummary, units, type Exchange, type Move } from './scenario';
import { AreaReliefComponent, type PlacedObject } from '../geography/relief';
import type { CombatScene, Viewpoint } from './scene';
import { BattleSoundComponent } from '../combat-audio/battle-sound';

@Component({
  selector:'app-combat', imports:[IconComponent,AreaReliefComponent,BattleSoundComponent], templateUrl:'./combat.html',
  styleUrls:['./combat.css','./valley.css'],
})
export class CombatComponent {
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('battle');
  private readonly viewport = viewChild.required<ElementRef<HTMLElement>>('theatre');
  private readonly command = viewChild.required<ElementRef<HTMLElement>>('command');
  private readonly destroy = inject(DestroyRef);
  private scene?: CombatScene;
  private loading?: AbortController;
  private request = 0;
  private previous = 0;
  private ambient = 0;
  private onScreen = false;
  private dirty = true;
  private readonly reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  readonly ready = signal(false);
  readonly rate=signal(1);
  readonly fullscreen=signal(false);
  readonly fullscreenAvailable=!!document.fullscreenEnabled;
  readonly screenProblem=signal('');
  readonly scoreLabel=scoreLabel;
  readonly turnSummary=turnSummary;
  readonly activeTurn=computed(()=>this.earlier()||!this.settled()||this.finished()
    ?this.selected()+1:this.history().length+1);
  readonly simplified = signal(false);
  readonly bounds=[[-48,-34],[48,-34],[48,34],[-48,34]];
  readonly focus=signal<string|null>(null);
  photo?:HTMLImageElement;
  private elevation?:ReturnType<typeof heightField>;
  readonly models=computed(()=>{
    const turn=this.turn(), time=this.time();
    const placed:PlacedObject[]=units.map((unit,i)=>{
      const {x,z}=position(i,time,turn);
      return {key:unit.name,label:unit.name,x,y:-z,kind:'armour',visual:null,elevation:this.elevation?.(x,z)};
    });
    if(!this.reduced)for(const {red,phase,from,to} of cues(turn,time)) {
      const p=Math.min(1,phase/.55);
      const x=from.x*(1-p)+to.x*p,z=from.z*(1-p)+to.z*p;
      placed.push({key:red?'red-effect':'blue-effect',label:'Simulated exchange',kind:'flare',visual:null,
        x,y:-z,elevation:this.elevation?.(x,z)});
    }
    return placed;
  });
  readonly error = signal('');
  readonly markers = signal<ReturnType<CombatScene['render']>>([]);
  readonly views: Viewpoint[] = ['Valley','Overhead','Blue','Red'];
  readonly camera = signal<Viewpoint>('Valley');
  readonly playing = signal(false);
  readonly time = signal(duration);
  readonly history = signal<Exchange[]>([]);
  readonly selected = signal(0);
  readonly turn = computed(()=>this.history()[this.selected()]);
  readonly earlier = computed(()=>this.selected()<this.history().length-1);
  readonly settled = computed(()=>this.time()>=duration);
  readonly state = computed(()=>this.settled()?this.turn()?.after??opening:this.turn()?.before??opening);
  readonly advice = computed(()=>suggestions(this.state())[0]);
  readonly finished = computed(()=>this.state().turn>=rounds);
  readonly outcome = computed(()=>this.state().score===0?'Draw':this.state().score>0?'Blue wins':'Red wins');
  readonly actions = actions;
  readonly moves = moves;
  readonly rounds = rounds;
  readonly duration = duration;
  readonly Math = Math;

  constructor(){
    afterNextRender(()=>{
      const visibility=new IntersectionObserver(([entry])=>{
        this.onScreen=!!entry?.isIntersecting;
        if(this.onScreen)this.dirty=true;
      });
      visibility.observe(this.viewport().nativeElement);
      this.destroy.onDestroy(()=>visibility.disconnect());
      void this.open();
    });
    const switched=()=>{ if(document.hidden)this.playing.set(false); this.previous=0; };
    const syncScreen=()=>this.fullscreen.set(!!document.fullscreenElement && document.fullscreenElement===this.viewport().nativeElement);
    document.addEventListener('fullscreenchange',syncScreen);
    document.addEventListener('visibilitychange',switched);
    this.destroy.onDestroy(()=>{
      document.removeEventListener('fullscreenchange',syncScreen);
      document.removeEventListener('visibilitychange',switched);
      this.loading?.abort();
      cancelAnimationFrame(this.request);
      this.scene?.dispose();
    });
  }

  async open() {
    cancelAnimationFrame(this.request);
    this.simplified.set(false);
    this.playing.set(false);
    this.previous=0;
    this.dirty=true;
    this.error.set('');
    this.ready.set(false);
    this.loading?.abort();
    const controller=this.loading=new AbortController();
    const photo=new Image();
    photo.src='/combat-aerial.jpg';
    try {
      const [{CombatScene},data]=await Promise.all([
        import('./scene'),
        fetch('/combat-elevation.bin',{signal:controller.signal}).then(response=>{
          if(!response.ok) throw new Error('Terrain unavailable');
          return response.arrayBuffer();
        }),photo.decode()
      ]);
      if(this.destroy.destroyed || controller.signal.aborted)return;
      this.photo=photo;
      this.elevation=heightField(new Uint8Array(data));
      this.scene=new CombatScene(this.canvas().nativeElement,()=>this.fail(),new Uint8Array(data),photo);
      this.view(this.camera());
      this.ready.set(true);
      this.request=requestAnimationFrame(this.frame);
    } catch {
      if(!controller.signal.aborted)this.fail();
    }
  }

  private fail() {
    cancelAnimationFrame(this.request);
    this.scene?.dispose();
    this.scene=undefined;
    this.previous=0;
    this.markers.set([]);
    this.playing.set(false);
    if(this.elevation && this.photo) {
      this.simplified.set(true);
      this.ready.set(true);
      this.request=requestAnimationFrame(this.frame);
    } else {
      this.ready.set(false);
      this.error.set('The local 3D map could not load. Check the installed terrain and aerial files.');
    }
  }
  private readonly frame=(now:number)=>{
    if((!this.scene && !this.simplified())||this.destroy.destroyed)return;
    const elapsed=this.previous ? (now-this.previous)/1000 : 0;
    if(!this.previous || elapsed>=1/30 || this.dirty || this.scene?.needsDraw) {
      this.previous=now;
      if(this.playing()) {
        this.time.update(t=>Math.min(duration,t+elapsed*this.rate()));
        if(this.settled()){this.playing.set(false);this.dirty=true;}
      }
      // The practice area is below the library. Never animate ambient smoke
      // behind its modal or spend software rendering time on an idle frame.
      const drifting=!this.reduced && (this.playing() ||
        (!this.turn() && this.onScreen && !this.scene?.light && !this.viewport().nativeElement.closest('[inert]')));
      if(drifting)this.ambient+=elapsed;
      if(this.scene && (drifting || this.dirty || this.scene.needsDraw || this.playing())) {
        try {this.markers.set(this.scene.render(this.turn(),this.time(),this.reduced,this.turn()?this.time():this.ambient));}
        catch {this.fail();return;}
      }
      this.dirty=false;
    }
    this.request=requestAnimationFrame(this.frame);
  };
  view(name:Viewpoint) {this.focus.set(null);this.camera.set(name);this.scene?.view(name);}
  inspect(name:string) { this.focus.set(name);this.scene?.centre(name); }
  aim(event:KeyboardEvent) {
    switch (event.key) {
      case 'ArrowLeft':this.scene?.adjust(-Math.PI/12,1);break;
      case 'ArrowRight':this.scene?.adjust(Math.PI/12,1);break;
      case '+': case '=':this.scene?.adjust(0,.8);break;
      case '-':this.scene?.adjust(0,1.25);break;
      case 'Home':this.view('Valley');break;
      default:return;
    }
    event.preventDefault();
  }
  async expand(){
    this.screenProblem.set('');
    try {
      if(this.fullscreen())await document.exitFullscreen();
      else await this.viewport().nativeElement.requestFullscreen();
    } catch {this.screenProblem.set('Full screen is unavailable. You can still use the scene here.');}
  }
  async choose() {
    if(this.fullscreen())await this.expand();
    if(this.destroy.destroyed || document.fullscreenElement)return;
    this.command().nativeElement.focus({preventScroll:true});
    this.command().nativeElement.scrollIntoView({block:'nearest'});
  }
  showTurn() {
    if(this.fullscreen())return;
    const pane=this.viewport().nativeElement;
    if(pane.getBoundingClientRect().bottom<innerHeight*.45 || pane.getBoundingClientRect().top<0) {
      pane.scrollIntoView({block:'start'});
    }
  }
  act(move:Move) {
    if(!this.ready() || this.earlier() || !this.settled() || this.finished() || moves[move].cost>this.state().blue)return;
    const result=exchange(this.state(),move);
    this.history.update(history=>[...history,result]);
    this.replay(this.history().length-1);
  }
  replay(index:number) {
    if(!this.history()[index])return;
    this.selected.set(index);
    this.showTurn();
    this.seek(this.reduced?duration:0);
    this.playing.set(!this.reduced);
  }
  seek(value:number) {
    if(!Number.isFinite(value))return;
    this.playing.set(false);
    this.time.set(Math.min(duration,Math.max(0,value)));
    this.dirty=true;
    this.previous=0;
  }
  toggle() {
    if(this.settled())this.seek(0);
    this.previous=0;
    this.playing.update(value=>!value);
  }
  latest() { this.selected.set(this.history().length-1);this.seek(duration); }
  restart() {
    this.rate.set(1);
    this.ambient=0;
    this.focus.set(null);
    this.history.set([]);
    this.selected.set(0);
    this.seek(duration);
    this.view('Valley');
  }
}
