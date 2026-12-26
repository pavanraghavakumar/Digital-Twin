import { Component, DestroyRef, ElementRef, inject, input, signal, viewChild } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { ScopedApi } from '../api';

export interface RunSelection {id:string;choices:string[]}
@Component({
  selector:'app-playback-launcher',
  template:`<button #launch type="button" class="quiet" [attr.aria-busy]="opening()" [attr.aria-label]="'Play in 3D · '+name()" (click)="open()">Play in 3D</button>
    @if(failed()){<p role="alert">The player could not load. Try again, or use the saved timeline.</p>}`,
})
export class PlaybackLauncherComponent {
  readonly id=input.required<string>();
  readonly name=input.required<string>();
  readonly choices=input<string[]>([]);
  readonly opening=signal(false);
  readonly failed=signal(false);
  private dialog=inject(MatDialog);
  private trigger=viewChild.required<ElementRef<HTMLButtonElement>>('launch');
  private api=inject(ScopedApi);
  private destroy=inject(DestroyRef);
  async open(){
    if (this.opening())return;
    const owner=this.api.store.revision,id=this.id(),scroll={left:window.scrollX,top:window.scrollY};
    this.opening.set(true);
    this.failed.set(false);
    try {
      const {RunPlaybackComponent}=await import('./player');
      if(this.destroy.destroyed || owner!==this.api.store.revision || !this.api.allows('dt.exercise.read') || id!==this.id())return;
      const data:RunSelection={id,choices:[...new Set([id,...this.choices()])]};
      const ref=this.dialog.open(RunPlaybackComponent,{data,width:'min(1280px,98vw)',maxWidth:'100vw',maxHeight:'98dvh',
        restoreFocus:true,autoFocus:'first-heading',closeOnNavigation:true});
      const detach=this.destroy.onDestroy(()=>ref.close());
      ref.afterClosed().subscribe(()=>{
        detach();
        if(!this.destroy.destroyed && owner===this.api.store.revision && id===this.id()){
          window.scrollTo({...scroll,behavior:'instant'});
          this.trigger().nativeElement.focus({preventScroll:true});
        }
      });
    }catch{this.failed.set(true);}
    finally{this.opening.set(false);}
  }
}
