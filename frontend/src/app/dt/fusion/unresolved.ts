import { Component, computed, effect, inject, untracked } from '@angular/core';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatDialog } from '@angular/material/dialog';
import { LoadStatusComponent, PagerComponent, Results } from '../../admin/results';
import { DtStreamService } from '../../core/stream';
import { XtPipe } from '../api';
import { DtFusionService } from './service';
import { OriginalReportDialogComponent } from './report';
import { SiteEvidenceComponent } from '../picture/site-evidence';

@Component({
  selector:'app-unresolved',imports:[ReactiveFormsModule,XtPipe,LoadStatusComponent,PagerComponent,SiteEvidenceComponent],
  styles:'app-site-evidence {margin-bottom:16px}',
  template:`
    <div class="intro"><div><div class="eyebrow">Situation · Recorded evidence</div><h1>Report conflicts</h1>
      <p class="subtitle">Check why a report could not be linked to a record and inspect its original source.</p>
    </div></div>
    <app-site-evidence/>
    <section class="panel">
      <div class="panel-heading">
        <h2>Unresolved reports</h2>
        @if (visible(); as reports) { <span class="muted">{{reports.length}} on this page</span> }
      </div>
      <div class="toolbar">
        <label>Filter this page<input type="search" [formControl]="query" placeholder="Source, reference or reason"/></label>
        <button type="button" class="quiet" (click)="query.reset()">Clear</button>
        <button type="button" class="quiet" (click)="list.snapshot.problem() ? list.retry() : list.refresh()">{{list.snapshot.problem() ? 'Retry' : 'Refresh'}}</button>
      </div>
      <app-load-status [state]="list.snapshot"/>
      @if (list.snapshot.value()) {
        <table class="comparison">
          <caption class="sr-only">Unresolved reports and reasons</caption>
          <thead><tr><th>Source · Reference</th><th>Observed</th><th>Received</th><th>Reason</th><th>Report</th></tr></thead>
          <tbody>
          @for (row of visible();track row.id) {
            <tr><th scope="row">{{row.source}} · {{row.external_ref}}</th>
              <td data-label="Observed">{{row.observed_xt | xt}}</td>
              <td data-label="Received">{{row.received_xt | xt}}</td>
              <td data-label="Reason">{{row.association_reason}}</td>
              <td><button type="button" class="quiet" (click)="inspect(row.id)">Original report</button></td></tr>
          } @empty {
            <tr><td colspan="5" class="empty">
              <strong>{{filter() ? 'No matches on this page.' : 'No unresolved reports.'}}</strong>
              <p>{{filter() ? 'Clear your search to see all reports on this page.' : 'Reports that cannot be linked to a record will appear here.'}}</p>
            </td></tr>
          }
          </tbody>
        </table>
        <app-pager [results]="list"/>
      }
    </section>`,
})
export class UnresolvedReportsPageComponent {
  private readonly stream=inject(DtStreamService);
  private readonly dialogs=inject(MatDialog);
  private readonly api=inject(DtFusionService);
  readonly list=new Results(params=>this.api.unresolved(params['cursor']));
  readonly query=new FormControl('',{nonNullable:true});
  readonly filter=toSignal(this.query.valueChanges,{initialValue:''});
  readonly visible=computed(()=>this.list.snapshot.value()?.items.filter(row=>
    [row.source,row.external_ref,row.shared_ref,row.association_reason].join(' ').toLowerCase().includes(this.filter().trim().toLowerCase())));
  constructor() { effect(()=>{this.stream.changed();untracked(()=>this.list.refresh());}); }
  inspect(id:string) {this.dialogs.open(OriginalReportDialogComponent,{data:id,maxWidth:'96vw',width:'560px',restoreFocus:true});}
}
