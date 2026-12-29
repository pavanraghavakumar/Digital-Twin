import { Component, DestroyRef, effect, inject, output, signal, untracked } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { SessionStore } from '../../../core/session';
import { DtExerciseService } from '../../../dt/api';
import { label } from '../story-scorecard/score';

export interface EntryScope {exercise:string;generation:string;origin:string;originGeneration:string;actor:string}

@Component({
  selector:'app-fictional-entry',
  template:`
  @if (target()) {
    <div class="entry">
      <button type="button" aria-haspopup="dialog" [attr.aria-disabled]="opening()" (click)="open()">Lantern Basin</button>
      <span>Optional joint muster · Separate scripted training story · {{label}}</span>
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
  readonly target=signal<EntryScope|null>(null);
  readonly error=signal(false);
  readonly opening=signal(false);
  private readonly dialog=inject(MatDialog);
  private readonly api=inject(DtExerciseService);
  private readonly session=inject(SessionStore);
  private readonly destroy=inject(DestroyRef);
  constructor(){
    // Session idle touches do not change a scope's immutable grant instance.
    effect(onCleanup=>{
      const grant=this.session.scope();
      this.target.set(null);
      if(!grant||!grant.permissions.includes('dt.exercise.read'))return;
      // The HTTP interceptor reads session idle state on subscription. Keep those
      // incidental reads out of this effect so a successful request cannot retrigger itself.
      const sub=untracked(()=>this.api.directory(false).subscribe({next:rows=>{
        const item=rows.find(row=>row.code==='EX-LANTERN-01'&&row.status==='open');
        const identity=this.session.session();
        if(!item||!identity||grant!==this.session.scope()||
            !identity.grants.some(g=>g.exercise===item.id&&g.generation===item.generation&&g.permissions.includes('dt.exercise.read')))return;
        this.target.set({exercise:item.id,generation:item.generation,origin:grant.exercise,
          originGeneration:grant.generation,actor:identity.actor});
      },error:()=>this.target.set(null)}));
      onCleanup(()=>sub.unsubscribe());
    });
  }
  async open(){
    const target=this.target();
    if(!target||this.opening())return;
    this.error.set(false);this.opening.set(true);
    try {
      const {FictionalPlayerComponent}=await import('./player');
      if(this.destroy.destroyed||target!==this.target()){this.opening.set(false);return;}
      this.opened.emit();
      const ref=this.dialog.open(FictionalPlayerComponent,{
        data:target,width:'min(1400px,98vw)',maxWidth:'100vw',height:'96dvh',maxHeight:'100dvh',
        // Focus the heading on mount. Waiting for the opening animation can
        // pull focus back from a story button the user has already reached.
        autoFocus:'first-heading',delayFocusTrap:false,restoreFocus:true,
        closeOnNavigation:true,ariaLabel:'Lantern Basin fictional demonstration'
      });
      ref.afterClosed().pipe(takeUntilDestroyed(this.destroy)).subscribe(()=>this.opening.set(false));
      this.opening.set(false);
    }catch{this.error.set(true);this.opening.set(false);}
  }
}
