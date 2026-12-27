import { DatePipe, NgTemplateOutlet } from '@angular/common';
import { CdkVirtualScrollViewport, ScrollingModule } from '@angular/cdk/scrolling';
import { ChangeDetectorRef, Component, ElementRef, ViewEncapsulation, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { map, of } from 'rxjs';
import { InvalidPayload } from '../../core/identity';
import type { GetInformationSnapshotResponse, Record as Entry } from '../../core/openapi';
import { LabelPipe, Query } from '../api';
import { QueryStatusComponent, View } from '../planning/state';
import { EvidenceComponent } from './evidence';
import { IntakeComponent } from './intake';
import { InformationApi, InformationChannel, params, statuses } from './service';

export function verifiedSnapshot(data:GetInformationSnapshotResponse,replay:number|null){
  if(data.replay!==(replay!==null) || data.as_of_seq!==(replay??data.seq) || data.as_of_seq>data.seq ||
    !Number.isFinite(Date.parse(data.as_of_at)) || !Array.isArray(data.items) || !Array.isArray(data.areas) ||
    !Number.isSafeInteger(data.total) || data.total<data.items.length || !data.counts ||
    (data.next_transition_at!=null && !Number.isFinite(Date.parse(data.next_transition_at))) ||
    data.items.some(r=>!r?.id || !r.business_key || !statuses.includes(r.status) ||
      !Number.isSafeInteger(r.seq) || r.seq<0 || r.seq>data.as_of_seq) ||
    new Set(data.items.map(r=>r.id)).size!==data.items.length)throw new InvalidPayload();
  return data;
}

export function project(items:Entry[],area:string) {
  const located=items.filter(r=>r.x_m!=null && r.y_m!=null && r.area===area);
  if (!located.length)return [];
  const xs=located.map(r=>r.x_m!), ys=located.map(r=>r.y_m!);
  const x=Math.min(...xs),y=Math.min(...ys);
  const w=Math.max(...xs)-x,h=Math.max(...ys)-y;
  const scale=Math.min(88/(w||1),76/(h||1));
  return located.map(row=>({row,left:50+(row.x_m!-x-w/2)*scale,top:50-(row.y_m!-y-h/2)*scale}));
}

@Component({
  selector:'app-information',providers:[InformationApi],
  imports:[FormsModule,DatePipe,NgTemplateOutlet,RouterLink,ScrollingModule,LabelPipe,QueryStatusComponent,EvidenceComponent,IntakeComponent],
  templateUrl:'./information.html',styleUrls:['../planning/planning.css','./information.css'],
  encapsulation:ViewEncapsulation.None,host:{class:'planning information'},
})
export class InformationPageComponent {
  readonly api=inject(InformationApi);
  private readonly detector=inject(ChangeDetectorRef);
  readonly statuses=statuses;
  readonly filter=signal<Query>({});
  readonly cursor=signal('');
  readonly replay=signal<number|null>(null);
  readonly selected=signal('');
  readonly area=signal('');
  readonly viewport=viewChild(CdkVirtualScrollViewport);
  readonly compactList=viewChild<ElementRef<HTMLElement>>('compactList');
  readonly inlineLimit=25;
  readonly rowHeight=72;
  readonly pages:string[]=[];
  readonly query=computed(()=>params({...this.filter(),cursor:this.cursor(),limit:200,as_of_seq:this.replay()}));
  readonly view=new View(()=>{
    const replay=this.replay();
    return this.api.read<GetInformationSnapshotResponse>('/snapshot',this.query()).pipe(map(data=>verifiedSnapshot(data,replay)));
  },
    ()=>JSON.stringify(this.query()));
  readonly channel=new InformationChannel(this.api,()=>this.replay()===null ? this.view.value()?.seq??null : null,event=>{
    this.api.changed(event);
    // The live stream is external to Angular. Render a complete, accepted
    // compact projection in this event turn, before the browser's next frame.
    // Identity is checked after all subscribers (including evidence) ran.
    // Filters, pagination, replay and invalid packets keep their normal GET path.
    if(event?.snapshot && event.snapshot===this.view.value() && this.replay()===null &&
        !this.api.ws.destroy.destroyed && this.api.active())this.detector.detectChanges();
  });
  readonly rows=computed(()=>this.view.value()?.items??[]);
  readonly selectedRow=computed(()=>this.rows().find(r=>r.id===this.selected()));
  readonly areas=computed(()=>[...new Set(this.rows().filter(r=>r.x_m!=null && r.y_m!=null).map(r=>r.area))]);
  readonly mapArea=computed(()=>{
    const preferred=this.area()||this.selectedRow()?.area||'';
    return this.areas().includes(preferred)?preferred:this.areas()[0]??'';
  });
  readonly points=computed(()=>project(this.rows(),this.mapArea()));
  readonly track=(_:number,row:Entry)=>row.id;
  search='';match='prefix';status='';freshness='';conflict='';areaFilter='';
  sequence:number|null=null;
  readonly notice=signal('');
  private pending=false;
  private freshnessTimer?:ReturnType<typeof setTimeout>;

  constructor() {
    effect(()=>{
      const snapshot=this.view.value(), waiting=this.view.busy(), replay=this.replay(),problem=this.view.problem();
      untracked(()=>{
        clearTimeout(this.freshnessTimer);
        if(replay!==null){this.channel.close('replay');return;}
        if(waiting)return;
        if(problem){
          this.pending=false;
          if(this.view.state()==='denied')this.channel.close();
          else if(!problem.fields.length)this.channel.retry();
          return;
        }
        if(this.pending){this.pending=false;this.refresh();return;}
        if(!snapshot)return;
        this.channel.start();
        if(snapshot.next_transition_at) {
          const ms=Date.parse(snapshot.next_transition_at)-Date.parse(snapshot.server_at);
          this.freshnessTimer=setTimeout(()=>this.api.changed(), Math.max(20,Math.min(2147483000,ms+5)));
        }
      });
    });
    this.api.changes.pipe(takeUntilDestroyed()).subscribe(event=>{
      if(this.replay()!==null)return;
      const snapshot=event?.snapshot, previous=this.view.value();
      if(event && previous && !previous.replay && event.seq<previous.seq)return;
      if(snapshot && previous && !previous.replay && !this.cursor() && !Object.keys(this.filter()).length &&
          !snapshot.next_cursor && Array.isArray(snapshot.items) && snapshot.items.length===snapshot.total && snapshot.total<=this.inlineLimit){
        try{verifiedSnapshot(snapshot,null);}catch{this.refresh();return;}
        if(snapshot.seq===previous.seq && Date.parse(snapshot.as_of_at)<Date.parse(previous.as_of_at))return;
        // A complete projection supersedes even an in-flight GET. Snapshot.load
        // cancels the older subscription so its late response cannot roll us back.
        this.pending=false;
        this.view.load(of(snapshot));
      } else this.refresh();
    });
    this.api.ws.api.store.accessLost.pipe(takeUntilDestroyed()).subscribe(()=>{
      this.channel.close();clearTimeout(this.freshnessTimer);
      this.pending=false;this.selected.set('');this.view.clear();
    });
    this.api.ws.destroy.onDestroy(()=>clearTimeout(this.freshnessTimer));
  }
  refresh(){
    if(this.cursor() && this.replay()===null) {
      this.notice.set('The live list changed. Showing the first page with your filters and selection preserved.');
      this.first();
    } else if(this.view.busy())this.pending=true;
    else this.view.refresh();
  }
  private scrollToRow(index:number){
    const list=this.compactList();
    if(list)list.nativeElement.scrollTop=index*this.rowHeight;
    else this.viewport()?.scrollToIndex(index);
  }
  first(){this.pages.length=0;this.cursor.set('');this.scrollToRow(0);}
  page(cursor:string|null){
    if(cursor)this.pages.push(this.cursor());
    this.cursor.set(cursor || this.pages.pop() || '');
    this.scrollToRow(0);
  }
  apply(){
    this.first();this.notice.set('');
    this.filter.set(params({[this.match]:this.search.trim(),area:this.areaFilter.trim(),status:this.status,
      freshness:this.freshness,has_conflict:this.conflict}));
  }
  reset(){
    this.search=this.status=this.areaFilter=this.freshness=this.conflict='';
    this.match='prefix';this.apply();
  }
  choose(r:Entry,viaMap=false){
    this.selected.set(r.id);
    this.area.set('');
    if(viaMap)this.scrollToRow(this.rows().indexOf(r));
  }
  review(seq:number|null){
    if(seq!==null && (!Number.isSafeInteger(seq)||seq<0||seq>(this.view.value()?.seq??-1)))return;
    if(seq!==null)this.channel.close('replay');
    this.first();
    this.sequence=seq;
    this.pending=false;
    this.replay.set(seq);
    this.selected.set('');
    this.area.set('');
    this.notice.set('');
  }
}
