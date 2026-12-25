import { Component, Signal, inject } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialog, MatDialogModule } from '@angular/material/dialog';

interface Confirmation {
  title:string;
  detail:string;
  action:string;
  current:Signal<boolean>;
}

@Component({
  selector:'app-confirm-target',imports:[MatDialogModule],
  template:`
    <h2 mat-dialog-title>{{ data.title }}</h2>
    <mat-dialog-content>
      <p class="confirmation">{{ data.detail }}</p>
      @if (!data.current()) { <p class="warning" role="alert">The target changed. Cancel and review the new details.</p> }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button type="button" class="quiet" mat-dialog-close>Cancel</button>
      <button type="button" class="primary" [disabled]="!data.current()" [mat-dialog-close]="true">{{ data.action }}</button>
    </mat-dialog-actions>`,
})
export class ConfirmTargetComponent { readonly data = inject<Confirmation>(MAT_DIALOG_DATA); }

export function confirmTarget(dialog:MatDialog,data:Confirmation) {
  return dialog.open<ConfirmTargetComponent,Confirmation,boolean>(ConfirmTargetComponent,{
    data,width:'530px',maxWidth:'96vw',autoFocus:'first-tabbable',restoreFocus:true,
  }).afterClosed();
}
