import { Component, computed, DestroyRef, inject, output, signal } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { SessionStore } from '../../../core/session';
import { DtStreamService } from '../../../core/stream';
import { label } from '../story-scorecard/score';

export interface EntryScope {exercise:string;generation:string;actor:string}

@Component({
  selector:'app-fictional-entry',
  template:`
  @if (target()) {
    <div class="entry">
      <button type="button" aria-haspopup="dialog" [attr.aria-disabled]="opening()" (click)="open()">Lantern Basin</button>
      <span>Joint muster · Compare two scripted arrivals at Lantern Hall · {{label}}</span>
    </div>
  }
  @if(error()){ <p role="alert">The optional chapter is unavailable. Your current view is unchanged.</p> }
  `,
  styles:`.entry{display:flex;align-items:center;flex-wrap:wrap;gap:.8rem;margin:.65rem 0}
   span{font-size:.87rem;color:var(--amber)}button{min-height:42px}p{color:var(--amber)}
   :host(.map-story) .entry {margin:16px 0 0;padding:12px 16px;gap:10px 16px;
     background:var(--surface);border:1px solid var(--line);border-radius:12px}
   :host(.map-story) button {color:var(--blue);background:var(--field);border-color:var(--line)}
   :host(.map-story) button:hover {background:var(--hover);border-color:var(--control)}
   :host(.map-story) span {color:var(--muted);font-size:.84rem;flex:1 1 18rem}`
})
export class FictionalEntryComponent {
  readonly opened=output<void>();
  readonly label=label;
  readonly error=signal(false);
  readonly opening=signal(false);
  private readonly dialog=inject(MatDialog);
  private readonly stream=inject(DtStreamService);
  private readonly session=inject(SessionStore);
  private readonly destroy=inject(DestroyRef);
  readonly target=computed<EntryScope|null>(()=>{
    const grant=this.session.scope(),identity=this.session.session(),row=this.stream.status.value();
    if(!identity||identity.forced||!grant?.permissions.includes('dt.exercise.read')||
      row?.code!=='EX-LANTERN-01'||row.status!=='open'||row.id!==grant.exercise||row.generation!==grant.generation)return null;
    return {exercise:grant.exercise,generation:grant.generation,actor:identity.actor};
  });
  async open(){
    const target=this.target(),owner=this.session.revision;
    if(!target||this.opening())return;
    this.error.set(false);this.opening.set(true);
    try {
      const {FictionalPlayerComponent}=await import('./player');
      if(this.destroy.destroyed||owner!==this.session.revision||!this.target()){this.opening.set(false);return;}
      this.opened.emit();
      const ref=this.dialog.open(FictionalPlayerComponent,{
        data:target,width:'min(1400px,98vw)',maxWidth:'100vw',height:'96dvh',maxHeight:'100dvh',
        // Focus the heading on mount. Waiting for the opening animation can
        // pull focus back from a story button the user has already reached.
        autoFocus:'first-heading',delayFocusTrap:false,restoreFocus:true,
        closeOnNavigation:true,ariaLabel:'Lantern Basin fictional exercise'
      });
      const detach=this.destroy.onDestroy(()=>ref.close());
      ref.afterClosed().pipe(takeUntilDestroyed(this.destroy)).subscribe(()=>{detach();this.opening.set(false);});
    }catch{this.error.set(true);this.opening.set(false);}
  }
}
