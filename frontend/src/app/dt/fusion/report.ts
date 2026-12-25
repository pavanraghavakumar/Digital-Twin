import { Component, DestroyRef, inject } from '@angular/core';
import { KeyValuePipe } from '@angular/common';
import { MAT_DIALOG_DATA, MatDialogModule } from '@angular/material/dialog';
import type { GetReportResponse } from '../../core/openapi';
import { ProblemHandler, Snapshot } from '../../core/api';
import { LoadStatusComponent } from '../../admin/results';
import { BasisLabelComponent } from '../../shared/primitives';
import { LabelPipe, XtPipe } from '../api';
import { DtFusionService } from './service';

@Component({
  selector:'app-original-report',imports:[MatDialogModule, KeyValuePipe, LoadStatusComponent, XtPipe, LabelPipe, BasisLabelComponent],
  template:`
    <h2 mat-dialog-title>Original report</h2>
    <mat-dialog-content>
      <app-load-status [state]="report"/>
      @if (report.problem()) {<button type="button" class="quiet" (click)="load()">Retry report</button>}
      @if (report.value();as item) {
        <app-basis-label basis="recorded"/>
        <h3>{{item.source}} · {{item.external_ref}}</h3>
        <p>{{item.summary}}</p>
        <dl class="records">
          <div><dt>Observed</dt><dd>{{item.observed_xt | xt:true}}</dd></div>
          <div><dt>Received</dt><dd>{{item.received_xt | xt:true}}</dd></div>
          <div><dt>Shared reference</dt><dd>{{item.shared_ref || 'Missing'}}</dd></div>
          <div><dt>Association</dt><dd>{{item.association | label}} {{item.association_reason}}</dd></div>
          @for (pair of item.values | keyvalue;track pair.key) {<div><dt>{{pair.key | label}}</dt><dd>{{pair.value}}</dd></div>}
        </dl>
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end"><button type="button" mat-dialog-close class="quiet">Close</button></mat-dialog-actions>`,
})
export class OriginalReportDialogComponent {
  private readonly id=inject<string>(MAT_DIALOG_DATA);
  private readonly api=inject(DtFusionService);
  readonly report=new Snapshot<GetReportResponse>(inject(ProblemHandler));
  constructor() {this.load(); inject(DestroyRef).onDestroy(()=>this.report.clear());}
  load() { this.report.load(this.api.original(this.id)); }
}
