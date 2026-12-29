import { Component, DestroyRef, inject, input, signal } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { ScopedApi } from '../api';
import type { GetBatchAnalysisResponse } from '../../core/openapi';
import { sampleSource, type Rank, type SampleSource } from './sample';

import type { Setting } from '../encounters/battles';

export interface RunSelection {id:string;choices:string[];scene?:Setting;sample?:SampleSource}
@Component({
  selector:'app-playback-launcher',
  template:`<button #launch type="button" class="quiet" [attr.aria-busy]="player.opening()" [attr.aria-label]="'Play in 3D · '+name()" (click)="open(launch)">Play in 3D</button>
    @if(player.failed()){<p role="alert">The player could not load. Try again, or use the saved timeline.</p>}`,
})
export class PlaybackLauncherComponent {
  readonly id=input.required<string>();
  readonly name=input.required<string>();
  readonly choices=input<string[]>([]);
  readonly study=input<GetBatchAnalysisResponse>();
  readonly rank=input<Rank>();
  readonly player=new PlaybackDialog();
  open(trigger:HTMLButtonElement){
    const id=this.id(),study=this.study();
    if(study){
      const sample=sampleSource(study,id,this.rank());
      if(!sample){this.player.failed.set(true);return;}
      void this.player.open({id,sample,choices:sample.members.map(c=>c.run_id)},trigger,this.id);
    }else void this.player.open({id,choices:this.choices()},trigger,this.id);
  }
}

/** A gallery card and a result button both open the same scope-checked saved replay. */
export class PlaybackDialog {
  readonly opening=signal(false);
  readonly failed=signal(false);
  private dialog=inject(MatDialog);
  private api=inject(ScopedApi);
  private destroy=inject(DestroyRef);
  async open(selection:RunSelection,trigger:HTMLButtonElement,current:()=>string|undefined){
    if (this.opening())return;
    const owner=this.api.store.revision,id=selection.id,scroll={left:window.scrollX,top:window.scrollY};
    const width=window.innerWidth;
    this.opening.set(true);
    this.failed.set(false);
    try {
      const {RunPlaybackComponent}=await import('./player');
      if(this.destroy.destroyed || owner!==this.api.store.revision || id!==current() || !trigger.isConnected)return;
      if(!this.api.allows('dt.exercise.read') || this.api.store.session()?.forced ||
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
        requestAnimationFrame(()=>{
          if(!currentControl() || (document.activeElement!==document.body &&
              document.activeElement!==trigger && document.activeElement?.isConnected))return;
          trigger.focus({preventScroll:true});
          const rect=trigger.getBoundingClientRect();
          if(rect.top<64 || rect.bottom>window.innerHeight)trigger.scrollIntoView({block:'center',behavior:'instant'});
        });
      });
    }catch{this.failed.set(true);}
    finally{this.opening.set(false);}
  }
}
