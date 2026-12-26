import { ScrollingModule, CdkVirtualScrollViewport } from '@angular/cdk/scrolling';
import { Component, DestroyRef, effect, inject, input, output, signal, untracked, viewChild } from '@angular/core';
import { Subscription } from 'rxjs';
import { ProblemHandler } from '../../core/api';
import type { ListRecordsResponse } from '../../core/openapi';
import { LabelPipe, Query, ScopedApi, XtPipe } from '../api';
import { PictureRecord, queryFilters } from './service';

/** Keep stable row identifiers and rehydrate only as far as the previous window after a live change. */
@Component({
  selector:'app-virtual-records',imports:[ScrollingModule,LabelPipe,XtPipe],
  template:`
    <div class="range-info">
      <span>{{items().length}} loaded · {{page().total}} matching · {{visible()}} in view</span>
      @if(next()){<button class="quiet" type="button" [disabled]="busy()" (click)="more()">Load more records</button>}
    </div>
    @if(error()){<p role="alert">{{error()}} <button type="button" class="quiet" (click)="retry.emit()">Refresh results</button></p>}
    <cdk-virtual-scroll-viewport class="large-records" role="region" aria-label="Matching records" tabindex="0"
      itemSize="96" (scrolledIndexChange)="near($event)">
      <button type="button" class="virtual-record" *cdkVirtualFor="let r of items();let i=index;trackBy:track"
        [attr.data-record]="r.id" [class.updated]="highlight().has(r.id)" [attr.aria-pressed]="selected()===r.id" (click)="select.emit(r.id)">
        <span><span class="sr-only">Row {{i+1}} of {{page().total}} · </span><b>{{r.exercise_ref}}</b> · {{r.name}}</span>
        <span>{{r.area_name || 'Unspecified'}} · {{r.record_type|label}} · {{r.availability|label}}</span>
        <span>{{r.observed_xt|xt}} · {{r.freshness|label}}{{r.has_conflict?' · Conflict':''}}</span>
      </button>
    </cdk-virtual-scroll-viewport>
    @if(busy()){<p role="status">Loading records…</p>}
  `,
  styles:[`
    :host {display:block;min-width:0;}
    .large-records {height:480px;width:100%;border-block:1px solid var(--line);}
    .range-info {min-height:50px;display:flex;flex-wrap:wrap;justify-content:space-between;padding:8px 14px;align-items:center;color:var(--muted);}
    .virtual-record {height:96px;width:100%;padding:10px 16px;display:grid;gap:4px;text-align:left;justify-content:stretch;
      grid-template-columns:minmax(0,1fr);border-radius:0;border-width:0 0 1px;background:transparent;color:var(--ink);font-size:14px;}
    .virtual-record span {min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;}
    .virtual-record span:last-child {color:var(--muted);}
    .virtual-record:is(:focus,:hover,[aria-pressed=true]) {background:#15374a;}
    .virtual-record b {color:var(--aqua);}
  `],
})
export class VirtualRecordsComponent {
  readonly page=input.required<ListRecordsResponse>();
  readonly filters=input.required<Query>();
  readonly selected=input<string|null>(null);
  readonly highlight=input.required<ReadonlySet<string>>();
  readonly select=output<string>();
  readonly retry=output<void>();
  readonly loaded=output<PictureRecord[]>();
  readonly viewport=viewChild(CdkVirtualScrollViewport);
  readonly items=signal<PictureRecord[]>([]);
  readonly visible=signal(0);
  readonly busy=signal(false);
  readonly error=signal('');
  readonly next=signal<string|null>(null);
  readonly track=(_:number,row:PictureRecord)=>row.id;
  private readonly api=inject(ScopedApi);
  private readonly errors=inject(ProblemHandler);
  private read?:Subscription;
  private prior='';
  private restore=0;
  private keepFocus:string|null=null;
  private frame?:number;
  private key=0;
  constructor(){
    effect(()=>{
      const page=this.page();
      untracked(()=>{
        const fingerprint=JSON.stringify([page.generation,this.filters()]);
        const same=fingerprint===this.prior;
        this.prior=fingerprint;
        this.key++;this.read?.unsubscribe();
        const viewport=this.viewport();
        this.keepFocus=same ? document.activeElement?.getAttribute('data-record')??null:null;
        this.restore=same ? Math.floor((viewport?.measureScrollOffset()??0)/96):0;
        this.restore=Math.min(this.restore,Math.max(0,page.total-1));
        this.items.set(page.items);this.loaded.emit(page.items);
        this.error.set('');this.next.set(page.next_cursor);this.busy.set(false);
        this.resume();
      });
    });
    inject(DestroyRef).onDestroy(()=>{this.read?.unsubscribe();if(this.frame)cancelAnimationFrame(this.frame);});
  }
  private resume(){
    if(this.frame)cancelAnimationFrame(this.frame);
    if(this.restore+6>=this.items().length && this.next()){this.more();return;}
    this.frame=requestAnimationFrame(()=>{
      this.viewport()?.scrollToIndex(this.restore);
      if(this.keepFocus){
        const nodes=this.viewport()?.elementRef.nativeElement.querySelectorAll<HTMLElement>('[data-record]')??[];
        Array.from(nodes).find(e=>e.dataset['record']===this.keepFocus)?.focus({preventScroll:true});
        this.keepFocus=null;
      }
      this.measure(this.restore);
      this.restore=0;
    });
  }
  private measure(index:number){
    this.visible.set(Math.max(0,Math.min(this.items().length-index,Math.ceil((this.viewport()?.getViewportSize()??480)/96))));
  }
  near(index:number){
    this.measure(index);
    if(index+14>=this.items().length&&!this.error())this.more();
  }
  more(){
    const cursor=this.next(),key=this.key;
    if(!cursor || this.busy())return;
    this.busy.set(true);
    const q={...queryFilters(this.filters()),cursor,limit:'100'};
    this.read=this.api.get<ListRecordsResponse>('/records',q).subscribe({
      next:page=>{
        if(key!==this.key)return;
        this.busy.set(false);
        const all=this.items().concat(page.items);
        if(page.committed_seq!==this.page().committed_seq || page.total!==this.page().total ||
          page.next_cursor===cursor || new Set(all.map(r=>r.id)).size!==all.length || !page.items.length) {
          this.error.set('The register changed. Reload before continuing.');return;
        }
        this.items.set(all);this.loaded.emit(all);this.next.set(page.next_cursor);
        if(this.restore>0)this.resume();
      },
      error:(err:unknown)=>{if(key===this.key){this.busy.set(false);this.error.set(this.errors.explain(err).message);}},
    });
  }
}
