import { Component, DestroyRef, inject, input, signal } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { ScopedApi } from '../api';
import type { GetBatchAnalysisResponse, Run } from '../../core/openapi';
import { BattlePreviewComponent, canPlayBattle } from './workflow-battle';
import { sampleSource, type Rank, type SampleSource } from './sample';

import type { Setting } from '../encounters/battles';

export interface RunSelection {id:string;choices:string[];scene?:Setting;sample?:SampleSource;battle?:boolean;reviewPractice?:boolean;exerciseTitle?:string}
@Component({
  selector:'app-playback-launcher',
  imports:[BattlePreviewComponent],
  host:{'[class.featured]':'!!previewRun()'},
  styles:[`
    :host {display:inline-flex;align-items:center;flex-wrap:wrap;gap:.4rem;max-width:100%}
    button.primary {display:inline-flex;align-items:center;gap:.55rem;padding:.65rem 1rem}
    button svg {flex:none}
    :host(.featured) {isolation:isolate;position:relative;display:flex;overflow:hidden;align-content:flex-end;
      min-height:var(--preview-height,clamp(214px,33vh,390px));padding:14px;box-sizing:border-box;
      background:linear-gradient(120deg,#174968,#041f32);border-radius:14px;color:white}
    :host(.featured)::after {content:"";position:absolute;inset:35% 0 0;pointer-events:none;z-index:-1;
      background:linear-gradient(transparent,#00162afa)}
    :host(.featured) app-battle-preview {z-index:-2}
    :host(.featured) button {min-height:42px;padding:.6rem .85rem;border-color:var(--action-secondary-border)}
    :host(.featured) button:focus-visible {outline:3px solid white;outline-offset:2px}
    .distinction {width:100%;font-size:.8rem;color:#fff;margin:0 0 2px;text-shadow:0 1px 4px #00112b}
    @media(max-width:600px){:host(.featured){min-height:190px;padding:10px}
      :host(.featured) button {padding:.5rem .65rem;font-size:.85rem}}
  `],
  template:`
    @if(previewRun();as run){
      @for(item of [run];track item.id){
        @defer (on immediate){<app-battle-preview [plan]="item"/>}
      }
      <span class="distinction">Training setting · Open the timeline for calculated results</span>
    }
    @if(battleAction() && player.canPlay()){
      <button #battle type="button" class="primary battle-start" [disabled]="player.opening()"
        [attr.aria-label]="'Play 3D battle · '+name()" (click)="open(battle,true)" title="Play a fictional battle. Your saved projection stays unchanged.">
        <svg width="14" height="16" viewBox="0 0 14 16" aria-hidden="true"><path fill="currentColor" d="M1 1Q1 0 2 0L13 7Q14 8 13 9L2 16Q1 16 1 15Z"/></svg>
        Play 3D battle
      </button>
    }
    <button #launch type="button" [class]="study()?'primary':previewRun()?'outline':'quiet'" [disabled]="player.opening()"
      [attr.aria-label]="(battleAction()||timelineOnly()?'Plan timeline':'Play in 3D')+' · '+name()" (click)="open(launch)">
      @if(study()){
        <svg width="14" height="16" viewBox="0 0 14 16" aria-hidden="true"><path fill="currentColor" d="M1 1Q1 0 2 0L13 7Q14 8 13 9L2 16Q1 16 1 15Z"/></svg>
      }
      {{battleAction()||timelineOnly()?'Plan timeline':'Play in 3D'}}
    </button>
    @if(player.opening()){<span role="status">Opening…</span>}
    @if(player.failed()){<p role="alert">The player could not load. Try again, or use the saved timeline.</p>}`,
})
export class PlaybackLauncherComponent {
  readonly id=input.required<string>();
  readonly name=input.required<string>();
  readonly choices=input<string[]>([]);
  readonly battleAction=input(false);
  readonly timelineOnly=input(false);
  readonly previewRun=input<Run>();
  readonly study=input<GetBatchAnalysisResponse>();
  readonly rank=input<Rank>();
  readonly player=new PlaybackDialog();
  open(trigger:HTMLButtonElement,battle=false){
    const id=this.id(),study=this.study();
    if(study){
      const sample=sampleSource(study,id,this.rank());
      if(!sample){this.player.failed.set(true);return;}
      void this.player.open({id,sample,choices:sample.members.map(c=>c.run_id)},trigger,this.id);
    }else{
      if(battle && !this.battleAction())return;
      void this.player.open({id,choices:this.choices(),battle,reviewPractice:this.battleAction()},trigger,this.id);
    }
  }
}

/** A gallery card and a result button both open the same scope-checked saved replay. */
export class PlaybackDialog {
  readonly opening=signal(false);
  readonly failed=signal(false);
  private dialog=inject(MatDialog);
  private api=inject(ScopedApi);
  readonly canPlay=()=>canPlayBattle(this.api);
  private destroy=inject(DestroyRef);
  async open(selection:RunSelection,trigger:HTMLButtonElement,current:()=>string|undefined){
    if (this.opening() || (selection.battle && (!selection.reviewPractice || !this.canPlay())))return;
    const owner=this.api.store.revision,id=selection.id,scroll={left:window.scrollX,top:window.scrollY};
    const width=window.innerWidth;
    this.opening.set(true);
    this.failed.set(false);
    try {
      const {RunPlaybackComponent}=await import('./player');
      if(this.destroy.destroyed || owner!==this.api.store.revision || id!==current() || !trigger.isConnected)return;
      if(!this.api.allows('dt.exercise.read') || this.api.store.session()?.forced || (selection.battle && !this.canPlay()) ||
          (selection.sample && selection.sample.generation!==this.api.store.scope()?.generation)){
        this.failed.set(true);
        return;
      }
      const data:RunSelection={...selection,choices:[...new Set([id,...selection.choices])]};
      const ref=this.dialog.open(RunPlaybackComponent,{data,width:'min(1600px,98vw)',maxWidth:'100vw',height:'min(1150px,98dvh)',maxHeight:'98dvh',
        // Keep focus handoff independent of GPU-intensive scene transitions.
        enterAnimationDuration:0,exitAnimationDuration:0,delayFocusTrap:false,
        autoFocus:'first-heading',restoreFocus:false,closeOnNavigation:true});
      const detach=this.destroy.onDestroy(()=>ref.close());
      ref.afterClosed().subscribe(()=>{
        detach();
        // Let the overlay remove its aria-hidden fence before focusing a control
        // in the page. A resized layout can move the sample far from its old Y.
        const currentControl=()=>!this.destroy.destroyed && owner===this.api.store.revision &&
          trigger.isConnected && id===current() && !this.dialog.openDialogs.length;
        if(!currentControl())return;
        if(window.innerWidth===width)window.scrollTo({...scroll,behavior:'instant'});
        // A background tab may not paint for a long time. Restore keyboard
        // focus once the dialog is gone, then check the layout on the next paint.
        const restore=()=>{
          if(!currentControl() || (document.activeElement!==document.body &&
              document.activeElement!==trigger && document.activeElement?.isConnected))return;
          trigger.focus({preventScroll:true});
        };
        queueMicrotask(restore);
        requestAnimationFrame(()=>{
          restore();
          if(document.activeElement!==trigger || !currentControl())return;
          const rect=trigger.getBoundingClientRect();
          if(rect.top<64 || rect.bottom>window.innerHeight)trigger.scrollIntoView({block:'center',behavior:'instant'});
        });
      });
    }catch{this.failed.set(true);}
    finally{this.opening.set(false);}
  }
}
