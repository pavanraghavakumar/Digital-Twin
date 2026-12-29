import { Component, computed, DestroyRef, effect, inject, input, signal } from '@angular/core';
import type { Exchange } from '../combat/scenario';
import type { Simulation } from '../encounters/battles';
import { battleCues, clips, crossed, turnCues, type Clip } from './cues';

/** Short local effects, mixed in a separate context owned by the open player.
 * No playback permission, network request or audio graph until user opt-in. */
@Component({
  selector:'app-battle-sound',
  template:`
    <button type="button" [attr.aria-label]="message()" [title]="message()" [attr.aria-pressed]="enabled()"
      [disabled]="loading()" (click)="toggle()">
      <svg viewBox="0 0 24 24" width="19" height="19" aria-hidden="true">
        <path d="M3 9h4l5-4v14l-5-4H3Z"/>
        @if(enabled()){<path d="M16 8q4 4 0 8M19 5q7 7 0 14"/>}
        @else{<path d="m16 9 6 6m0-6-6 6"/>}
      </svg>
      @if(!enabled()){<span>{{loading()?'Loading…':failed()?'Retry':'Sound'}}</span>}
    </button>
    @if(enabled()){
      <input type="range" aria-label="Battle volume" min="0" max="100" step="5" [value]="volume()"
        [attr.aria-valuetext]="volume()+'%'" [title]="'Volume '+volume()+'%'" (input)="level(+$any($event.target).value)"/>
    }
    <span class="sr-only" role="status">{{failed()?'Sound unavailable. Retry sound or continue silently.':''}}</span>
  `,
  styles:`
    :host{display:inline-flex;align-items:center;gap:4px;flex:none;color:white;min-height:36px}
    svg{fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round}
    button{display:flex;align-items:center;gap:6px;padding:6px 8px;min-height:36px;background:#102c46;
      border:1px solid #63859d;border-radius:8px;color:#f1faff;font:600 13px/1.2 var(--font);cursor:pointer}
    button[aria-pressed=true],button:enabled:hover{color:#85ecff;background:#164262;border-color:#49cce1}
    button:focus-visible,input:focus-visible{outline:2px solid white;outline-offset:2px}
    input{width:70px;height:32px;min-width:0;padding:0;margin:0;accent-color:#71e7fb;cursor:pointer}
    @media(max-width:1040px){input{width:49px}button span{display:none}}
  `,
})
export class BattleSoundComponent {
  readonly session=input<{enabled:boolean;volume:number}>();
  readonly scene=input<Simulation|null>();
  readonly turn=input<Exchange>();
  readonly playing=input.required<boolean>();
  readonly time=input.required<number>();
  readonly rate=input.required<number>();
  readonly enabled=signal(false);
  readonly failed=signal(false);
  readonly loading=signal(false);
  readonly volume=signal(55);
  readonly message=computed(()=>this.failed()?'Retry battle sound':this.enabled()?'Mute battle sound':'Enable battle sound');
  private readonly destroy=inject(DestroyRef);
  private readonly visible=signal(!document.hidden);
  private readonly cues=computed(()=>{
    const scene=this.scene(),turn=this.turn();
    return scene?battleCues(scene):turn?turnCues(turn):[];
  });
  private readonly buffers=new Map<Clip,AudioBuffer>();
  private readonly active=new Set<AudioBufferSourceNode>();
  private ctx?:AudioContext;
  private master?:GainNode;
  private abort?:AbortController;
  private previous?:number;
  private source?:Simulation|Exchange;

  ngOnInit(){
    const preference=this.session();
    if(preference){
      this.level(preference.volume);
      if(preference.enabled)void this.toggle();
    }
  }
  constructor(){
    const visibility=()=>{
      this.visible.set(!document.hidden);
      if(document.hidden)this.stop();
    };
    document.addEventListener('visibilitychange',visibility);
    this.destroy.onDestroy(()=>{
      document.removeEventListener('visibilitychange',visibility);
      this.release();
    });
    effect(()=>{
      const current=this.scene()??this.turn();
      const time=this.time(),rate=this.rate();
      if(!this.enabled()||!current||!this.playing()||!this.visible()){
        this.stop();
        return;
      }
      if(this.source!==current)this.stop();
      this.source=current;
      const from=this.previous;
      if(from===undefined || from>time || time-from>.36*rate+.02){
        this.stop();
        if(this.scene()?.battle.domain!=='Air')this.play('engine',0,.45,1,true);
      }else{
        for(const cue of crossed(this.cues(),from,time,rate)){
          this.play(cue.clip,cue.pan,cue.level,Math.min(1.35,Math.max(.85,Math.sqrt(rate))));
        }
      }
      this.previous=time;
    });
  }
  private stop(){
    this.previous=undefined;
    for(const voice of this.active)voice.stop();
    this.active.clear();
  }
  private release(){
    this.stop();
    this.abort?.abort();
    this.buffers.clear();
    this.master=undefined;
    if(this.ctx)void this.ctx.close().catch(()=>{});
    this.ctx=undefined;
  }
  async toggle(){
    if(this.loading())return;
    const preference=this.session();
    if(this.enabled()){
      if(preference)preference.enabled=false;
      this.enabled.set(false);
      this.stop();
      return;
    }
    this.loading.set(true);
    this.failed.set(false);
    try{
      const ctx=this.ctx??=new AudioContext();
      await ctx.resume();
      if(this.destroy.destroyed)return;
      if(!this.master){
        const controller=this.abort=new AbortController();
        const results=await Promise.all(clips.map(async clip=>{
          const result=await fetch('/practice-sound/'+clip+'.mp3',{signal:controller.signal});
          if(!result.ok)throw Error('Missing effect');
          return ctx.decodeAudioData(await result.arrayBuffer());
        }));
        if(this.destroy.destroyed)return;
        clips.forEach((clip,i)=>this.buffers.set(clip,results[i]!));
        this.master=ctx.createGain();
        this.master.connect(ctx.createDynamicsCompressor()).connect(ctx.destination);
        this.level(this.volume());
      }
      if(preference)preference.enabled=true;
      this.enabled.set(true);
    }catch{
      if(this.destroy.destroyed)return;
      if(preference)preference.enabled=false;
      this.release();
      this.failed.set(true);
    }finally{this.loading.set(false);}
  }
  level(value:number){
    if(!Number.isFinite(value))return;
    this.volume.set(Math.max(0,Math.min(100,value)));
    const preference=this.session();
    if(preference)preference.volume=this.volume();
    if(this.master&&this.ctx)this.master.gain.setTargetAtTime(this.volume()/100,this.ctx.currentTime,.012);
  }
  private play(clip:Clip,pan:number,level:number,rate:number,loop=false){
    const ctx=this.ctx,buffer=this.buffers.get(clip);
    if(!ctx||!this.master||!buffer||this.active.size>=14)return;
    const voice=ctx.createBufferSource(),gain=ctx.createGain(),stereo=ctx.createStereoPanner();
    voice.buffer=buffer;
    voice.loop=loop;
    voice.playbackRate.value=rate;
    stereo.pan.value=pan;
    gain.gain.value=level;
    voice.connect(gain).connect(stereo).connect(this.master);
    this.active.add(voice);
    voice.onended=()=>{
      voice.disconnect();
      gain.disconnect();
      stereo.disconnect();
      this.active.delete(voice);
    };
    voice.start();
  }
}
