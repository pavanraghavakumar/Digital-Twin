import { NgTemplateOutlet } from '@angular/common';
import { Component, ElementRef, TemplateRef, afterRenderEffect, computed, contentChild, input, output, signal, viewChild } from '@angular/core';
import { CdkConnectedOverlay, CdkOverlayOrigin, type ConnectedPosition } from '@angular/cdk/overlay';
import { IconComponent } from '../../shared/icon';

export interface PickerSettings<T> {
  noun:string;
  label:string;
  dialog:string;
  region:string;
  placeholder:string;
  limit:number;
  idFor:(row:T)=>string;
  search:(rows:T[],term:string)=>T[];
}

// The owner renders the rows and holds the ordered selection. Filtering only changes visibility.
@Component({
  selector:'app-selection-picker',
  imports:[CdkConnectedOverlay,CdkOverlayOrigin,NgTemplateOutlet,IconComponent],
  styleUrl:'./selection-picker.css',
  template:`
    @let item=settings().noun;
    @let count=selected().length;
    @let total=items().length;
    <div class="picker-label">
      <label [id]="item+'-label'" [for]="'choose-'+item+'s'">{{settings().label}}</label>
      <span class="total" [id]="item+'-total'">{{total}} total</span>
    </div>
    <button #trigger cdkOverlayOrigin #origin="cdkOverlayOrigin" type="button" [id]="'choose-'+item+'s'"
      [disabled]="!total" class="picker-trigger" aria-haspopup="dialog"
      [attr.aria-expanded]="pickerOpen()" [attr.aria-controls]="pickerOpen()?item+'-picker-panel':null"
      [attr.aria-labelledby]="item+'-label '+item+'-count'" [attr.aria-describedby]="item+'-total '+item+'-hint'"
      (click)="pickerOpen()?closePicker():openPicker()" (keydown.arrowdown)="$event.preventDefault();openPicker()">
      <app-icon name="layers"/>
      <span [id]="item+'-count'">{{count ? count+' '+item+(count===1?'':'s')+' selected' : total?'Choose '+item+'s':'No '+item+'s yet'}}</span>
      <app-icon name="up" class="chevron"/>
    </button>
    <p class="soft" [id]="item+'-hint'">{{hint()}}</p>
    @if(total){
      <ng-template cdkConnectedOverlay [cdkConnectedOverlayOrigin]="origin"
        [cdkConnectedOverlayOpen]="pickerOpen()" [cdkConnectedOverlayPositions]="positions"
        [cdkConnectedOverlayWidth]="pickerOpen()?trigger.offsetWidth:0"
        [cdkConnectedOverlayPush]="true" [cdkConnectedOverlayViewportMargin]="10"
        [cdkConnectedOverlayDisableClose]="true" (overlayOutsideClick)="closePicker(false)"
        (overlayKeydown)="pickerKey($event)" (detach)="closePicker(false)">
        <div class="picker-panel" [id]="item+'-picker-panel'" role="dialog" [attr.aria-label]="settings().dialog">
          <div class="picker-search">
            <app-icon name="search"/>
            <input #search type="search" [attr.aria-label]="'Find a '+item" [placeholder]="settings().placeholder"
              autocomplete="off" [value]="term()" (input)="term.set(search.value);choices.scrollTop=0"/>
            @if(term()){
              <button type="button" aria-label="Clear search" (click)="term.set('');search.focus();choices.scrollTop=0"><app-icon name="close"/></button>
            }
          </div>
          <div class="picker-tools">
            <span role="status">{{visible().length}} of {{total}} shown · {{count}} selected</span>
            <button type="button" [attr.aria-pressed]="selectedOnly()" (click)="selectedOnly.set(!selectedOnly());choices.scrollTop=0">Selected only</button>
          </div>
          @if(count>=settings().limit){<p class="limit" role="status">{{settings().limit}} {{item}}s selected. Remove a {{item}} to add another.</p>}
          <div #choices class="picker-choices" role="region" [attr.aria-label]="settings().region"
            tabindex="0" (change)="keepFocus($event)">
            @if(visible().length){
              <ng-container [ngTemplateOutlet]="rows()"/>
            }@else {
              <p class="no-matches">{{selectedOnly() && !count?'No '+item+'s selected. Turn off Selected only to see all '+item+'s.':'No '+item+'s match this search.'}}</p>
            }
          </div>
          <div class="picker-footer">
            <button type="button" class="quiet secondary-action" [disabled]="!count" (click)="clear.emit();selectedOnly.set(false);search.focus()"><app-icon name="close"/>Clear selection</button>
            <button #done type="button" class="primary" (click)="closePicker()">Done</button>
          </div>
        </div>
      </ng-template>
    }`,
})
export class SelectionPickerComponent<T> {
  readonly settings=input.required<PickerSettings<T>>();
  readonly items=input.required<T[]>();
  readonly selected=input.required<string[]>();
  readonly hint=input.required<string>();
  readonly nextControl=input.required<HTMLElement>();
  readonly clear=output<void>();
  readonly rows=contentChild.required<TemplateRef<unknown>>(TemplateRef);
  readonly term=signal('');
  readonly pickerOpen=signal(false);
  readonly selectedOnly=signal(false);
  private readonly search=viewChild<ElementRef<HTMLInputElement>>('search');
  private readonly trigger=viewChild<ElementRef<HTMLButtonElement>>('trigger');
  private readonly overlay=viewChild(CdkConnectedOverlay);
  private readonly done=viewChild<ElementRef<HTMLButtonElement>>('done');
  private readonly choices=viewChild<ElementRef<HTMLElement>>('choices');
  readonly positions:ConnectedPosition[]=[
    {originX:'start',originY:'bottom',overlayX:'start',overlayY:'top',offsetY:6},
    {originX:'start',originY:'top',overlayX:'start',overlayY:'bottom',offsetY:-6},
  ];
  readonly visible=computed(()=>{
    const {search,idFor}=this.settings();
    const rows=search(this.items(),this.term());
    if(!this.selectedOnly())return rows;
    const selected=new Set(this.selected());
    return rows.filter(row=>selected.has(idFor(row)));
  });
  constructor(){
    afterRenderEffect(cleanup=>{
      const search=this.search()?.nativeElement;
      const trigger=this.trigger()?.nativeElement;
      const panel=this.overlay()?.overlayRef;
      if(!search || !trigger || !panel)return;
      search.focus({preventScroll:true});
      // The form can change columns while the panel is open, including on sidebar resize.
      const sizing=new ResizeObserver(()=>{
        if(!panel.hasAttached())return;
        panel.updateSize({width:trigger.offsetWidth});
        panel.updatePosition();
      });
      sizing.observe(trigger);
      cleanup(()=>sizing.disconnect());
    });
  }
  openPicker(){
    if(this.items().length)this.pickerOpen.set(true);
  }
  closePicker(restoreFocus=true){
    this.pickerOpen.set(false);
    this.term.set('');
    this.selectedOnly.set(false);
    if(restoreFocus)this.trigger()?.nativeElement.focus();
  }
  keepFocus(event:Event){
    // Unchecking the focused row in Selected only removes that element from the DOM.
    const row=event.target;
    if(this.selectedOnly() && row instanceof HTMLInputElement && !row.checked && row===row.ownerDocument.activeElement){
      this.search()?.nativeElement.focus({preventScroll:true});
    }
  }
  pickerKey(event:KeyboardEvent){
    const search=this.search()?.nativeElement;
    if(event.key==='Escape'||(event.key==='Tab' && event.shiftKey && event.target===search)){
      event.preventDefault();
      this.closePicker();
    }else if(event.key==='Tab' && !event.shiftKey && event.target===this.done()?.nativeElement){
      event.preventDefault();
      this.closePicker(false);
      this.nextControl().focus();
    }else if(event.key==='ArrowDown' || event.key==='ArrowUp'){
      const inputs=this.choices()?.nativeElement.querySelectorAll<HTMLInputElement>('input:enabled');
      if(!inputs?.length)return;
      const index=Array.from(inputs).findIndex(input=>input===event.target);
      if(index<0 && event.target!==search)return;
      event.preventDefault();
      const next=index+(event.key==='ArrowDown'?1:-1);
      if(next<0)search?.focus();
      else inputs[Math.min(next,inputs.length-1)]?.focus();
    }
  }
}
