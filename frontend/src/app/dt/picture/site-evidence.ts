import { IconComponent } from '../../shared/icon';
import {Component, computed, inject, input} from '@angular/core';
import {RouterLink} from '@angular/router';
import {LabelPipe, XtPipe} from '../api';
import {QueryStatusComponent, View, Workspace} from '../planning/state';
import {PlanTotalsComponent, type PlanTotal} from '../planning/totals';
import {DtPictureService, type PictureRecord} from './service';

/** A separate snapshot of exercise evidence. Never combine it with operational receipts. */
@Component({
  selector:'app-site-evidence',
  imports:[IconComponent,RouterLink,LabelPipe,XtPipe,QueryStatusComponent,PlanTotalsComponent],
  template:`
    <section aria-label="Exercise evidence" class="panel">
      <div class="heading">
        <div>
          <h2>{{journal() ? 'Training exercise' : 'Report quality'}}</h2>
          @if (journal()) {
            <p>The business journal has no live records yet. The site picture below is separate and uses synthetic exercise data.</p>
          } @else {
            <p>Conflicts are linked reports that disagree. Reports without a matching record appear in the queue below.</p>
          }
        </div>
        <button type="button" class="quiet secondary-action" [disabled]="snapshot.busy()" (click)="snapshot.refresh()"><app-icon name="refresh"/>Refresh summary</button>
      </div>
      <app-query-status [view]="snapshot" label="exercise summary"/>
      @if (snapshot.value(); as data) {
        <app-plan-totals [items]="totals()"/>
        <div class="heading">
          <h3>Site picture · {{data.summary.exercise_xt | xt}} UTC</h3>
          <a [routerLink]="ws.link('picture')" [queryParams]="ws.query">View all site records</a>
        </div>
        <ul>
          @for (row of preview(); track row.id) {
            <li>
              <a [routerLink]="ws.link('picture')" [queryParams]="{generation:ws.scope.generation, selected:row.id}">
                {{row.exercise_ref}} · {{row.name}}
              </a>
              <span>{{row.availability | label}}</span>
              <strong [class.attention]="row.has_conflict || row.freshness!=='current'">{{row.has_conflict ? 'Conflicting reports' : (row.freshness | label)}}</strong>
            </li>
          }
        </ul>
        @if(data.rows.total>preview().length){
          <small>Showing {{preview().length}} of {{data.rows.total}} site records from the first page.</small>
        }
      }
    </section>`,
  styles:`
    :host{display:block;min-width:0}
    section{padding:clamp(14px,2vw,24px);container-type:inline-size}
    .heading{display:flex;align-items:center;justify-content:space-between;gap:8px 16px;flex-wrap:wrap}
    h2,h3,p,ul{margin:0}
    h3{font-size:16px}
    p,small{color:var(--muted)}
    p{margin-top:4px}
    app-plan-totals{margin-block:12px 16px}
    ul{list-style:none;padding:0;margin-top:10px}
    li{display:grid;grid-template-columns:minmax(0,2fr) 1fr 1fr;gap:6px 16px;align-items:center;
      border-top:1px solid var(--line);padding:6px 0;overflow-wrap:anywhere;font-size:14px}
    li a{justify-self:start;justify-content:flex-start;text-align:left}
    strong{color:#086450;font-weight:600}
    .attention{color:#885100}
    @container(max-width:580px){
      li{grid-template-columns:1fr 1fr}
      li a{grid-column:1/-1}
    }
  `,
})
export class SiteEvidenceComponent {
  readonly journal=input(false);
  readonly ws=new Workspace();
  private readonly picture=inject(DtPictureService);
  readonly snapshot=new View(()=>this.picture.load({},null),()=>this.ws.scope.generation,true);
  readonly totals=computed<PlanTotal[]>(()=>{
    const s=this.snapshot.value()?.summary;
    if(!s)return [];
    return [
      {label:'Tracked records',count:s.total,icon:'layers'},
      {label:'Available',count:s.counts['known_available']!,icon:'checkCircle',tone:'green'},
      {label:'Stale reports',count:s.freshness['stale']!,icon:'clock',tone:'amber'},
      {label:'Conflicts',count:s.conflicts,icon:'alertCircle',tone:'violet'},
    ];
  });
  readonly preview=computed(()=>{
    const priority=(r:PictureRecord)=>r.has_conflict?2:r.freshness==='current'?0:1;
    return (this.snapshot.value()?.rows.items??[]).slice().sort((a,b)=>priority(b)-priority(a)).slice(0,3);
  });
}
