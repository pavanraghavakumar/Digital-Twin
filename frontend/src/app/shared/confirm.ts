import { Component, Signal, inject } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialog, MatDialogModule } from '@angular/material/dialog';

export interface ReviewSummary {
  heading:string;
  context:string;
  metrics:{label:string;value:string}[];
  fields:{label:string;value:string}[];
  evidence:string[];
}

interface Confirmation {
  title:string;
  detail:string|ReviewSummary;
  action:string;
  current:Signal<boolean>;
}

@Component({
  selector:'app-confirm-target',imports:[MatDialogModule],
  styles:[`
    .decision {display:grid;gap:14px;color:var(--ink);overflow-wrap:anywhere}
    .decision h3 {font-size:1.25rem;margin:2px 0}
    .decision small,.decision dt {font-size:.84rem;font-weight:600;color:var(--muted)}
    .decision dl {margin:0;display:grid;gap:10px}
    .decision dd {margin:0;white-space:pre-wrap;color:var(--ink)}
    .decision .metrics {grid-template-columns:repeat(auto-fit,minmax(105px,1fr));border:1px solid var(--line);padding:12px;border-radius:12px;background:#f4f9fd}
    .metrics dd {font-weight:700;font-variant-numeric:tabular-nums}
    .decision summary {font-weight:600;cursor:pointer;color:#07568d}
    .decision p {margin:.4rem 0;font-size:.84rem}
  `],
  template:`
    <h2 mat-dialog-title>{{ data.title }}</h2>
    <mat-dialog-content>
      @if(summary;as review){
        <section class="decision">
          <div><small>{{review.context}}</small><h3>{{review.heading}}</h3></div>
          <dl class="metrics">
            @for(m of review.metrics;track m.label){<div><dt>{{m.label}}</dt><dd>{{m.value}}</dd></div>}
          </dl>
          <dl>
            @for(f of review.fields;track f.label){<div><dt>{{f.label}}</dt><dd>{{f.value}}</dd></div>}
          </dl>
          <details><summary>Supporting runs · {{review.evidence.length-1}} · Evidence IDs</summary>
            @for(item of review.evidence;track $index){<p>{{item}}</p>}
          </details>
        </section>
      }@else{<p class="confirmation">{{ data.detail }}</p>}
      @if (!data.current()) { <p class="warning" role="alert">The target changed. Cancel and review the new details.</p> }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button type="button" class="quiet" mat-dialog-close>Cancel</button>
      <button type="button" class="primary" [disabled]="!data.current()" [mat-dialog-close]="true">{{ data.action }}</button>
    </mat-dialog-actions>`,
})
export class ConfirmTargetComponent {
  readonly data=inject<Confirmation>(MAT_DIALOG_DATA);
  readonly summary=typeof this.data.detail==='string'?null:this.data.detail;
}

export function confirmTarget(dialog:MatDialog,data:Confirmation) {
  return dialog.open<ConfirmTargetComponent,Confirmation,boolean>(ConfirmTargetComponent,{
    data,width:'530px',maxWidth:'96vw',autoFocus:'first-tabbable',restoreFocus:true,
  }).afterClosed();
}
