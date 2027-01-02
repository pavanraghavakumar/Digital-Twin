import { LiveTime } from '../../live-time';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, ElementRef, HostListener, computed, effect, inject, signal } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subscription, forkJoin, switchMap, timeout } from 'rxjs';
import type { LanternRuns, LanternStoryboard, LanternPair } from '../../../core/openapi';
import { SessionStore } from '../../../core/session';
import { exerciseUrl } from '../../../dt/api';
import { BattleSoundComponent } from '../../../dt/combat-audio/battle-sound';
import { PlayerClock, speeds } from '../../../dt/geography/playback';
import { IconComponent } from '../../icon';
import { formatScore, isReviewed, label, sameOpening, type Story } from '../story-scorecard/score';
import { StoryScorecard } from '../story-scorecard/scorecard';
import type { EntryScope } from './entry';
import { recheckCatalogue } from './recheck';
import { type Board, frameAt, nextStep, verifyBoard, Viewed } from './story';
import { StoryStage, StoryMap } from './stage';

interface CastPair {A:Board;B:Board;runs:LanternRuns}

@Component({
  selector:'app-fictional-player',
  imports:[LiveTime, StoryStage,StoryMap,StoryScorecard,IconComponent,BattleSoundComponent],
  templateUrl:'./player.html',
  styleUrl:'./player.css',
})
export class FictionalPlayerComponent {
  private readonly origin=inject<EntryScope>(MAT_DIALOG_DATA);
  private readonly session=inject(SessionStore);
  private readonly host=inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly dialog=inject(MatDialogRef<FictionalPlayerComponent>);
  private readonly http=inject(HttpClient);
  private readonly destroy=inject(DestroyRef);
  private readonly base=exerciseUrl(this.origin.exercise)+'/scenes/lantern-basin';
  private readonly headers={'X-Generation':this.origin.generation};
  private readonly viewed=new Viewed();
  private readonly motion=matchMedia('(prefers-reduced-motion: reduce)');
  private task?:Subscription;
  private check?:Subscription;
  private animation=0;
  private last=0;
  private clock?:PlayerClock;
  private closing=false;
  readonly banner=label;
  readonly speeds=speeds;
  readonly loading=signal(false);
  readonly unavailable=signal(false);
  readonly disconnected=signal(false);
  readonly changed=signal(false);
  readonly reduced=signal(this.motion.matches);
  readonly fixed=signal(false);
  readonly expanded=signal(false);
  readonly stories=signal<CastPair|null>(null);
  readonly active=signal<Story|null>(null);
  readonly progress=signal(this.viewed.snapshot());
  readonly seconds=signal({A:0,B:0});
  readonly comparing=signal(false);
  readonly comparison=signal<LanternPair|null>(null);
  readonly time=signal(0);
  readonly playing=signal(false);
  readonly rate=signal(1);
  readonly guidance=computed(()=>nextStep(this.active(),this.progress(),this.time(),this.playing(),
    this.comparing(),!!this.comparison()));
  readonly current=computed(()=>{
    const id=this.active(),stories=this.stories();
    return id&&stories?stories[id]:null;
  });
  readonly damagedActors=computed(()=>this.frame()?.actors.filter(item=>item.damaged)??[]);
  readonly frame=computed(()=>{
    const board=this.current();
    if(board)return frameAt(board,this.time(),this.reduced(),this.fixed());
    // Both scripts share this verified opening. Only switchTo creates a playback clock.
    const pair=this.stories();
    return pair&&!this.comparison()?frameAt(pair.A,0,this.reduced(),true):null;
  });
  readonly endings=computed(()=>{
    const pair=this.stories();
    return pair&&this.comparison()?[frameAt(pair.A,40,true,true),frameAt(pair.B,40,true,true)]:[];
  });
  constructor(){
    effect(()=>{
      const identity=this.session.session(),scope=this.session.scope(),origin=this.origin;
      if(!identity||identity.forced||identity.actor!==origin.actor||scope?.exercise!==origin.exercise||
        scope.generation!==origin.generation||!scope.permissions.includes('dt.exercise.read')||
        !identity.grants.some(g=>g.exercise===origin.exercise&&g.generation===origin.generation&&g.permissions.includes('dt.exercise.read')))this.close();
    });
    this.session.accessLost.pipe(takeUntilDestroyed()).subscribe(()=>this.close());
    const onMotion=()=>this.reduced.set(this.motion.matches);
    this.motion.addEventListener('change',onMotion);
    const check=window.setInterval(()=>this.revalidate(),5000);
    this.destroy.onDestroy(()=>{
      this.closing=true;this.clear();
      this.motion.removeEventListener('change',onMotion);
      clearInterval(check);
    });
    this.load(false);
  }
  private catalogue(){
    return this.http.get<LanternRuns>(this.base+'/stories',{headers:this.headers}).pipe(timeout(8000));
  }
  private revalidate(){
    const pair=this.stories();
    if(!pair||this.closing||this.check&&!this.check.closed)return;
    this.check=recheckCatalogue(this.catalogue()).subscribe({next:r=>{
      if(!sameOpening(r,pair.runs)||r.story_a!==pair.runs.story_a||r.story_b!==pair.runs.story_b||
        r.changed_a!==pair.runs.changed_a)this.fail();
      else this.disconnected.set(false);
    },error:(e:unknown)=>{
      // A missing or corrupt pinned file also returns 503. Its score must
      // disappear, while a transient transport outage can keep a paused frame.
      if(e instanceof HttpErrorResponse&&(e.error?.code==='ASSET_UNAVAILABLE'||(e.status>0&&e.status<500))){
        this.fail();return;
      }
      this.pause();this.disconnected.set(true);
    }});
  }
  load(changed:boolean){
    this.clear();this.loading.set(true);this.changed.set(changed);this.unavailable.set(false);
    this.task=this.catalogue().pipe(switchMap(runs=>{
      const ids=[runs.story_a,runs.story_b,runs.changed_a];
      if(!isReviewed(runs)||runs.generation!==this.origin.generation||new Set(ids).size!==3||
        ids.some(id=>typeof id!=='string'||!id.trim()))throw Error('Invalid pair');
      const read=(key:Story,run_id:string)=>this.http.get<LanternStoryboard>(this.base+'/storyboard',
        {headers:this.headers,params:{run_id}}).pipe(timeout(10000),switchMap(board=>verifyBoard(board,runs,key,run_id)));
      return forkJoin({A:read('A',changed?runs.changed_a:runs.story_a),B:read('B',runs.story_b)})
        .pipe(switchMap(async boards=>{
          if(boards.A.saved.option_version_id===boards.B.saved.option_version_id)throw Error('Invalid options');
          return {...boards,runs};
        }));
    })).subscribe({next:pair=>{this.stories.set(pair);this.loading.set(false);},error:()=>this.fail()});
  }
  private clear(){
    this.task?.unsubscribe();this.check?.unsubscribe();
    this.stop();this.clock=undefined;
    this.stories.set(null);this.active.set(null);this.comparison.set(null);this.comparing.set(false);
    this.time.set(0);this.viewed.clear();this.record();this.disconnected.set(false);
  }
  private fail(){this.clear();this.loading.set(false);this.unavailable.set(true);}
  close(){
    if(this.closing)return;
    this.closing=true;this.clear();
    if(document.fullscreenElement===this.host.nativeElement)void document.exitFullscreen().catch(()=>undefined);
    this.dialog.close();
  }
  switchTo(key:Story){
    const board=this.stories()?.[key];if(!board||this.disconnected())return;
    this.stop();this.comparison.set(null);this.comparing.set(false);
    this.task?.unsubscribe();
    this.clock=new PlayerClock('lantern',board.saved.run_id,45,board.cuts);
    this.time.set(0);this.rate.set(1);this.active.set(key);
    this.host.nativeElement.scrollTop=0;
  }
  private stop(){
    cancelAnimationFrame(this.animation);
    if(this.clock)this.clock.playing=false;
    this.playing.set(false);
  }
  private record(){
    const progress=this.viewed.snapshot();
    if(this.progress().A!==progress.A||this.progress().B!==progress.B)this.progress.set(progress);
    const A=Math.floor(this.viewed.seconds('A')),B=Math.floor(this.viewed.seconds('B'));
    if(this.seconds().A!==A||this.seconds().B!==B)this.seconds.set({A,B});
  }
  private advance(){
    const key=this.active(),clock=this.clock;
    if(!clock?.playing||!key)return;
    const now=performance.now();
    if(document.hidden){this.stop();return;}
    // A foreground renderer can stall without a visibility change. Rebase the
    // clock at the last presented frame so the next frame resumes from there.
    // No skipped interval is credited. Explicit pause, context loss and
    // connection failure still require the viewer to resume playback.
    if(now-this.last>1200){
      clock.seek(clock.position);
      this.last=now;
      return;
    }
    this.last=now;
    const from=clock.position,to=clock.tick();
    this.viewed.credit(key,from,to);this.record();this.time.set(to);this.playing.set(clock.playing);
  }
  play(){
    if(!this.clock||this.disconnected()||this.clock.playing||document.hidden)return;
    if(this.clock.position===45)this.reset();
    this.clock.play();this.playing.set(true);this.last=performance.now();
    const loop=()=>{this.advance();if(this.playing())this.animation=requestAnimationFrame(loop);};
    this.animation=requestAnimationFrame(loop);
  }
  pause(){this.advance();this.stop();}
  reset(){this.stop();this.clock?.reset();this.time.set(0);this.rate.set(1);}
  seek(to:number){
    if(!this.clock||!Number.isFinite(to))return;
    this.pause();this.clock.seek(to);this.time.set(this.clock.position);
  }
  step(direction:1|-1){
    const key=this.active(),clock=this.clock;
    if(!clock||!key)return;
    this.pause();const from=clock.position;
    clock.step(direction);this.time.set(clock.position);
    if(direction===1)this.viewed.credit(key,from,clock.position);
    this.record();
  }
  speed(rate:number){
    if(!this.clock)return;
    const resume=this.playing();this.pause();this.clock.speed(rate);this.rate.set(rate);
    if(resume)this.play();
  }
  compare(){
    const pair=this.stories();
    if(!pair||!this.progress().A||!this.progress().B||this.comparing()||this.disconnected())return;
    this.pause();this.comparing.set(true);
    this.task=this.http.get<LanternPair>(this.base+'/endings',{headers:this.headers,
      params:{left:pair.A.saved.run_id,right:pair.B.saved.run_id}}).pipe(timeout(10000)).subscribe({next:value=>{
      if(!formatScore(value,this.progress())||!sameOpening(value,pair.runs)||
        [value.left,value.right].some(s=>{
          // The result digest covers the schedule. Separately bind all displayed
          // story text to the local script that verifyBoard already checked.
          const {saved,script}=pair[s.story];
          const damage=script.branch.cues.filter(c=>c.action==='impact').map(c=>c.target);
          return s.run_id!==saved.run_id||s.option_version_id!==saved.option_version_id||
            s.input_sha256!==saved.input_sha256||s.result_sha256!==saved.result_sha256||
            s.scripted_verdict!==script.branch.verdict||JSON.stringify(s.scripted_damage)!==JSON.stringify(damage)||
            JSON.stringify(s.milestones)!==JSON.stringify(saved.milestones);
        })){this.fail();return;}
      this.active.set(null);this.comparison.set(value);this.comparing.set(false);
      this.host.nativeElement.scrollTop=0;
    },error:()=>this.fail()});
  }
  @HostListener('document:visibilitychange')
  visibility(){if(document.hidden)this.stop();else this.revalidate();}
  @HostListener('document:fullscreenchange')
  onFullscreen(){this.expanded.set(document.fullscreenElement===this.host.nativeElement);}
  async fullscreen(){
    try {
      if(document.fullscreenElement===this.host.nativeElement)await document.exitFullscreen();
      else await this.host.nativeElement.requestFullscreen();
    } catch {this.expanded.update(v=>!v);}
  }
}
