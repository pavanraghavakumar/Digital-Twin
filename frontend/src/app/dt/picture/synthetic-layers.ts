import { KeyValuePipe } from '@angular/common';
import { Component, computed, inject, input, signal } from '@angular/core';
import { of } from 'rxjs';
import type { GetRecordResponse, OriginalReport, ProfileMetadata, ReportImport } from '../../core/openapi';
import { ElapsedPipe } from '../../shared/primitives';
import { LabelPipe, XtPipe, part } from '../api';
import { EvidencePanelComponent } from '../fusion/evidence';
import { OriginalReportDialogComponent } from '../fusion/report';
import { Action, QueryStatusComponent, SubmitProblemComponent, View, Workspace, collect } from '../planning/state';

type Report=OriginalReport & {profile:ProfileMetadata};
const names=['land','air','sea','imagery','coverage','communications'] as const;
type Layer=typeof names[number];
const compare=(a:Report,b:Report)=>Date.parse(b.observed_xt)-Date.parse(a.observed_xt) ||
  Date.parse(b.received_xt)-Date.parse(a.received_xt) || (a.source_event_key<b.source_event_key?1:a.source_event_key>b.source_event_key?-1:0);
export function knownAt(rows:OriginalReport[],time:number){
  return rows.filter((r):r is Report=>!!r.profile && Date.parse(r.received_xt)<=time);
}

export function layerClaims(rows:Report[],field:string,interval:number){
  const sources=new Map<string,Report>();
  for(const row of rows.filter(r=>r.values[field]!=null).sort(compare))if(!sources.has(row.source))sources.set(row.source,row);
  const claims=[...sources.values()],first=claims[0];
  if(!first)return null;
  const recent=claims.filter(r=>Date.parse(first.observed_xt)-Date.parse(r.observed_xt)<=interval*60_000);
  return {field,winner:first,conflict:new Set(recent.map(r=>r.values[field])).size>1};
}

/** Only supplied local geometry enters this extent. Visibility never rescales it. */
export function illustration(rows:Report[]){
  const coordinates=rows.flatMap(r=>[...(r.profile.coverage_m??[]),...(r.profile.point_m?[r.profile.point_m]:[])]);
  if(!coordinates.length)return [];
  const xs=coordinates.map(p=>p[0]),ys=coordinates.map(p=>p[1]);
  const x=Math.min(...xs),y=Math.min(...ys);
  const width=Math.max(...xs)-x,height=Math.max(...ys)-y;
  const factor=Math.min(370/(width||1),190/(height||1));
  const xy=(p:readonly number[])=>[200+(p[0]!-x-width/2)*factor,110-(p[1]!-y-height/2)*factor];
  return rows.map(r=>({id:r.id,layer:r.profile.layer,point:r.profile.point_m ? xy(r.profile.point_m):null,
    polygon:r.profile.coverage_m?.map(p=>xy(p).join(',')).join(' ')}));
}

@Component({
  selector:'app-synthetic-layers',
  imports:[LabelPipe,XtPipe,ElapsedPipe,KeyValuePipe,EvidencePanelComponent,QueryStatusComponent,SubmitProblemComponent],
  templateUrl:'./synthetic-layers.html',styleUrl:'./synthetic-layers.css',
})
export class SyntheticLayersComponent {
  readonly ws=new Workspace();
  readonly areaId=input('');
  readonly instant=input(Number.NaN);
  readonly historical=input(false);
  readonly layers=names;
  readonly hidden=signal<Layer[]>([]);
  readonly selected=signal('');
  readonly upload=new Action();
  readonly error=signal('');
  readonly receipt=signal<ReportImport|null>(null);
  readonly feed=new View(()=>this.areaId() ? collect<OriginalReport>(this.ws.api,'/reports',
    {profiles_only:'true',area_id:this.areaId(),limit:'200'}):of([]),()=>this.areaId(),true);
  readonly known=computed(()=>knownAt(this.feed.value()??[],this.instant()));
  readonly graphic=computed(()=>illustration(this.known()));
  readonly visible=computed(()=>this.known().filter(r=>!this.hidden().includes(r.profile.layer)));
  readonly current=computed(()=>this.known().find(r=>r.id===this.selected()));
  readonly subject=new View(()=>{
    const id=this.current()?.entity_id;
    return id?this.ws.api.get<GetRecordResponse>('/records/'+part(id)):of(null);
  },()=>this.current()?.entity_id??'',true);
  readonly history=computed(()=>{
    const selected=this.current();
    return selected?.entity_id ? this.known().filter(r=>r.entity_id===selected.entity_id):selected?[selected]:[];
  });
  readonly claims=computed(()=>{
    const interval=this.subject.value()?.reporting_interval_min;
    if(!interval)return [];
    return ['availability','status_note','area','location'].map(field=>layerClaims(this.history(),field,interval)).filter(Boolean);
  });
  readonly liveDetails=signal(false);
  toggle(layer:Layer){this.hidden.update(hidden=>hidden.includes(layer)?hidden.filter(l=>l!==layer):[...hidden,layer]);}
  age(row:Report){return Math.max(0,this.instant()-Date.parse(row.observed_xt));}
  choose(id:string){this.selected.set(id);this.liveDetails.set(false);}
  openReport(id:string){
    if(this.history().some(r=>r.id===id))this.ws.dialogs.open(OriginalReportDialogComponent,{data:id,maxWidth:'96vw',width:'560px'});
  }
  async load(input:HTMLInputElement){
    const file=input.files?.item(0);
    if(!file || !this.ws.can('dt.report.ingest') || this.historical() || this.upload.busy())return;
    this.error.set('');this.receipt.set(null);
    try{
      if(file.size>1048576 || !file.name.toLowerCase().endsWith('.json'))throw new Error();
      const rows=JSON.parse(await file.text());
      if(!Array.isArray(rows)||!rows.length||rows.length>1000||rows.some(r=>r?.data_origin!=='synthetic'||!r.profile))throw new Error();
      if(this.ws.destroy.destroyed||!this.ws.can('dt.report.ingest')||this.historical())return;
      this.upload.run(this.ws.api.post<ReportImport>('/reports',rows),result=>{this.receipt.set(result);this.feed.refresh();});
    }catch{this.error.set('Select an authored synthetic JSON array of 1–1,000 profile rows, up to 1 MiB.');}
    finally{input.value='';}
  }
}
