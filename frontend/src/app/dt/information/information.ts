import { DatePipe } from '@angular/common';
import { CdkVirtualScrollViewport, ScrollingModule } from '@angular/cdk/scrolling';
import { Component, ViewEncapsulation, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import type { GetInformationSnapshotResponse, Record as Entry } from '../../core/openapi';
import { LabelPipe, Query } from '../api';
import { QueryStatusComponent, View } from '../planning/state';
import { EvidenceComponent } from './evidence';
import { IntakeComponent } from './intake';
import { InformationApi, InformationChannel, params, statuses } from './service';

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
  imports:[FormsModule,DatePipe,RouterLink,ScrollingModule,LabelPipe,QueryStatusComponent,EvidenceComponent,IntakeComponent],
  templateUrl:'./information.html',styleUrls:['../planning/planning.css','./information.css'],
  encapsulation:ViewEncapsulation.None,host:{class:'planning information'},
})
export class InformationPageComponent {
  readonly api=inject(InformationApi);
  readonly statuses=statuses;
  readonly filter=signal<Query>({});
  readonly cursor=signal('');
  readonly replay=signal<number|null>(null);
  readonly selected=signal('');
  readonly area=signal('');
  readonly viewport=viewChild(CdkVirtualScrollViewport);
  readonly pages:string[]=[];
  readonly query=computed(()=>params({...this.filter(),cursor:this.cursor(),limit:200,as_of_seq:this.replay()}));
  readonly view=new View(()=>this.api.read<GetInformationSnapshotResponse>('/snapshot',this.query()),
    ()=>JSON.stringify(this.query()));
  readonly channel=new InformationChannel(this.api,()=>this.replay()===null ? this.view.value()?.seq??null : null,event=>this.api.changed(event));
  readonly rows=computed(()=>this.view.value()?.items??[]);
  readonly areas=computed(()=>[...new Set(this.rows().filter(r=>r.x_m!=null && r.y_m!=null).map(r=>r.area))]);
  readonly mapArea=computed(()=>this.areas().includes(this.area()) ? this.area():this.areas()[0]??'');
  readonly points=computed(()=>project(this.rows(),this.mapArea()));
  readonly track=(_:number,row:Entry)=>row.id;
  search='';match='prefix';status='';freshness='';conflict='';areaFilter='';
  sequence:number|null=null;
  readonly notice=signal('');
  private pending=false;
  private freshnessTimer?:ReturnType<typeof setTimeout>;

  constructor() {
    effect(()=>{
      const snapshot=this.view.value(), waiting=this.view.busy(), replay=this.replay();
      untracked(()=>{
        clearTimeout(this.freshnessTimer);
        if(replay!==null){this.channel.close('replay');return;}
        if(waiting)return;
        if(this.pending){this.pending=false;this.refresh();return;}
        if(!snapshot || this.view.problem())return;
        this.channel.start();
        if(snapshot.next_transition_at) {
          const ms=Date.parse(snapshot.next_transition_at)-Date.parse(snapshot.server_at);
          this.freshnessTimer=setTimeout(()=>this.api.changed(), Math.max(20,Math.min(2147483000,ms+5)));
        }
      });
    });
    effect(()=>{if(this.api.refresh() && this.replay()===null)untracked(()=>{
      const event=this.api.last, snapshot=event?.snapshot, previous=this.view.value();
      if(event && snapshot && previous && !this.view.busy() && !this.cursor() && !Object.keys(this.filter()).length &&
          !snapshot.replay && snapshot.seq===event.seq && snapshot.as_of_seq===event.seq && snapshot.seq>=previous.seq &&
          !snapshot.next_cursor && Array.isArray(snapshot.items) && snapshot.items.length===snapshot.total && snapshot.total<=25){
        this.view.value.set(snapshot);
        this.view.checked.set(new Date());
        this.view.problem.set(null);
        this.view.state.set('ready');
      } else this.refresh();
    });});
    this.api.ws.destroy.onDestroy(()=>clearTimeout(this.freshnessTimer));
  }
  refresh(){
    if(this.cursor() && this.replay()===null) {
      this.notice.set('The live list changed. Showing the first page with your filters and selection preserved.');
      this.first();
    } else if(this.view.busy())this.pending=true;
    else this.view.refresh();
  }
  first(){this.pages.length=0;this.cursor.set('');this.viewport()?.scrollToIndex(0);}
  page(cursor:string|null){
    if(cursor)this.pages.push(this.cursor());
    this.cursor.set(cursor || this.pages.pop() || '');
    this.viewport()?.scrollToIndex(0);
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
    this.area.set(r.area);
    if(viaMap)this.viewport()?.scrollToIndex(this.rows().indexOf(r));
  }
  review(seq:number|null){
    this.first();
    this.sequence=seq;
    this.pending=false;
    this.replay.set(seq);
    this.selected.set('');
    this.notice.set('');
  }
}
