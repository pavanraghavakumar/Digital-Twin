import { Component, ElementRef, effect, inject, input, output, viewChild } from '@angular/core';
import { FormBuilder, ReactiveFormsModule } from '@angular/forms';
import { ElapsedPipe } from '../../shared/primitives';
import { IconComponent } from '../../shared/icon';
import { LabelPipe, Query, XtPipe } from '../api';
import { PictureRecord, Summary, availability, queryFilters } from './service';
import { EvidencePanelComponent } from '../fusion/evidence';

@Component({
  selector:'app-record-filter',imports:[IconComponent,ReactiveFormsModule],
  template:`
    <form [formGroup]="form" class="filter-grid picture-filters" (ngSubmit)="submit()">
      <label>Find a record<input formControlName="q" type="search" autocomplete="off" placeholder="Name or reference" maxlength="120"></label>
      <label>Search mode<select formControlName="match">
        <option value="q">Name or reference</option><option value="exercise_ref">Exact reference</option>
        <option value="ref_prefix">Reference starts with</option></select></label>
      <label>Area<select formControlName="area_id">
        <option value="">All areas</option>
        @for (area of summary().areas;track area.id) { <option [value]="area.id">{{ area.name }}</option> }
        @if (!hasUnspecified()) { <option value="unspecified">Unspecified</option> }
      </select></label>
      <label>Record type<select formControlName="record_type">
        <option value="">All types</option>
        @for (type of summary().record_types;track type.code) { <option [value]="type.code">{{type.name}}</option> }
      </select></label>
      <label>Availability<select formControlName="availability">
        <option value="">All values</option>
        @for (item of states;track item[0]) { <option [value]="item[0]">{{item[1]}}</option> }
      </select></label>
      <label>Freshness<select formControlName="freshness">
        <option value="">All ages</option><option value="current">Current</option>
        <option value="stale">Stale</option><option value="unreported">Unreported</option>
      </select></label>
      <label>Conflicts<select formControlName="has_conflict">
        <option value="">All records</option><option value="true">Open conflict</option><option value="false">No conflict</option>
      </select></label>
      <div class="actions"><button type="submit" class="primary">Apply</button>
        <button type="button" class="quiet secondary-action" (click)="form.reset(); applied.emit({})"><app-icon name="clearFilter"/>Clear</button></div>
    </form>`,
})
export class RecordFilterComponent {
  readonly summary=input.required<Summary>();
  readonly filters=input.required<Query>();
  readonly applied=output<Query>();
  readonly states=availability;
  readonly form=inject(FormBuilder).nonNullable.group({q:'',match:'q',area_id:'',record_type:'',availability:'',freshness:'',has_conflict:''});
  constructor() {
    // Only a URL filter change can replace the form, never a new snapshot or selection.
    effect(() => {
      const f=this.filters(),match=f['exercise_ref']?'exercise_ref':f['ref_prefix']?'ref_prefix':'q';
      this.form.reset({...f,q:f[match]??'',match},{emitEvent:false});
    });
  }
  hasUnspecified() {return this.summary().areas.some(a=>a.id==='unspecified');}
  submit() {
    const {q,match,...filters}=this.form.getRawValue();
    this.applied.emit(queryFilters({...filters,[match]:q}));
  }
}

@Component({
  selector:'app-availability-totals', imports:[IconComponent],
  template:`
    <div class="totals" role="group" aria-label="Availability totals">
      @for (item of states;track item[0]) {
        <div class="metric" [attr.data-value]="item[0]">
          <app-icon [name]="icons[item[0]]"/>
          <span>{{item[1]}}</span><strong>{{summary().counts[item[0]]}}</strong>
        </div>
      }
    </div>`,
})
export class AvailabilityTotalsComponent {
  readonly summary=input.required<Summary>();
  readonly states=availability;
  readonly icons={known_available:'checkCircle',known_limited:'clock',known_unavailable:'alertCircle',unknown:'search'} as const;
}

@Component({
  selector:'app-record-table',imports:[LabelPipe,XtPipe,ElapsedPipe],
  host:{
    '[class.record-viewport]':'rows().length>12',
    '[attr.tabindex]':'rows().length>12 ? 0 : null',
    '[attr.role]':"rows().length>12 ? 'region' : null",
    '[attr.aria-label]':"rows().length>12 ? 'Scrollable records on this page' : null",
  },
  template:`
    <table class="comparison picture-table">
      <caption class="sr-only">Recorded values, observation times, freshness and conflicts</caption>
      <thead><tr><th>Record</th><th>Last known value</th><th>Observed · Age</th><th>Freshness</th></tr></thead>
      <tbody>
        @for (row of rows(); track row.id) {
          <tr [class.chosen]="row.id===selected()" [class.updated]="highlight().has(row.id)">
            <th scope="row">
              <button type="button" class="record-trigger" (click)="select.emit(row.id)" [attr.aria-pressed]="row.id===selected()">
                <strong>{{row.exercise_ref}}</strong> {{row.name}}
              </button>
              <span class="secondary">{{row.area_name || 'Unspecified'}} · {{row.record_type | label}}</span>
            </th>
            <td data-label="Availability"><span class="value" [attr.data-value]="row.availability">{{row.availability | label}}</span>
              @if (row.has_conflict) { <strong class="warning">⚠ Conflict</strong> }
            </td>
            <td data-label="Observed · Age">{{row.observed_xt | xt}} · {{row.age_ms | elapsed}}</td>
            <td data-label="Freshness"><span [class.warning]="row.freshness!=='current'">
              {{row.freshness==='current' ? '✓' : row.freshness==='stale' ? '◷' : '—'}} {{row.freshness | label}}
            </span></td>
          </tr>
        }
      </tbody>
    </table>`,
})
export class RecordTableComponent {
  readonly rows=input.required<PictureRecord[]>();
  readonly selected=input<string|null>(null);
  readonly highlight=input.required<ReadonlySet<string>>();
  readonly select=output<string>();
}

@Component({
  selector:'app-site-overview',
  template:`
    <div class="site-grid">
      @for (group of summary().groups;track group.key) {
        <section>
          <button type="button" class="area-link" (click)="area.emit(group.filters)">{{group.name}} · {{group.total}}</button>
          <div class="marker-grid">
            @for (row of rows();track row.id) {
              @if ((row.area_id || 'unspecified')===group.key) {
                <button type="button" class="marker" [attr.data-value]="row.availability" [attr.aria-pressed]="row.id===selected()"
                  [attr.aria-label]="'Select ' + row.exercise_ref + ' · ' + row.name" (click)="select.emit(row.id)">
                  <span aria-hidden="true">{{row.has_conflict ? '⚠' : '◆'}}</span> {{row.exercise_ref}}
                </button>
              }
            }
          </div>
        </section>
      }
    </div>`,
})
export class SiteOverviewComponent {
  readonly rows=input.required<PictureRecord[]>();
  readonly summary=input.required<Summary>();
  readonly selected=input<string|null>(null);
  readonly select=output<string>();
  readonly area=output<Query>();
}

@Component({
  selector:'app-record-detail-drawer',imports:[EvidencePanelComponent,IconComponent],
  template:`
    <aside class="panel drawer" aria-label="Record evidence">
      <div class="panel-heading"><h2><app-icon name="book"/> Evidence</h2>
        @if (selected()) { <button class="outline" type="button" (click)="close.emit()">Close details</button> }
      </div>
      @if (selected(); as id) {
        <div #body class="evidence-body" tabindex="0" role="region" aria-label="Evidence details">
          @if (!visible()) {<p class="warning inset" role="status">The selected record is outside this page or filter. Its evidence remains open.</p>}
          <app-evidence-panel [recordId]="id"/>
        </div>
      } @else {
        <div class="empty choose-evidence">
          <app-icon name="layers"/>
          <strong>Inspect a record</strong>
          <p>Select a marker or record to inspect its sources, field history and conflicts.</p>
        </div>
      }
    </aside>`,
})
export class RecordDetailDrawerComponent {
  readonly selected=input<string|null>(null);
  readonly visible=input(true);
  readonly close=output();
  private readonly body=viewChild<ElementRef<HTMLElement>>('body');

  constructor(){
    effect(()=>{
      const body=this.body();
      if(this.selected() && body)body.nativeElement.scrollTop=0;
    });
  }
}
