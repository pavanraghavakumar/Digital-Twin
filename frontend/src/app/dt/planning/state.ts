import { Component, DestroyRef, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { AbstractControl } from '@angular/forms';
import { MatDialog } from '@angular/material/dialog';
import { Router } from '@angular/router';
import { EMPTY, Observable, expand, map, reduce } from 'rxjs';
import { Problem, ProblemHandler, Snapshot } from '../../core/api';
import { InvalidPayload } from '../../core/identity';
import { DtStreamService } from '../../core/stream';
import { LoadStatusComponent } from '../../admin/results';
import { confirmTarget, type ReviewSummary } from '../../shared/confirm';
import { ProblemPanelComponent } from '../../shared/primitives';
import { Query, ScopedApi } from '../api';

type Page<T>={items:T[];total:number;next_cursor:string|null;generation:string;data_origin?:string};
export function collect<T>(api:ScopedApi,path:string,query:Query={}) {
  const cursors=new Set<string>();
  const read=(cursor?:string)=>api.get<Page<T>>(path,{...query,...(cursor ? {cursor}: {})});
  return read().pipe(expand(page=>{
    if (!page.next_cursor) return EMPTY;
    if (cursors.has(page.next_cursor)) throw new InvalidPayload();
    cursors.add(page.next_cursor);
    return read(page.next_cursor);
  }),map(page=>page.items),reduce((all,items)=>all.concat(items),[] as T[]));
}

export function exact<T extends {id:string}>(id:string) {
  return map((value:T)=>{if (value.id!==id) throw new InvalidPayload(); return value;});
}

/** Cancel obsolete requests. On a different route, clear the last value before issuing a new read. */
export class View<T> extends Snapshot<T> {
  private readonly stream=inject(DtStreamService,{optional:true});
  private key?:string;
  constructor(private request:()=>Observable<T>, identity:()=>string=()=>'', live:boolean|'explicit-retry'=false) {
    super(inject(ProblemHandler));
    const key=computed(identity);
    effect(()=>{
      const id=key();
      if (live) this.stream?.changed();
      untracked(()=>{
        if (id!==this.key) {this.clear();this.key=id;}
        // Leave a failed first read under the user's control. Removing Retry
        // between focus and Enter loses the action. Stale data, permission
        // changes and new route identities still follow the normal refresh.
        if (live!=='explicit-retry' || this.state()!=='error') this.refresh();
      });
    });
    inject(DestroyRef).onDestroy(()=>this.clear());
  }
  refresh() {this.load(this.request());}
}

// Simulation inputs use "record field = enum". Preserve all other evidence verbatim.
export function formatAssumption(text:string):string {
  return text.replace(/^(\S+ availability = )known_(available|limited|unavailable)$/, '$1Known $2');
}

@Component({
  selector:'app-query-status',imports:[LoadStatusComponent],
  template:`<app-load-status [state]="view()" [label]="label()" [stamp]="stamp()"/>
    @if(view().problem()){<button type="button" class="quiet" (click)="view().refresh()">Retry {{label()}}</button>}`,
})
export class QueryStatusComponent {
  readonly stamp=input('Last verified');
  readonly view=input.required<Pick<View<unknown>,'refresh'|'checked'|'state'|'problem'|'busy'>>();
  readonly label=input('request');
}

@Component({
  selector:'app-submit-problem',imports:[ProblemPanelComponent],
  template:`@if(problem();as p) {
    <app-problem-panel [problem]="p"/>
    @for(field of p.fields;track $index){<div class="field-error">{{field.field}} · {{field.message}}</div>}
    @if(p.version!=null){<p>Current version {{p.version}}. Your changes are still here.</p>}
  }`,
})
export class SubmitProblemComponent {readonly problem=input.required<Problem|null>();}

export class Action {
  readonly busy=signal(false);
  readonly problem=signal<Problem|null>(null);
  readonly destroy=inject(DestroyRef);
  readonly errors=inject(ProblemHandler);
  run<T>(request:Observable<T>,done:(result:T)=>void,failed?:(problem:Problem)=>void){
    if (this.busy()) return;
    this.problem.set(null);
    this.busy.set(true);
    request.pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next:result=>{this.busy.set(false);done(result);},
      error:(error:unknown)=>{
        this.busy.set(false);
        const problem=this.errors.explain(error);
        this.problem.set(problem);
        failed?.(problem);
      },
    });
  }
}

export class Workspace {
  readonly api=inject(ScopedApi);
  readonly router=inject(Router);
  readonly dialogs=inject(MatDialog);
  readonly destroy=inject(DestroyRef);
  readonly scope=this.api.current();
  private owner=this.api.store.revision;
  readonly prefix=['/dt/exercises',this.scope.exercise];
  readonly query={generation:this.scope.generation};
  link(...parts:string[]){return [...this.prefix,...parts];}
  go(parts:string[],params:Query={}) {
    if(this.api.store.revision===this.owner)
      void this.router.navigate(this.link(...parts),{queryParams:{...this.query,...params}});
  }
  can(permission:string) {
    return this.api.store.revision===this.owner && this.api.allows(permission) && !this.api.store.session()?.forced;
  }
  confirm(title:string,detail:string|ReviewSummary,action:string,valid:()=>boolean,accept:()=>void,invalidated?:()=>void){
    const current=computed(valid);
    confirmTarget(this.dialogs,{title,detail,action,current}).pipe(takeUntilDestroyed(this.destroy))
      .subscribe(ok=>{
        if(!ok)return;
        if(this.owner===this.api.store.revision && valid())accept();
        else invalidated?.();
      });
  }
  /** This memory belongs to the authorised user + content generation. Never use browser storage. */
  draft(name:string,form:AbstractControl,version=1) {
    const {exercise,generation}=this.scope;
    const key=JSON.stringify(['plan',exercise,generation,name]);
    const note=this.api.store.recall(key);
    if(note && note.version===version) {
      form.patchValue(JSON.parse(note.text),{emitEvent:false});
      form.markAsDirty();
    }
    form.valueChanges.pipe(takeUntilDestroyed(this.destroy)).subscribe(()=>{
      if (this.owner===this.api.store.revision)
        this.api.store.remember({key,exercise,generation,version,text:JSON.stringify(form.getRawValue())});
    });
    return ()=>{if(this.api.store.revision===this.owner)this.api.store.forget(key);};
  }
}

export function toggle(items:string[],id:string) {
  return items.includes(id) ? items.filter(item=>item!==id) : [...items,id];
}
export function wallInput(iso:string) {return new Date(iso).toISOString().slice(0,16);}
export function atUTC(text:string) {
  const instant=Date.parse(text+'Z');
  return Number.isFinite(instant) ? new Date(instant).toISOString() : null;
}
export function duration(a:string,b:string) {return (Date.parse(b)-Date.parse(a))/60_000;}
/** Time inside the exercise, including any waits. Never use wall time or a deadline as the start. */
export function exerciseElapsed(start?:string|null,finish?:string|null){
  if(!start || !finish)return '';
  const ms=Date.parse(finish)-Date.parse(start);
  if(!Number.isFinite(ms) || ms<0)return '';
  const minutes=Math.floor(ms/60000),seconds=(ms%60000)/1000;
  return seconds?(minutes?minutes+' min ':'')+seconds+' s':minutes+' min';
}
export function timeChange(minutes:number|null|undefined) {
  if(minutes==null)return 'No comparable finish';
  if(!minutes)return 'Same finish';
  return Math.abs(minutes)+' min '+(minutes<0?'earlier':'later');
}
export function effortChange(minutes:number|null|undefined) {
  if(minutes==null)return 'No comparable effort';
  if(!minutes)return 'Same effort';
  return Math.abs(minutes)+(minutes>0?' extra':' fewer')+' staff-minutes';
}
export function margin(finish:string|null,deadline:string) {
  if (!finish) return 'No finish';
  const minutes=duration(finish,deadline);
  return minutes===0?'On time':Math.abs(minutes)+' min '+(minutes>0?'early':'late');
}
