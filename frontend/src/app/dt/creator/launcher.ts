import { Component, DestroyRef, inject, input, output, signal } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { AuthService } from '../../core/session';
import { IconComponent } from '../../shared/icon';

@Component({
  selector:'app-creator-launcher',imports:[IconComponent],
  template:`
    <div class="entry">
      <div class="copy">
        <span class="mark"><app-icon name="layers"/></span>
        <div><strong>Design a defence readiness exercise</strong>
          <p>Describe the situation, review the AI draft and decide who can use it.</p>
        </div>
      </div>
      <button class="primary" type="button" [disabled]="disabled() || opening()" (click)="open()">
        Create Exercise with AI <app-icon name="arrow"/>
      </button>
    </div>
    @if(failed()){<p role="alert">The exercise creator could not load. Try opening it again.</p>}`,
  styles:`
    :host {display:block;container-type:inline-size;margin:0 0 14px}
    .entry,.copy {display:flex;gap:12px;align-items:center;min-width:0}
    .entry {justify-content:space-between;padding:14px 16px;border:1px solid #bddadf;border-radius:13px;
      background:linear-gradient(115deg,#f7fcff,#eef9f6);box-shadow:var(--panel-shadow)}
    .mark {flex:none;width:42px;height:42px;border-radius:11px;display:grid;place-items:center;
      --icon-size:23px;background:#d2eeec;color:#065e60}
    strong {font-size:1.05rem;color:#103750}
    p {color:var(--muted);margin:2px 0 0;line-height:1.45;font-size:.9rem}
    button.primary {background:#075d5d;border-color:#075d5d;flex:none;min-height:44px;max-width:100%}
    button.primary:enabled:hover {background:#084a4a}
    @container(max-width:40rem){.entry{display:grid;padding:13px}.entry button{width:100%}.copy{align-items:start}}
    @container(max-width:20rem){.copy .mark{display:none}}
  `,
})
export class CreatorLauncherComponent {
  readonly disabled=input(false);
  readonly saved=output<void>();
  readonly opening=signal(false);
  readonly failed=signal(false);
  private readonly dialogs=inject(MatDialog);
  private readonly auth=inject(AuthService);
  private readonly destroy=inject(DestroyRef);

  private allowed(){
    return this.auth.allowed('dt.exercise.manage') && this.auth.allowed('core.role.manage');
  }

  async open(){
    if(this.disabled() || this.opening() || !this.allowed())return;
    const owner=this.auth.store.revision;
    this.opening.set(true);
    this.failed.set(false);
    try{
      const {CreatorDialogComponent}=await import('./dialog');
      if(this.destroy.destroyed || owner!==this.auth.store.revision || !this.allowed())return;
      const ref=this.dialogs.open(CreatorDialogComponent,{
        width:'min(1020px,96vw)',maxWidth:'100vw',maxHeight:'96dvh',autoFocus:'first-heading',
        restoreFocus:true,closeOnNavigation:true,
      });
      const component=ref.componentInstance;
      const detach=this.destroy.onDestroy(()=>ref.close());
      ref.afterClosed().subscribe(()=>{
        detach();
        if(!this.destroy.destroyed && owner===this.auth.store.revision && component.saved())this.saved.emit();
      });
    }catch{this.failed.set(true);}
    finally{this.opening.set(false);}
  }
}
