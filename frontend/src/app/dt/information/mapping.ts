import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { InvalidPayload } from '../../core/identity';
import type { PlanningMappings, MappingReceipt, Record as Entry } from '../../core/openapi';
import { LabelPipe } from '../api';
import { Action, QueryStatusComponent, SubmitProblemComponent } from '../planning/state';
import { InformationApi, InformationChannel, LiveView, params } from './service';

export function verifiedMappings(data:PlanningMappings,baseline?:string|null,previous?:PlanningMappings|null){
  const now=Date.parse(data.server_at);
  const weight=(value:number)=>Number.isInteger(value) && value>0 && value<=100;
  if(data.baseline_id!==(baseline||null) || !Array.isArray(data.items) || data.items.length>200 ||
      !Array.isArray(data.targets) || !Array.isArray(data.detached) || !Number.isFinite(now) ||
      (previous && (data.seq<previous.seq || (data.seq===previous.seq && now<Date.parse(previous.server_at)))))
    throw new InvalidPayload();
  const targets=new Map(data.targets.map(row=>[row.exercise_ref,row.mapping_seq]));
  const references=new Set(data.detached),records=new Set<string>();
  if(targets.size!==data.targets.length || references.size!==data.detached.length)throw new InvalidPayload();
  for(const item of data.items){
    const field=item.status;
    if(!item.record_id || !item.exercise_ref || !item.source || references.has(item.exercise_ref) ||
       records.has(item.record_id) || !Number.isSafeInteger(item.version) || item.version<1 ||
       !/^[0-9a-f]{64}$/.test(item.fingerprint) || !Number.isSafeInteger(item.mapping_seq) ||
       item.mapping_seq<1 || item.mapping_seq>data.seq || targets.get(item.exercise_ref)!==item.mapping_seq ||
       (!item.blocked && (!field || field.field!=='status' || field.source!==item.source ||
         field.conflict || field.freshness!=='current' || !(Date.parse(field.stale_at)>now) ||
         !weight(field.confidence) || !weight(field.quality) ||
         !['available','limited','unavailable'].includes(String(field.value)))))throw new InvalidPayload();
    references.add(item.exercise_ref);
    records.add(item.record_id);
  }
  return data;
}

export function mappingSnapshot(api:InformationApi,baseline?:string|null,previous?:PlanningMappings|null){
  return api.read<PlanningMappings>('/mappings',params({baseline_id:baseline}))
    .pipe(map(data=>verifiedMappings(data,baseline,previous)));
}

/** Use the same ordered, reconnectable journal stream as Live records. */
export class LiveMappings extends LiveView<PlanningMappings> {
  readonly channel:InformationChannel;
  readonly interrupted=computed(()=>['reconnecting','resync','closed'].includes(this.channel.state()));
  constructor(api:InformationApi,baseline:()=>string|null|undefined){
    super(()=>mappingSnapshot(api,baseline(),this.value()),()=>baseline()||'');
    this.channel=new InformationChannel(api,()=>this.value()?.seq??null,change=>{
      const data=this.value();
      if(change && data && change.topic==='information.reports.received' &&
         Array.isArray(change.record_ids) && !data.items.some(row=>change.record_ids?.includes(row.record_id)))return;
      this.reconcile();
    });
    effect(cleanup=>{
      const data=this.value(),waiting=this.busy(),problem=this.problem();
      untracked(()=>{
        if(waiting)return;
        if(problem){
          if(this.state()==='denied')this.channel.close();
          else if(!problem.fields.length)this.channel.retry();
          return;
        }
        if(!data)return;
        this.channel.start();
        const cutoffs=data.items.flatMap(row=>row.status?.freshness==='current'?[Date.parse(row.status.stale_at)]:[]);
        if(cutoffs.length){
          const ms=Math.min(...cutoffs)-Date.parse(data.server_at);
          const timer=setTimeout(()=>this.reconcile(), Math.max(20,Math.min(2147483000,ms+5)));
          cleanup(()=>clearTimeout(timer));
        }
      });
    });
    api.ws.api.store.accessLost.pipe(takeUntilDestroyed()).subscribe(()=>{
      this.channel.close();
      this.clear();
    });
  }
}

@Component({
  selector:'app-availability-mapping',
  imports:[RouterLink,LabelPipe,QueryStatusComponent,SubmitProblemComponent],
  template:`
    <section class="measure">
      <h3>Plan with this availability</h3>
      <p>Link this source to one exercise record. Planners choose whether to use it when capturing a baseline.</p>
      <app-query-status [view]="links" label="availability links"/>
      @if(links.value();as data){
        @if(current();as link){
          <p>Mapped to <b>{{link.exercise_ref}}</b> from {{link.source}} · Revision {{link.mapping_seq}}</p>
          @if(link.blocked){<p class="warning">{{link.blocked}}</p>}
          <button class="quiet" type="button" [disabled]="!ready()" (click)="save(false)">Remove mapping</button>
        }
        @if(winner();as field){
          @if(!current() || current()?.source!==field.source){
            @if(!record().has_conflict && field.freshness==='current' && field.value!=='unknown' && field.confidence){
              <label>Exercise record
                <select #choice [value]="target()" (change)="target.set(choice.value)" [disabled]="!ready()">
                  <option value="">Select a record</option>
                  @for(t of data.targets;track t.exercise_ref){
                    <option [value]="t.exercise_ref" [disabled]="!!current() && t.exercise_ref!==current()?.exercise_ref">{{t.exercise_ref}} · {{t.name}}</option>
                  }
                </select>
              </label>
              @if(selected();as t){
                <p>{{t.exercise_ref}} · Recorded {{t.availability|label}} → proposed {{field.value}} from {{field.source}}.</p>
                @if(replacing();as prior){<p class="warning">This replaces the link to {{prior.business_key}} from {{prior.source}} for future captures.</p>}
              }
              <button type="button" class="primary" [disabled]="!selected() || !ready()" (click)="save(true)">
                {{replacing()?'Replace availability mapping':'Map availability'}}
              </button>
            } @else {<p class="warning">Resolve disputes or obtain a fresh, supported status before linking.</p>}
          }
        } @else {<p>Report an availability status before linking this record.</p>}
      }
      @if(message()){<p role="status">{{message()}}</p>}
      <app-submit-problem [problem]="action.problem()"/>
      <a [routerLink]="api.ws.link('baselines')" [queryParams]="api.ws.query">Continue to baselines</a>
    </section>`,
  styles:`
    section {display:grid; gap:10px; min-width:0; overflow-wrap:anywhere}
    button,a{justify-self:start}
    select{width:100%;max-width:100%;min-width:0}
    label{min-width:0}
  `,
})
export class AvailabilityMappingComponent {
  readonly api=inject(InformationApi);
  readonly record=input.required<Entry>();
  private readonly identity=computed(()=>this.record().id);
  readonly target=signal('');
  readonly message=signal('');
  readonly action=new Action();
  readonly links=new LiveView(()=>mappingSnapshot(this.api),()=>this.record().id);
  readonly winner=computed(()=>this.record().fields.find(row=>row.field==='status'));
  readonly current=computed(()=>this.links.value()?.items.find(item=>item.record_id===this.record().id));
  readonly selected=computed(()=>this.links.value()?.targets.find(row=>row.exercise_ref===this.target()));
  readonly replacing=computed(()=>this.links.value()?.items.find(row=>row.exercise_ref===this.target()));
  readonly ready=computed(()=>this.api.canManage() && this.links.state()==='ready' && !this.action.busy());
  constructor(){
    effect(()=>{this.identity();this.target.set('');this.message.set('');this.action.problem.set(null);});
    this.api.changes.pipe(takeUntilDestroyed()).subscribe(()=>this.links.reconcile());
  }
  save(enabled:boolean){
    const record=this.record(),link=enabled?this.selected():this.current();
    if(!link || !this.ready())return;
    this.action.run(this.api.write<MappingReceipt>('/mappings',{
      exercise_ref:link.exercise_ref,record_id:record.id,version:record.version,previous_seq:link.mapping_seq,enabled,
    }),()=>{
      if(this.record().id===record.id){
        this.message.set(enabled?'Availability linked. Earlier baselines remain frozen.':'Link removed. Earlier baselines remain frozen.');
        this.target.set('');
      }
      this.api.changed();
    },()=>this.api.changed());
  }
}
