import { Component, DestroyRef, ElementRef, computed, effect, inject, input, output, signal, untracked, viewChild } from '@angular/core';
import { MatDialog, MatDialogRef } from '@angular/material/dialog';
import { map } from 'rxjs';
import { ProblemHandler, Snapshot } from '../../core/api';
import { InvalidPayload } from '../../core/identity';
import type { ListPictureChangesResponse } from '../../core/openapi';
import { DtStreamService } from '../../core/stream';
import { ProblemPanelComponent } from '../../shared/primitives';
import { ScopedApi, XtPipe } from '../api';
import { OriginalReportDialogComponent } from '../fusion/report';

type AreaChange = ListPictureChangesResponse['items'][number];

export function positionChange(row:AreaChange) {
  const point=(p?:number[]|null)=>p?.length?'('+p.join(', ')+') m':'';
  const prior=point(row.previous_point_m);
  const next=point(row.replacement_point_m);
  switch(row.position_action){
    case 'cleared': return 'Position cleared'+(prior?' · was '+prior:'');
    case 'retained': return 'Position retained'+(prior?' · '+prior:'');
    case 'replaced': return 'Position replaced'+(prior?' · '+prior:'')+(next?' → '+next:'');
    case 'absent': return 'No recorded position';
    default: return 'Position change unknown';
  }
}

@Component({
  selector:'app-area-changes',
  imports:[XtPipe,ProblemPanelComponent],
  template:`
    <details class="panel" #panel (toggle)="opened.set(panel.open)">
      <summary>Area changes</summary>
      @if(opened() && allowed()){
        <section aria-label="Area changes">
          <div class="intro-line">
            <p #lead tabindex="-1" class="muted">All exercise records · latest receipts first · exercise time</p>
            <button type="button" class="quiet" [disabled]="page.busy()" (click)="move(null)">Latest changes</button>
          </div>
          <p role="status" class="muted">
            @if(page.busy()){Loading area changes…}
            @else if(page.value();as data){
              @if(returned()){New activity. Showing the latest changes. }
              @if(data.total){Showing {{offset()+1}}–{{offset()+data.items.length}} of {{data.total}} area changes}
              @else{No area changes have been recorded.}
            }
          </p>
          @if(page.problem();as problem){
            <app-problem-panel [problem]="problem" [stale]="page.state()==='stale'"/>
            <button type="button" class="quiet" (click)="retry()">Retry area changes</button>
          }
          @if(page.value();as data){
            @for(row of data.items;track row.id){
              <article>
                <div>
                  <strong>{{recordName(row)}}</strong>
                  <p>{{row.old_value || 'Unspecified'}} → {{row.new_value || 'Unspecified'}}</p>
                  <span [class.warning]="!row.applied_to_current">{{row.applied_to_current?'Applied at receipt':'History only · current area unchanged'}}</span>
                </div>
                <div class="muted">
                  <p>Observed {{row.observed_xt | xt:true}} · received {{row.received_xt | xt:true}}</p>
                  <p>{{row.source || 'Unknown source'}} · {{position(row)}}</p>
                </div>
                <div class="commands">
                  <button type="button" class="quiet" (click)="select.emit(row.entity_id)">View record</button>
                  <button type="button" class="quiet" (click)="report(row.cause_report_id)">Original report</button>
                </div>
              </article>
            }
            @if(data.next_cursor && !page.problem()){
              <button type="button" class="quiet" [disabled]="page.busy()" (click)="move(data.next_cursor)">Older changes</button>
            }
          }
        </section>
      }
    </details>`,
  styles:`
    :host {display:block;margin-block:12px;min-width:0;}
    summary {padding:12px 18px;color:var(--blue);font-weight:600;cursor:pointer;min-height:44px;}
    summary:focus-visible {outline-offset:-4px;}
    section {padding:0 18px 14px;overflow-wrap:anywhere;}
    .intro-line,.commands {display:flex;gap:4px 10px;align-items:center;flex-wrap:wrap;}
    .intro-line {justify-content:space-between;}
    article {display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.25fr) auto;gap:6px 18px;
      align-items:center;border-top:1px solid var(--line);padding-block:12px;margin-top:5px;}
    article span {font-size:13px;}
    article span:not(.warning) {color:var(--aqua);}
    .commands button {padding-inline:8px;}
    @media(max-width:1080px){article{grid-template-columns:minmax(0,1fr) minmax(0,1fr)}.commands{grid-column:1/-1}}
    @media(max-width:759px){article{grid-template-columns:minmax(0,1fr)}button{min-height:44px}section{padding-inline:14px}}
  `,
})
export class AreaChangesComponent {
  readonly generation=input.required<string>();
  readonly select=output<string>();
  readonly opened=signal(false);
  readonly page=new Snapshot<ListPictureChangesResponse>(inject(ProblemHandler));
  readonly offset=signal(0);
  readonly returned=signal(false);
  readonly position=positionChange;
  recordName(row:AreaChange){
    return (row.exercise_ref || row.entity_id)+(row.name?' · '+row.name:'');
  }
  private readonly stream=inject(DtStreamService);
  private readonly api=inject(ScopedApi);
  private readonly owner=this.api.store.revision;
  private readonly dialogs=inject(MatDialog);
  private readonly lead=viewChild<ElementRef<HTMLElement>>('lead');
  private dialog?:MatDialogRef<OriginalReportDialogComponent>;
  private cursor:string|null=null;
  readonly allowed=computed(()=>this.api.store.scope()?.generation===this.generation() &&
    this.api.store.revision===this.owner && this.api.allows('dt.exercise.read') && !this.api.store.session()?.forced);

  constructor(){
    effect(()=>{
      if(!this.opened() || !this.allowed()){
        untracked(()=>this.clear());
        return;
      }
      this.stream.changed();
      // The server binds cursors to the committed sequence. A new event invalidates older pages.
      untracked(()=>this.load(null,!!this.cursor));
    });
    inject(DestroyRef).onDestroy(()=>this.clear());
  }
  private clear(){
    this.page.clear();
    this.cursor=null;
    this.offset.set(0);
    this.returned.set(false);
    this.dialog?.close();
    this.dialog=undefined;
  }
  private load(cursor:string|null,returned=false){
    if(!this.opened() || !this.allowed())return;
    if(cursor!==this.cursor){
      this.offset.set(cursor?this.offset()+(this.page.value()?.items.length??0):0);
      this.cursor=cursor;
      this.page.clear();
    }
    this.returned.set(returned);
    this.page.load(this.api.get<ListPictureChangesResponse>('/changes',{
      field:'area',limit:'6',...(cursor?{cursor}:{}),
    }).pipe(map(data=>{
      if(!Array.isArray(data.items) || data.items.some(row=>row.field_code!=='area' ||
        row.exercise_id!==data.generation || !row.entity_id || !row.cause_report_id))throw new InvalidPayload();
      return data;
    })));
  }
  move(cursor:string|null){
    this.lead()?.nativeElement.focus();
    this.load(cursor);
  }
  retry(){this.move(this.cursor);}
  report(id:string){
    if(this.allowed() && this.opened())this.dialog=this.dialogs.open(OriginalReportDialogComponent,
      {data:id,width:'42rem',maxWidth:'96vw',restoreFocus:true});
  }
}
