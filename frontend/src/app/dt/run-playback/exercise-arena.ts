import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { ExerciseMenu } from '../../core/exercise-menu';
import { ScopedApi } from '../api';
import { BattlePreviewComponent, canPlayBattle } from './workflow-battle';

/** A game can be played before any projection exists. It has no write access. */
@Component({
  selector:'app-exercise-arena',imports:[BattlePreviewComponent],
  template:`
    @if(allowed()){
      <section class="arena" aria-label="3D training">
        @defer (on viewport) {<app-battle-preview/>} @placeholder {<span></span>}
        <div class="arena-actions">
          @if(canPlay()){
            <button #launch type="button" (click)="open(launch)" [disabled]="opening()" [attr.aria-busy]="opening()">
              <svg width="15" height="16" viewBox="0 0 15 16" aria-hidden="true"><path fill="currentColor" d="M1 1Q1 0 2 0L14 7Q15 8 14 9L2 16Q1 16 1 15Z"/></svg>
              {{opening()?'Opening…':'Play 3D battle'}}
            </button>
          }
          <span>{{canPlay()?'Fictional practice · No changes to plans':'Fictional training preview'}}</span>
        </div>
      </section>
      @if(failed()){<p role="alert">Battle unavailable. Retry or continue planning.</p>}
    }
  `,
  styles:[`
    :host {display:block;min-width:0}
    :host:empty {display:none}
    .arena {position:relative;min-height:var(--arena-height,clamp(210px,32dvh,410px));display:flex;align-items:end;
      isolation:isolate;overflow:hidden;border-radius:16px;background:linear-gradient(110deg,#084163,#04223f)}
    app-battle-preview {z-index:-1}
    .arena-actions {display:flex;align-items:center;flex-wrap:wrap;gap:8px 16px;width:100%;
      background:linear-gradient(transparent,#011b31ed);padding:48px 18px 16px;color:white;font-size:.86rem}
    .arena button {display:inline-flex;align-items:center;gap:10px;border:0;background:#74edfa;border-radius:10px;
      padding:12px 18px;font-size:1rem;font-weight:700;color:#052e48}
    .arena button:hover {background:#fff;color:#062b44}
    .arena button:focus-visible {outline:3px solid #fff;outline-offset:3px}
    @media(max-width:600px){.arena {min-height:215px}.arena-actions {padding:30px 12px 12px;font-size:.78rem}}
  `],
})
export class ExerciseArenaComponent {
  private dialog=inject(MatDialog);
  private destroy=inject(DestroyRef);
  private api=inject(ScopedApi);
  private owner=this.api.store.revision;
  private current=inject(ExerciseMenu).current;
  readonly opening=signal(false);
  readonly failed=signal(false);
  readonly canPlay=computed(()=>this.allowed() && canPlayBattle(this.api));
  readonly allowed=computed(()=>{
    const scope=this.api.store.scope(),row=this.current();
    return !!scope && !!row && this.api.store.revision===this.owner && this.api.allows('dt.exercise.read') &&
      !this.api.store.session()?.forced && row.id===scope.exercise && row.generation===scope.generation;
  });
  async open(launch:HTMLButtonElement){
    if(!this.canPlay()||this.opening()||this.dialog.openDialogs.length)return;
    this.opening.set(true);
    this.failed.set(false);
    try{
      const {WorkflowBattleComponent}=await import('./workflow-battle');
      if(this.destroy.destroyed||!this.canPlay()||this.dialog.openDialogs.length)return;
      const ref=this.dialog.open(WorkflowBattleComponent,{ariaLabel:'3D exercise battle',width:'min(1600px,98vw)',
        height:'min(1150px,98dvh)',maxWidth:'100vw',maxHeight:'98dvh',autoFocus:'dialog',restoreFocus:false,closeOnNavigation:true,
        enterAnimationDuration:0,exitAnimationDuration:0});
      const detach=this.destroy.onDestroy(()=>ref.close());
      ref.afterClosed().subscribe(()=>{
        detach();
        requestAnimationFrame(()=>{
          if(!this.destroy.destroyed && this.allowed() && launch.isConnected && !this.dialog.openDialogs.length &&
             (!document.activeElement || document.activeElement===document.body))launch.focus({preventScroll:true});
        });
      });
    }catch{this.failed.set(true);}
    finally{this.opening.set(false);}
  }
}
