import { Component, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { Observable, of } from 'rxjs';
import type { BusinessBatch, BusinessReport, BusinessValues, EditInformationSourceData, EditInformationSourceResponse,
  ListInformationActorsResponse, ListInformationQuarantineResponse, RegisterInformationSourceResponse, Source,
  SourceInput, SubmitInformationReportsResponse } from '../../core/openapi';
import { LabelPipe, part } from '../api';
import { Action, QueryStatusComponent, SubmitProblemComponent, View, atUTC } from '../planning/state';
import { ReportComponent } from './evidence';
import { InformationApi, LiveView, params, statuses } from './service';

type Actor=ListInformationActorsResponse['items'][number];
const freshSource=():SourceInput=>({code:'',name:'',trust:80,interval_minutes:60,adapter:'operator_v1'});
const now=()=>new Date().toISOString().slice(0,19);
const blank=()=>({business_key:'',native_id:'',observed:now(),name:'',area:'',aliases:'',quality:100,
  status:'' as ''|NonNullable<BusinessValues['status']>,corrects_id:'',x_m:null as number|null,
  y_m:null as number|null,capacity:null as number|null,work_minutes:null as number|null});
export function localBatch(text:string,source:Source):BusinessBatch {
  const file=JSON.parse(text);
  if(!source.enabled || source.adapter!=='business_v1' || !source.writable || file?.adapter!=='business_v1' ||
    Object.keys(file).some(k=>!['adapter','reports'].includes(k)) || !Array.isArray(file.reports) ||
    !file.reports.length || file.reports.length>1000 ||
    file.reports.some((r:BusinessReport)=>!r || r.source_id!==source.id))throw new Error('Invalid business batch.');
  return {reports:file.reports};
}

@Component({
  selector:'app-info-intake',imports:[FormsModule,QueryStatusComponent,SubmitProblemComponent,LabelPipe,ReportComponent],
  templateUrl:'./intake.html',
})
export class IntakeComponent {
  readonly api=inject(InformationApi);
  // Closed panels should not rebuild a hidden form and source list on
  // every live event. Keep both mounted after first use to preserve drafts.
  readonly visitedDirectory=signal(false);
  readonly visitedIntake=signal(false);
  readonly statuses=statuses;
  readonly sources=new LiveView(()=>this.api.pages<Source>('/sources'));
  readonly actors=new View(()=>this.api.canManage() ? this.api.pages<Actor>('/actors') : of([]));
  readonly author=signal('');
  readonly source=computed(()=>this.sources.value()?.find(s=>s.id===this.author()));
  readonly historyId=signal('');
  readonly cursor=signal('');
  readonly history=new LiveView(()=>this.historyId() ? this.api.read<ListInformationQuarantineResponse>(
    this.historyId()==='quarantine' ? '/quarantine':'/sources/'+part(this.historyId())+'/history',params({cursor:this.cursor()})):of(null),
    ()=>JSON.stringify([this.historyId(),this.cursor()]));
  readonly registerAction=new Action();
  readonly editAction=new Action();
  readonly receive=new Action();
  readonly message=signal('');
  readonly parseError=signal('');
  readonly editing=signal<Source|null>(null);
  readonly batch=signal<BusinessBatch|null>(null);
  readonly receipt=signal<SubmitInformationReportsResponse|null>(null);
  readonly loading=signal(false);
  private readFile=0;
  private retry?:{signature:string;request:Observable<SubmitInformationReportsResponse>};
  draft=freshSource();
  entry=blank();
  reason='';
  constructor(){
    this.api.changes.pipe(takeUntilDestroyed()).subscribe(event=>{
      if(!event || event.topic.startsWith('information.source.')){
        const directory=event?.sources?.items;
        const previous=this.sources.value();
        // Reject an older directory if a concurrent HTTP read already saw
        // a later version. A source may be disabled, but never disappears.
        if(directory && previous && this.sources.state()==='ready' &&
           previous.length<=directory.length &&
           previous.every(old=>directory.some(s=>s.id===old.id && s.version>=old.version)) &&
           directory.every(s=>!s.writable || (this.api.canWrite() && s.actor_id===this.api.ws.api.store.session()?.actor))){
          this.sources.load(of(directory));
        }else this.sources.reconcile();
      }
      if(this.historyId() && (!event || event.topic==='information.reports.received' ||
        (event.topic!=='freshness' && (this.cursor()||this.history.value()?.next_cursor)))){
        if(this.cursor())this.cursor.set('');
        else this.history.reconcile();
      }
    });
  }
  register() {
    if(!this.api.canManage() || this.registerAction.busy())return;
    const original=JSON.stringify(this.draft);
    const body={...this.draft};
    if(body.adapter==='operator_v1')delete body.actor_id;
    this.registerAction.run(this.api.write<RegisterInformationSourceResponse>('/sources',body),source=>{
      this.message.set('Registered '+source.code+' · Source ID '+source.id);
      if(JSON.stringify(this.draft)===original)this.draft=freshSource();
      this.api.changed();
    });
  }
  update(s:Source){
    if(!this.api.canManage() || this.reason.trim().length<5 || this.editAction.busy())return;
    const body:EditInformationSourceData['body']={enabled:!s.enabled,reason:this.reason.trim()};
    this.editAction.run(this.api.write<EditInformationSourceResponse>('/sources/'+part(s.id),body,s.version,'PATCH'),result=>{
      if(this.editing()===s && this.reason.trim()===body.reason){this.editing.set(null);this.reason='';}
      this.message.set(result.code+(result.enabled?' enabled.':' disabled. No further submissions will be accepted.'));
      this.api.changed();
    },()=>{if(this.editing()!==s)this.editAction.problem.set(null);this.sources.reconcile();});
  }
  show(id:string){this.cursor.set('');this.historyId.set(id);}
  choose(id:string){
    this.retry=undefined;
    this.readFile++;this.loading.set(false);this.parseError.set('');this.batch.set(null);this.receipt.set(null);
    this.receive.problem.set(null);this.author.set(id);
  }
  async load(input:HTMLInputElement){
    const file=input.files?.item(0),s=this.source(),token=++this.readFile;
    this.parseError.set('');this.batch.set(null);this.loading.set(false);
    if(!file || !s)return;
    this.loading.set(true);
    try{
      if(file.size>1048576 || !file.name.toLowerCase().endsWith('.json'))throw new Error('Invalid file.');
      const text=await file.text();
      if(token!==this.readFile || !this.api.active())return;
      const source=this.source();
      if(!source?.writable || source.id!==s.id || source.version!==s.version){
        this.parseError.set('Source access changed. Select an authorised source and choose the file again.');return;
      }
      this.batch.set(localBatch(text,source));
    } catch {
      if(token===this.readFile)this.parseError.set('Choose a local business_v1 JSON file up to 1 MiB with 1–1,000 reports for this exact source.');
    } finally {if(token===this.readFile)this.loading.set(false);}
  }
  private manual(s:Source):BusinessBatch|null {
    const d=this.entry,observed=atUTC(d.observed);
    if(!observed)return null;
    const values:BusinessValues={};
    if(d.status)values.status=d.status;
    if(d.name.trim())values.name=d.name.trim();
    if(d.area.trim())values.area=d.area.trim();
    for(const field of ['x_m','y_m','capacity','work_minutes'] as const)if(d[field]!=null)values[field]=d[field];
    if(!Object.keys(values).length || ((d.x_m==null)!==(d.y_m==null)) || (d.x_m!=null && !values.area))return null;
    return {reports:[{business_key:d.business_key.trim(),native_id:d.native_id.trim(),source_id:s.id,quality:d.quality,
      observed_at:observed,aliases:d.aliases.split(',').map(a=>a.trim()).filter(Boolean),
      ...(d.corrects_id.trim()?{corrects_id:d.corrects_id.trim()}:{}),values}]};
  }
  submit(s:Source){
    const source=this.source();
    if(this.receive.busy() || this.loading() || !this.api.canWrite() || !s.writable || !source?.writable ||
      !source.enabled || s.id!==source.id || s.version!==source.version)return;
    this.parseError.set('');this.receipt.set(null);
    const body=s.adapter==='operator_v1'?this.manual(s):this.batch();
    if(!body){this.parseError.set('Supply an observation time and one or more business fields. A local point needs an area and both coordinates.');return;}
    // Reuse the request (and its idempotency key) after a lost response.
    // Changed input or a new source revision always represents a new operation.
    const signature=JSON.stringify([s.version,body]);
    if(this.retry?.signature!==signature)this.retry={signature,
      request:this.api.write<SubmitInformationReportsResponse>('/reports',body,s.version)};
    const original=JSON.stringify(this.entry);
    this.receive.run(this.retry.request,result=>{
      this.retry=undefined;
      if(this.author()===s.id){
        this.receipt.set(result);
        if(s.adapter==='operator_v1' && JSON.stringify(this.entry)===original)this.entry=blank();
        if(this.batch()===body)this.batch.set(null);
      }
      this.api.changed();
    },problem=>{if(problem.version!=null)this.sources.refresh();});
  }
  stamp(){this.entry.observed=now();}
}
