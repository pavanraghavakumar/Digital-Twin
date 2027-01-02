import { LiveTime } from '../../shared/live-time';
import { afterNextRender, ChangeDetectorRef, Component, computed, DestroyRef, effect, ElementRef, inject, input, linkedSignal, output, signal, viewChild } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { airImpact, airborne, chapterMoves, names, phaseAt, plans, shipCue, simulate, snapshot, validOrder, type Battle, type Simulation } from './battles';
import { BattleSoundComponent } from '../combat-audio/battle-sound';
import { scenario } from './custom';
import { patrolStep } from './patrol-rig';
import { comparePlans, exchangeAt, exchangeStop, nextExchange, picture, practiceDebrief, practiceReview, previousExchange, relief, type BlueprintView } from './picture';
import { forecastGame, type CoachState } from './practice-coach';
import { sampleScene, selectTrial, type SampleEngine } from './sampling-job';
import type { SampleRequest, SampleResult } from './sampling';
import type { Camera, Viewer } from './viewer';

@Component({
  selector:'app-battle-player',imports:[LiveTime, BattleSoundComponent, NgTemplateOutlet],templateUrl:'./player.html',styleUrls:['./player.css','./sampling.css','./cinema.css','./blueprint.css','./guided.css','./practice-coach.css'],
  host:{'(document:visibilitychange)':'visibility()','(document:keydown.escape)':'escape($event)',
    '(document:fullscreenchange)':'syncScreen()'},
})
export class BattlePlayerComponent {
  readonly battle=input.required<Battle,Battle>({transform:(value:Battle)=>({...value,elimination:true})});
  readonly context=input('');
  readonly hasTimeline=input(true);
  readonly timeline=output<void>();
  readonly guided=computed(()=>!!this.context());
  readonly turn=signal<number|null>(null);
  readonly confirmedPhases=signal<number[]>([]);
  private resumePhase:number|null=null;
  private choicePanel=viewChild<ElementRef<HTMLElement>>('choicePanel');
  readonly authored=computed(()=>this.battle().practiceSeed!==undefined);
  // A four-phase, odd-second game can start a phase on a quarter second.
  readonly step=computed(()=>this.battle().seconds%2===0?.1:.05);
  readonly run=input.required<number>();
  readonly soundSession=input.required<{enabled:boolean;volume:number}>();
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
  readonly adjusted=signal(false);
  readonly manualView=signal(false);
  readonly directorHeld=computed(()=>this.camera()==='Director'&&this.manualView());
  readonly cinema=linkedSignal(()=>this.guided());
  readonly inFrame=signal<ReturnType<Viewer['activeInFrame']>|null>(null,{
    equal:(a,b)=>a?.Blue===b?.Blue&&a?.Red===b?.Red,
  });
  readonly follow=signal(0);
  readonly orders=signal([0,0,0,0]);
  readonly ready=signal(false);
  readonly error=signal(false);
  readonly software=signal(false);
  readonly recovering=signal(false);
  readonly expanded=signal(false);
  private readonly host=inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly mapButton=viewChild.required<ElementRef<HTMLButtonElement>>('mapButton');
  private mapOrigin?:HTMLElement;
  readonly canExpandScreen=!!document.fullscreenEnabled;
  readonly fullscreen=signal(false);
  readonly screenError=signal(false);
  readonly surface=signal(0);
  readonly scene=signal<Simulation|null>(null);
  readonly sim=computed(()=>this.scene()!);
  readonly status=signal<'running'|'ready'|'error'|'classic'>('running');
  readonly sample=signal<SampleResult|null>(null);
  readonly trial=signal(1);
  readonly validTrial=computed(()=>Number.isInteger(this.trial())&&this.trial()>=1&&this.trial()<=this.trials());
  readonly manual=signal(false);
  readonly engine=signal<SampleEngine>('worker');
  readonly completed=signal(0);
  readonly trials=signal(1000);
  readonly locked=signal(0);
  readonly calculating=computed(()=>this.status()==='running');
  readonly blocked=computed(()=>this.calculating()||this.status()==='error');
  private request?:SampleRequest;
  private cancelJob?:()=>void;
  readonly state=computed(()=>snapshot(this.sim(),this.time()));
  readonly blueprint=signal<BlueprintView>('angled');
  readonly tracks=signal(true);
  readonly chart=computed(()=>picture(this.sim(),this.time(),this.state().hp,this.blueprint()));
  readonly mesh=computed(()=>relief(this.battle(),this.blueprint()));
  readonly index=computed(()=>phaseAt(this.battle(),this.time()));
  readonly alternatives=computed(()=>{
    const options=comparePlans(this.sim(),this.index()+1);
    return options.some(row=>!row.plan.disabled)?options:[];
  });
  readonly moves=computed(()=>chapterMoves(this.sim(),this.turn()??0));
  readonly debrief=computed(()=>practiceDebrief(this.sim()));
  readonly coachRetry=signal(0);
  private readonly coachInput=computed(()=>{
    const sample=this.sample();
    if(!sample||!this.ready()||this.error()||this.blocked())return null;
    const phase=this.guided()?this.turn():this.cinema()?null:this.index()+1;
    if(!phase||phase>3||(!this.guided()&&!this.alternatives().length))return null;
    return {sim:this.sim(),phase,sample,locked:this.locked(),retry:this.coachRetry()};
  });
  readonly coach=linkedSignal<CoachState|null>(()=>this.coachInput()?{status:'working',completed:0,total:0}:null);
  readonly forecast=computed(()=>{
    const state=this.coach();
    return state?.status==='ready'?state.forecast:null;
  });
  readonly review=computed(()=>{
    const phase=this.turn();
    return phase===null?null:practiceReview(this.sim(),phase,this.step(),this.state());
  });
  readonly phaseReport=computed(()=>{
    const sim=this.sim(),phase=this.turn();
    if(phase===null)return '';
    const {hp}=this.state();
    const key=sim.units.filter(u=>u.side==='Blue'&&u.kind===sim.battle.key);
    const alive=key.filter(u=>hp[u.id]!>0);
    const strength=alive.length?Math.round(100*Math.min(...alive.map(u=>hp[u.id]!/u.hull))):0;
    return names[sim.battle.key]+' · '+(alive.length?
      (key.length>1?alive.length+'/'+key.length+' active · ':'')+(alive.length>1?'lowest ':'')+strength+'% strength':'out of play');
  });
  readonly duration=computed(()=>this.scene()?.finish?.at??this.battle().seconds);
  readonly overtime=computed(()=>this.time()>=this.battle().seconds&&
    (this.sim().events.at(-1)?.at??0)>=this.battle().seconds);
  readonly end=computed(()=>this.time()>=this.duration());
  readonly last=computed(()=>this.state().impacts.at(-1));
  readonly upcoming=computed(()=>nextExchange(this.sim(),this.time()));
  readonly preceding=computed(()=>previousExchange(this.sim(),this.time()));
  readonly patrolShots=computed(()=>{
    const sim=this.sim();
    const shots=sim.events.filter(event=>sim.units[event.source]?.kind==='patrol');
    if(this.camera()!=='Follow')return shots;
    const selected=shots.filter(event=>event.source===this.follow());
    return selected.length?selected:shots;
  });
  readonly patrolCue=computed(()=>{
    const shots=this.patrolShots(),time=this.time();
    return shots.find(e=>e.at>time)??shots[0];
  });
  readonly crewCue=computed(()=>{
    const sim=this.sim();
    if(sim.battle.domain!=='Sea')return;
    return shipCue(sim,this.time(),this.camera()==='Follow'?this.follow():undefined);
  });
  watchCrew(){
    const cue=this.crewCue();
    if(!cue||!this.ready()||this.blocked())return;
    this.setCamera('Deck',cue.source);
    const start=this.guided()?this.sim().phases[phaseAt(this.battle(),cue.at)]!.at:0;
    this.seek(this.reduced?exchangeStop(cue):Math.max(start,Math.floor((cue.at-.98)*10)/10));
    if(!this.reduced)this.toggle();
  }
  readonly falls=computed(()=>{
    const sim=this.sim();
    return sim.units.filter(u=>airborne(u.kind)&&Number.isFinite(u.lost)).sort((a,b)=>a.lost-b.lost);
  });
  readonly descentCue=computed(()=>{
    const falls=this.falls();
    return falls.find(u=>u.lost>this.time()+.05)??falls[0];
  });
  watchDescent(){
    if(!this.ready()||this.blocked()||!this.scene())return;
    const u=this.descentCue();
    if(!u)return;
    const sim=this.sim(),landing=airImpact(sim,u);
    if(!landing)return;
    const start=this.guided()?sim.phases[phaseAt(this.battle(),u.lost)]!.at:0;
    this.setCamera('Follow',u.id);
    this.seek(this.reduced?landing.at:Math.max(start,u.lost-.94));
    if(!this.reduced)this.toggle();
  }
  readonly descentCaption=computed(()=>{
    if(this.camera()!=='Follow')return;
    const u=this.current().unit;
    if(this.time()<u.lost)return;
    const landing=airImpact(this.sim(),u);
    if(!landing)return;
    return this.time()<landing.at?'Descending':landing.water?'Water impact':'Ground impact';
  });
  watchPatrol(){
    if(!this.ready()||this.blocked()||!this.scene())return;
    const cue=this.patrolCue();
    if(!cue)return;
    this.setCamera('Follow',cue.source);
    // Use the sampled exchange on the shared clock, including the approach
    // to the standing pose. Reduced motion lands on the paused exchange.
    // A lead-in across a guided phase boundary would pause for orders
    // before reaching the exchange the user asked to watch.
    const start=this.guided()?this.sim().phases[phaseAt(this.battle(),cue.at)]!.at:0;
    this.seek(this.reduced?exchangeStop(cue):Math.max(start,Math.floor((cue.at-1.35)*10)/10));
    if(!this.reduced)this.toggle();
  }
  readonly exchange=computed(()=>{
    const t=this.time(),sim=this.sim();
    const event=exchangeAt(sim,t);
    if(!event)return null;
    const source=sim.units[event.source]!,target=sim.units[event.target]!;
    const status=t<event.end?'In flight':event.lost?'Disabled':event.hit?'Hit':'Miss';
    return {source,target,status};
  });
  readonly current=computed(()=>this.chart().units[this.follow()]!);
  readonly winner=computed(()=>this.sim().finish!.winner);
  private readonly canvas=viewChild.required<ElementRef<HTMLCanvasElement>>('surface3d');
  private readonly playhead=viewChild<ElementRef<HTMLInputElement>>('playhead');
  private readonly mapPlayhead=viewChild<ElementRef<HTMLInputElement>>('mapPlayhead');
  private readonly samplePanel=viewChild.required<ElementRef<HTMLDetailsElement>>('samplePanel');
  private readonly ref=inject(ChangeDetectorRef);
  private readonly destroy=inject(DestroyRef);
  private viewer?:Viewer;
  private frame=0;
  private previous=0;
  private frameRemainder=0;
  private epoch=0;

  constructor(){
    effect(cleanup=>{
      const input=this.coachInput();
      if(!input)return;
      cleanup(forecastGame(input.sim,input.phase,input.sample,input.locked,state=>{
        if(!this.destroy.destroyed&&input===this.coachInput())this.coach.set(state);
      }));
    });
    afterNextRender(()=>{this.syncScreen();this.calculate(this.orders(),[]);});
    this.destroy.onDestroy(()=>{
      this.cancelJob?.();
      this.epoch++;cancelAnimationFrame(this.frame);
      // Stop input and drawing now. Let the replacement render its new run
      // before releasing the retired canvas's queued WebGL work.
      this.viewer?.dispose(true);
    });
  }
  percent(value:number){return (value*100).toFixed(1)+'%';}
  syncScreen(){
    this.fullscreen.set(!!document.fullscreenElement&&document.fullscreenElement===this.host.nativeElement.parentElement);
  }
  async toggleScreen(){
    this.screenError.set(false);
    try{
      // The stage survives changing battles. The native modal itself cannot
      // request fullscreen. Only enter on a deliberate user action.
      if(this.fullscreen())await document.exitFullscreen();
      else await this.host.nativeElement.parentElement!.requestFullscreen();
    }catch{this.screenError.set(true);}
    this.syncScreen();
  }
  toggleMap(origin?:HTMLElement){
    if(!this.expanded())this.mapOrigin=origin??this.mapButton().nativeElement;
    this.expanded.update(v=>!v);
    this.ref.detectChanges();
    const focus=this.expanded()?this.mapButton().nativeElement:this.mapOrigin;
    focus?.focus({preventScroll:true});
  }
  followFromMap(id:number){
    if(this.expanded())this.toggleMap();
    this.setCamera('Follow',id);
  }
  showExchange(back=false){
    const at=back?this.preceding():this.upcoming();
    if(at===null||this.blocked()||!this.ready())return;
    if(!this.directorHeld())this.setCamera('Director');
    this.seek(at);
  }
  toggleCinema(){
    this.inFrame.set(null);
    this.cinema.update(on=>!on);
    this.viewer?.invalidate();
    this.expanded.set(false);
    this.ref.detectChanges();
    this.canvas().nativeElement.focus({preventScroll:true});
    this.canvas().nativeElement.closest('.playback')?.scrollTo(0,0);
  }
  inspectSample(){
    if(this.cinema())this.toggleCinema();
    this.playing.set(false);
    const panel=this.samplePanel().nativeElement;
    panel.open=true;
    panel.querySelector('summary')?.focus({preventScroll:true});
    panel.scrollIntoView({block:'start',behavior:'instant'});
  }
  private show(scene:Simulation,orders:number[]){
    const first=!this.scene();
    this.inFrame.set(null);
    this.orders.set(orders);
    this.scene.set(scene);
    if(first){
      this.ref.detectChanges();
      this.canvas().nativeElement.focus({preventScroll:true});
      void this.create();
    }else this.viewer?.invalidate();
    if(this.resumePhase!==null)this.continuePhase(this.resumePhase);
    this.previous=0;
  }
  private calculate(orders:number[],locked:number[]){
    this.cancelJob?.();
    if(this.scene())this.playing.set(false);
    const practice=scenario(this.battle());
    const request:SampleRequest={battleId:this.battle().id,elimination:true,run:this.run(),orders:[...orders],locked:[...locked],trials:this.trials(),
      ...(this.battle().extended?{extended:true}:{}),
      ...(practice?{practice}:{})};
    this.request=request;
    this.locked.set(locked.length);
    this.sample.set(null);
    this.status.set('running');
    this.cancelJob=sampleScene(this.battle(),request,{
      progress:(n,engine)=>{this.completed.set(n);this.engine.set(engine);},
      done:(result,scene)=>{
        if(this.destroy.destroyed || this.request!==request)return;
        this.completed.set(result.trials);
        this.sample.set(result);
        this.trial.set(result.chosen);
        this.manual.set(false);
        this.status.set('ready');
        this.show(scene,request.orders);
      },
      failed:()=>{this.playing.set(false);this.status.set('error');},
    });
  }
  retrySample(){
    if(this.request)this.calculate(this.request.orders,this.request.locked);
  }
  replayTrial(){
    const current=this.sample(),request=this.request;
    if(!current||!request||this.blocked()||!this.validTrial())return;
    try{
      const {sample,scene}=selectTrial(this.battle(),request,current,this.trial());
      this.pauseAt(0);
      this.sample.set(sample);
      this.manual.set(true);
      this.show(scene,request.orders);
      this.replay();
    }catch{
      this.playing.set(false);
      this.sample.set(null);
      this.status.set('error');
    }
  }
  replay(){
    if(this.blocked())return;
    this.seek(0);
    const canvas=this.canvas().nativeElement;
    canvas.focus({preventScroll:true});
    canvas.scrollIntoView({block:'nearest',behavior:'instant'});
    if(!this.reduced&&this.ready())this.toggle();
  }
  single(){
    this.cancelJob?.();
    this.request=undefined;
    this.pauseAt(0);
    this.locked.set(0);this.sample.set(null);this.status.set('classic');
    this.show(simulate(this.battle(),this.run(),this.orders()),this.orders());
  }
  resample(trials=this.trials()){
    if(![1000,5000,10000].includes(trials))return;
    this.pauseAt(0);
    this.viewer?.invalidate();
    this.trials.set(trials);
    this.calculate(this.orders(),[]);
  }
  retry(){
    this.playing.set(false);
    this.recovering.set(false);
    void this.create(false,true);
  }
  private async create(cpu=false,replace=false){
    const epoch=++this.epoch;
    cancelAnimationFrame(this.frame);this.frame=0;this.viewer?.dispose();this.viewer=undefined;
    this.ready.set(false);this.error.set(false);
    if(cpu || replace){
      this.surface.update(n=>n+1);
      this.ref.detectChanges();
      this.canvas().nativeElement.focus({preventScroll:true});
    }
    try {
      const {Viewer}=await import('./viewer');
      if(epoch!==this.epoch)return;
      const viewer=new Viewer(this.canvas().nativeElement,this.sim(),()=>{
        if(epoch===this.epoch)this.recover();
      },cpu,this.queueFrame);
      this.viewer=viewer;
      this.software.set(viewer.software);
      // Start the clock with the first textured frame, including paused replays.
      await viewer.loaded;
      if(epoch!==this.epoch)return;
      viewer.camera(this.camera(),this.follow());
      this.paint(viewer);
      this.ready.set(true);this.previous=0;
      if(this.playing())this.queueFrame();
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
  private paint(viewer:Viewer){
    viewer.render(this.sim(),this.time(),this.reduced,undefined,false,this.cinema());
    if(this.cinema())this.inFrame.set(viewer.activeInFrame(this.sim(),this.state().hp));
    this.adjusted.set(viewer.adjusted);
    this.manualView.set(viewer.manualView);
  }
  // Paused scenes sleep until a seek, camera move, resize or asset load requests a paint.
  private readonly queueFrame=()=>{
    if(!this.frame && this.ready() && !this.destroy.destroyed && !document.hidden)
      this.frame=requestAnimationFrame(this.tick);
  };
  private tick=(now:number)=>{
    this.frame=0;
    const viewer=this.viewer;
    if(!viewer || document.hidden || !this.ready())return;
    const moving=this.playing()&&!this.blocked();
    if(!moving && !viewer.dirty)return;
    const dt=this.previous?now-this.previous:0;
    if(viewer.dirty||!this.previous||dt>=(viewer.software?83:33)){
      if(!this.previous)this.frameRemainder=0;
      this.previous=now;
      if(moving){
        const seconds=Math.min(.33*this.rate(),dt*.001*this.rate()+this.frameRemainder);
        const step=this.reduced?seconds:patrolStep(this.patrolShots(),this.time(),seconds);
        // Keep the unspent time for the next paint, within the normal
        // catch-up limit. Explicit seeks and pauses reset this clock.
        this.frameRemainder=seconds-step;
        this.advance(step);
      }
      try {this.paint(viewer);}
      catch {
        if(!viewer.software)this.recover();
        else{this.error.set(true);this.playing.set(false);this.ready.set(false);}
        return;
      }
    }
    if(this.playing()&&!this.blocked())this.queueFrame();
  };
  // Stop on the last frame of the completed phase, before repairs and orders
  // for the next phase take effect. Seeking remains an explicit inspection.
  advance(seconds:number){
    const next=this.index()+1,now=this.time(),duration=this.duration();
    const stop=this.battle().seconds*next/4-this.step();
    if(this.guided() && next<4 && now<=stop && now+seconds>=stop && chapterMoves(this.sim(),next).some(move=>!move.disabled)){
      this.time.set(stop);
      this.playing.set(false);
      this.turn.set(next);
      if(this.expanded())this.toggleMap();
      this.ref.detectChanges();
      const panel=this.choicePanel()?.nativeElement;
      const button=panel?.querySelector<HTMLButtonElement>('button:enabled');
      button?.focus({preventScroll:true});
      panel?.scrollIntoView({block:'nearest',behavior:'instant'});
      return;
    }
    this.time.set(Math.min(duration,now+seconds));
    // The followed model is gone once its impact fades. Resume the action
    // unless the viewer has taken control of the camera or requested less motion.
    if((this.camera()==='Follow'||this.camera()==='Deck')&&!this.reduced&&!this.adjusted()){
      const actor=this.sim().units[this.follow()];
      if(actor&&this.time()>actor.lost){
        const landing=airImpact(this.sim(),actor);
        const release=landing?landing.at+2.4:actor.lost+1.4;
        if(this.time()>=release)this.setCamera('Director');
      }
    }
    if(this.end())this.playing.set(false);
  }
  commitChoice(index:number){
    const phase=this.turn();
    if(phase===null||this.blocked()||!this.ready()||phase!==this.index()+1 ||
       !this.moves().some(move=>move.index===index && !move.disabled))return;
    if(this.orders()[phase]===index){this.continuePhase(phase);return;}
    this.resumePhase=phase;
    this.choose(index);
  }
  private continuePhase(phase:number){
    this.confirmedPhases.update(previous=>[...previous.filter(index=>index<phase),phase]);
    this.resumePhase=null;
    this.turn.set(null);
    this.time.set(this.battle().seconds*phase/4);
    this.previous=0;
    this.playing.set(this.ready()&&!this.reduced&&!document.hidden);
    this.canvas().nativeElement.focus({preventScroll:true});
    this.viewer?.invalidate();
    if(this.playing())this.queueFrame();
  }
  visibility(){
    if(document.hidden)this.playing.set(false);
    else if(this.viewer?.dirty)this.queueFrame();
    this.previous=0;
  }
  escape(e:Event){
    if(e.defaultPrevented)return;
    e.preventDefault();
    if(this.expanded())this.toggleMap();
    else if(this.cinema()&&!this.guided())this.toggleCinema();
    else if(this.fullscreen())void this.toggleScreen();
    else this.leave.emit();
  }
  toggle(){
    if(!this.ready()||this.blocked()||this.turn()!==null)return;
    this.recovering.set(false);
    if(this.end()){this.seek(0);this.playing.set(true);}
    else this.playing.update(on=>!on);
    this.previous=0;
    if(this.playing())this.queueFrame();
  }
  private pauseAt(seconds:number){
    this.inFrame.set(null);
    this.confirmedPhases.update(previous=>previous.filter(index=>this.battle().seconds*index/4<=seconds));
    this.turn.set(null);
    this.resumePhase=null;
    this.playing.set(false);
    this.time.set(seconds);
    // The browser moves a range thumb before firing input. If seek and
    // reset share a frame, Angular can see zero again and skip the DOM write.
    // Reconcile the native control on explicit seeks, never on each tick.
    for(const slider of [this.playhead()?.nativeElement,this.mapPlayhead()?.nativeElement]){
      if(slider && slider.valueAsNumber!==seconds)slider.valueAsNumber=seconds;
    }
  }
  seek(value:number){
    if(this.blocked()||!Number.isFinite(value))return;
    this.pauseAt(Math.max(0,Math.min(this.duration(),value)));
    this.viewer?.invalidate();
  }
  choose(index:number){
    const chapter=this.index()+1;
    if(this.blocked()||!validOrder(index,chapter)||this.orders()[chapter]===index||
       !chapterMoves(this.sim(),chapter).some(move=>move.index===index&&!move.disabled))return;
    const orders=this.orders().map((v,i)=>i===chapter?index:v);
    this.playing.set(false);
    if(this.status()==='classic')this.show(simulate(this.battle(),this.run(),orders),orders);
    else this.calculate(orders,this.sample()!.streams.slice(0,chapter));
  }
  chooseView(mode:Camera){
    if(mode==='Director'&&this.camera()===mode&&!this.manualView()){
      this.viewer?.holdDirector();
      this.manualView.set(true);
      this.adjusted.set(true);
      return;
    }
    this.setCamera(mode);
  }
  setCamera(mode:Camera,id=this.follow()){
    this.adjusted.set(false);
    this.manualView.set(false);
    this.camera.set(mode);this.follow.set(id);this.viewer?.camera(mode,id);
  }
  zoom(inward:boolean){
    if(this.ready()&&!this.blocked())this.viewer?.adjust(0,inward?.84:1/.84);
  }
  keys(e:KeyboardEvent){
    if(!this.ready())return;
    if(e.key===' '){e.preventDefault();this.toggle();return;}
    if(e.key==='Home'){e.preventDefault();this.setCamera(this.camera());return;}
    if(e.ctrlKey||e.metaKey||e.altKey)return;
    if(['+','=','-','_'].includes(e.key)){
      e.preventDefault();this.zoom(e.key==='+'||e.key==='=');return;
    }
    const action:Record<string,[number,number]>={ArrowLeft:[-.12,1],ArrowRight:[.12,1]};
    const args=action[e.key];
    if(args){e.preventDefault();this.viewer?.adjust(...args);}
  }
  clock(value:number){
    return Math.floor(value/60).toString().padStart(2,'0')+':'+Math.floor(value%60).toString().padStart(2,'0');
  }
}
