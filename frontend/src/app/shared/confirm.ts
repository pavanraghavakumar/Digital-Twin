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
  host:{'[class.decision-dialog]':'!!summary'},
  styles:[`
    :host(.decision-dialog) {
      display:flex;flex-direction:column;min-height:0;max-height:min(90dvh,840px);
      overflow:hidden;--pad:clamp(16px,3vw,26px);
    }
    :host(.decision-dialog) h2 {
      flex:none;position:sticky;top:0;z-index:1;background:var(--surface);border-bottom:1px solid var(--line);
      margin:0;padding:18px var(--pad);font-size:1.3rem;line-height:1.3;font-weight:700;
    }
    :host(.decision-dialog) h2::before {display:none}
    :host(.decision-dialog) mat-dialog-content {
      flex:1 1 auto;min-height:0;max-height:none;overflow:auto;overscroll-behavior:contain;
      padding:20px var(--pad);scroll-padding-block:16px;scrollbar-gutter:stable;
    }
    :host(.decision-dialog) mat-dialog-actions {
      flex:none;position:sticky;bottom:0;z-index:1;gap:10px;background:var(--surface);
      padding:14px var(--pad);border-top:1px solid var(--line);min-height:auto;flex-wrap:wrap;
    }
    :host(.decision-dialog) mat-dialog-actions button {white-space:normal;min-height:44px}
    :host(.decision-dialog) .warning {flex:1 0 100%;margin:0}
    .decision {display:grid;grid-template-columns:minmax(0,1fr);gap:18px;color:var(--ink);overflow-wrap:anywhere}
    .decision h3 {font-size:1.15rem;line-height:1.35;margin:4px 0 0}
    .decision small,.decision dt {display:block;font-size:.86rem;font-weight:600;color:var(--muted)}
    .decision dl {margin:0;display:grid;gap:14px}
    .decision dd {margin:3px 0 0;white-space:pre-wrap;line-height:1.45;color:var(--ink)}
    .decision .metrics {grid-template-columns:repeat(auto-fit,minmax(min(134px,100%),1fr));gap:12px;
      border:1px solid #cfe1ed;padding:14px;border-radius:12px;background:#f3f8fc}
    .metrics dd {font-weight:700;font-variant-numeric:tabular-nums;letter-spacing:normal}
    .decision details {border-top:1px solid var(--line);padding-top:8px}
    .decision summary {font-weight:600;cursor:pointer;color:#07568d;padding-block:10px}
    .decision p {margin:.35rem 0;padding:8px 10px;background:#f3f8fc;border-radius:6px;font-size:.85rem}
    @media (max-height:500px) {
      :host(.decision-dialog) {max-height:96dvh}
      :host(.decision-dialog) h2,:host(.decision-dialog) mat-dialog-actions {padding-block:8px}
    }
  `],
  template:`
    <h2 mat-dialog-title>{{ data.title }}</h2>
    <mat-dialog-content [attr.tabindex]="summary ? 0 : null" [attr.aria-label]="summary ? 'Decision details' : null">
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
      @if (!summary && !data.current()) { <p class="warning" role="alert">The target changed. Cancel and review the new details.</p> }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      @if (summary && !data.current()) { <p class="warning" role="alert">The target changed. Cancel and review the new details.</p> }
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
    data,width:typeof data.detail==='string'?'530px':'660px',maxWidth:'96vw',
    autoFocus:typeof data.detail==='string'?'first-tabbable':'first-heading',restoreFocus:true,
  }).afterClosed();
}
