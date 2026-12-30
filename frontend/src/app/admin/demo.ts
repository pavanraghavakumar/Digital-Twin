import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, computed, inject, signal, viewChild } from '@angular/core';
import { DatePipe, KeyValuePipe } from '@angular/common';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { MatDialog } from '@angular/material/dialog';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Observable, map, timeout } from 'rxjs';
import { AuthService } from '../core/session';
import { Problem, ProblemHandler } from '../core/api';
import type {
  ListArchivesResponse, CreateArchiveResponse, VerifyArchiveResponse, RestoreArchiveResponse, Preview, RestoreRequest,
} from '../core/openapi';
import { ProblemPanelComponent } from '../shared/primitives';
import { IconComponent } from '../shared/icon';
import { confirmTarget } from '../shared/confirm';
import { DtExerciseService, base, part, synthetic, writeOptions } from '../dt/api';
import { ExerciseListPageComponent } from '../dt/exercises/list';
import { LoadStatusComponent, PagerComponent, Results } from './results';

@Component({
  selector:'app-demo-management', templateUrl:'./demo.html',
  styleUrl:'./demo.css',
  imports:[IconComponent, ExerciseListPageComponent, DatePipe, KeyValuePipe, ReactiveFormsModule,
    ProblemPanelComponent, LoadStatusComponent, PagerComponent],
})
export class DemoManagementComponent {
  private readonly http=inject(HttpClient);
  private readonly auth=inject(AuthService);
  private readonly destroy=inject(DestroyRef);
  private readonly dialogs=inject(MatDialog);
  private readonly service=inject(DtExerciseService);
  private readonly errors=inject(ProblemHandler);
  private readonly url=base+'/admin/archives';
  private readonly directory=viewChild(ExerciseListPageComponent);
  readonly permitted=computed(()=>this.auth.allowed('core.archive.manage'));
  readonly resetAllowed=computed(()=>this.auth.allowed('core.demo.reset'));
  readonly targets=computed(()=>this.directory()?.records.value() ?? []);
  readonly available=computed(()=>this.directory()?.records.state()==='ready' && this.targets().length>0);
  readonly archives=new Results(params=>this.http.get<ListArchivesResponse>(this.url,{params}).pipe(map(synthetic)));
  readonly scope=new FormControl('',{nonNullable:true});
  readonly pending=signal('');
  readonly message=signal('');
  readonly problem=signal<Problem|null>(null);
  readonly preview=signal<Preview|null>(null);
  readonly size=signal<number|null>(null);
  private readonly signature=computed(()=>JSON.stringify(this.targets().map(t=>[t.id,t.name,t.generation,t.version])));
  readonly matches=computed(()=>{
    const preview=this.preview();
    return !!preview && this.available() && Object.entries(preview.current_generations).every(([id,g]) =>
      this.targets().some(t=>t.id===id && t.generation===g));
  });

  constructor() {if (this.permitted()) this.archives.refresh();}

  name(id:string|null) {
    return id ? this.targets().find(t=>t.id===id)?.name ?? id : 'All exercises';
  }

  private perform<T>(action:string, request:Observable<T>, done:(value:T)=>void) {
    if (this.pending()) return;
    this.problem.set(null);
    this.message.set('');
    this.size.set(null);
    this.pending.set(action);
    request.pipe(timeout(120_000),takeUntilDestroyed(this.destroy)).subscribe({
      next:value => {this.pending.set('');done(value);},
      error:(err:unknown)=>{
        this.pending.set('');
        this.problem.set(this.errors.explain(err));
        if (err instanceof HttpErrorResponse) {
          if (Number.isSafeInteger(err.error?.required_bytes)) this.size.set(err.error.required_bytes);
          if (err.status===409) this.directory()?.refresh();
        }
      },
    });
  }

  capture() {
    if (!this.permitted() || !this.available()) return;
    const id=this.scope.value || null;
    const body={scope_id:id};
    this.perform('Creating and verifying archive',this.http.post<CreateArchiveResponse>(this.url,body,writeOptions()).pipe(map(synthetic)),
      result=>{this.message.set('Verified archive ' + result.id + ' · ' + this.name(result.scope_id));this.archives.search({});});
  }

  verify(id:string) {
    if (!this.permitted()) return;
    this.preview.set(null);
    this.perform('Checking archive dependencies',this.http.post<VerifyArchiveResponse>(this.url+'/'+part(id)+'/verify',null,writeOptions()).pipe(map(synthetic)),
      result=>{this.message.set('Verified ' + result.id + ' · ' + result.file_count + ' files.');this.archives.refresh();});
  }

  private restore(id:string, body:RestoreRequest) {
    return this.http.post<RestoreArchiveResponse>(this.url+'/'+part(id)+'/restore',body,writeOptions()).pipe(map(synthetic));
  }

  inspect(id:string) {
    if (!this.permitted()) return;
    this.preview.set(null);
    this.perform('Verifying restore preview',this.restore(id,{confirm:false}),result=>{
      if (!result.confirmed) {this.preview.set(result);this.directory()?.refresh();}
    });
  }

  activate() {
    const preview=this.preview();
    if (!this.permitted() || !preview || !this.matches()) return;
    const summary=Object.entries(preview.current_generations).map(([id,generation])=>this.name(id)+' · '+generation).join('\n');
    const current=computed(()=>this.matches() && this.preview()?.id===preview.id && !this.pending());
    confirmTarget(this.dialogs,{title:'Restore verified archive?',detail:summary+'\nArchive '+preview.id+
      ' will replace these active generations. The outgoing state is archived first.',action:'Restore archive',current})
      .pipe(takeUntilDestroyed(this.destroy)).subscribe(yes=>{
        if (!yes || !current()) return;
        this.perform('Activating verified archive',this.restore(preview.id,{confirm:true,operation_id:crypto.randomUUID(),
          expected_generations:preview.current_generations}),result=>{
          if (result.confirmed) window.location.replace('/admin/settings/scenarios');
        });
      });
  }

  reset() {
    if (!this.resetAllowed() || !this.available()) return;
    const targets=this.targets();
    const signature=this.signature();
    const current=computed(()=>this.available() && this.signature()===signature && !this.pending());
    const summary=targets.map(t=>t.name+' · '+t.generation).join('\n');
    confirmTarget(this.dialogs,{title:'Reset all scenarios?',action:'Reset all scenarios',current,
      detail:summary+'\nThis archives the full state, restores the starting exercises and ends all sessions. Accounts, assignments, audit history and archives remain.'})
      .pipe(takeUntilDestroyed(this.destroy)).subscribe(yes=>{
        if (yes && current()) this.perform('Archiving and resetting all scenarios',this.service.resetDemo(targets),()=>{
          this.auth.accessChanged();
          window.location.replace('/login');
        });
      });
  }
}
