import { StepControls } from '../../shared/step-controls';
import { Component, computed, DestroyRef, effect, inject, input, signal } from '@angular/core';
import type { Exchange } from '../combat/scenario';
import type { Simulation } from '../encounters/battles';
import type { Board, Frame } from '../../shared/playback/fictional/story';
import { battleCues, battleMotion, clips, crossed, motionClips, storyCues, storyMotion, turnCues, turnMotion,
  type Clip, type Motion, type MotionClip } from './cues';
import { movementSamples, prepareSamples } from './effects';

interface Loop {voice:AudioBufferSourceNode;gain:GainNode;level:number;rate:number}

/** Short local effects, mixed in a separate context owned by the open player.
 * No playback permission, network request or audio graph until user opt-in. */
@Component({
  selector:'app-battle-sound', imports:[StepControls],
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
      <app-step-controls [volume]="true"><span>{{volume()}}%</span>
        <input type="range" [attr.aria-label]="story()?'Story volume':'Battle volume'" min="0" max="100" step="5" [value]="volume()"
          [attr.aria-valuetext]="volume()+'%'" [title]="'Volume '+volume()+'%'" (input)="level(+$any($event.target).value)"/>
      </app-step-controls>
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
    app-step-controls span{min-width:3.2em;text-align:center}
    @media(max-width:1040px){button span{display:none}}
  `,
})
export class BattleSoundComponent {
  readonly session=input<{enabled:boolean;volume:number}>();
  readonly scene=input<Simulation|null>();
  readonly detailed=input(false);
  readonly turn=input<Exchange>();
  readonly story=input<Board|null>();
  readonly frame=input<Frame|null>();
  readonly playing=input.required<boolean>();
  readonly time=input.required<number>();
  readonly rate=input.required<number>();
  readonly enabled=signal(false);
  readonly failed=signal(false);
  readonly loading=signal(false);
  readonly volume=signal(55);
  readonly message=computed(()=>(this.failed()?'Retry':this.enabled()?'Mute':'Enable')+(this.story()?' story sound':' battle sound'));
  private readonly destroy=inject(DestroyRef);
  private readonly visible=signal(!document.hidden);
  private readonly cues=computed(()=>{
    const scene=this.scene(),turn=this.turn(),story=this.story();
    return scene?battleCues(scene,this.detailed()):turn?turnCues(turn):story?storyCues(story):[];
  });
  private readonly buffers=new Map<Clip,AudioBuffer>();
  private readonly active=new Set<AudioBufferSourceNode>();
  private readonly loops=new Map<MotionClip,Loop>();
  private ctx?:AudioContext;
  private master?:GainNode;
  private abort?:AbortController;
  private previous?:number;
  private source?:Simulation|Exchange|Board;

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
      const scene=this.scene(),turn=this.turn(),current=scene??turn??this.story();
      const time=this.time(),rate=this.rate();
      if(!this.enabled()||!current||!this.playing()||!this.visible()||!Number.isFinite(time)||!Number.isFinite(rate)||rate<=0){
        this.stop();
        return;
      }
      if(this.source!==current)this.stop();
      this.source=current;
      const from=this.previous;
      const pitch=Math.min(1.35,Math.max(.85,Math.sqrt(rate)));
      if(from===undefined || from>time || time-from>.36*rate+.02){
        this.stop();
      }else{
        for(const cue of crossed(this.cues(),from,time,rate)){
          this.play(cue.clip,cue.pan,cue.level,pitch);
        }
      }
      this.mixMotion(scene?battleMotion(scene,time,this.detailed()):turn?turnMotion(turn,time):storyMotion(this.frame()),pitch);
      this.previous=time;
    });
  }
  private stop(){
    this.previous=undefined;
    this.loops.clear();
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
        // The safety drill only needs engines and steps. Its generic flash
        // and impact actions are also used in the earlier combat script.
        const story=this.story();
        const needed:Clip[]=story?['engine','steps',...new Set(storyCues(story).map(c=>c.clip))]:
          [...clips,'rotor','steps'];
        const results=await Promise.all(needed.map(async clip=>{
          let buffer:AudioBuffer;
          if(clip==='rotor'||clip==='steps'){
            const samples=movementSamples(clip,ctx.sampleRate);
            buffer=ctx.createBuffer(1,samples.length,ctx.sampleRate);
            buffer.getChannelData(0).set(samples);
          }else{
            const result=await fetch('/practice-sound/'+clip+'.mp3',{signal:controller.signal});
            if(!result.ok)throw Error('Missing effect');
            buffer=await ctx.decodeAudioData(await result.arrayBuffer());
          }
          for(let i=0;i<buffer.numberOfChannels;i++)prepareSamples(clip,buffer.getChannelData(i),buffer.sampleRate);
          return buffer;
        }));
        if(this.destroy.destroyed)return;
        needed.forEach((clip,i)=>this.buffers.set(clip,results[i]!));
        this.master=ctx.createGain();
        this.master.gain.value=this.volume()/100;
        const compressor=ctx.createDynamicsCompressor();
        compressor.threshold.value=-12;
        compressor.knee.value=8;
        compressor.attack.value=.002;
        compressor.release.value=.16;
        this.master.connect(compressor).connect(ctx.destination);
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
  private mixMotion(motion:Motion,rate:number){
    const now=this.ctx!.currentTime;
    for(const clip of motionClips){
      const level=motion[clip];
      const loop=this.loops.get(clip);
      if(!level){
        if(loop){
          loop.gain.gain.setTargetAtTime(0,now,.012);
          loop.voice.stop(now+.06);
          this.loops.delete(clip);
        }
      }else if(!loop){
        const started=this.play(clip,clip==='rotor'?.18:clip==='jet'?-.18:0,level,rate,true);
        if(started)this.loops.set(clip,started);
      }else{
        if(loop.level!==level)loop.gain.gain.setTargetAtTime(level,now,.025);
        if(loop.rate!==rate)loop.voice.playbackRate.setTargetAtTime(rate,now,.03);
        loop.level=level;
        loop.rate=rate;
      }
    }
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
    return {voice,gain,level,rate};
  }
}
