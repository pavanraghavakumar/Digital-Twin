import { DepthBarComponent } from '../../shared/depth-bar';
import { DatePipe, NgTemplateOutlet, PercentPipe } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule } from '@angular/forms';
import { MatDialog } from '@angular/material/dialog';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { IconComponent } from '../../shared/icon';
import { AdminApi, type AuditEvent } from '../api';
import { accountReference } from '../account-label';
import { AuditEventDialogComponent } from '../audit';
import { LoadStatusComponent, Results } from '../results';
import {
  accessReason, accessSubject, accessTypes, actionLabel, authenticationActions, groupEvents, initialQuery, objectLabel, pageCounts,
  pageEvents, queryFilters, views, type AuditView,
} from './evidence';

@Component({
  selector:'app-audit-view',
  imports:[DepthBarComponent, DatePipe, IconComponent, LoadStatusComponent, NgTemplateOutlet, PercentPipe, ReactiveFormsModule, RouterLink],
  templateUrl:'./view.html',
  styleUrls:['../page-heading.css','./view.css'],
})
export class AuditViewComponent {
  private readonly api=inject(AdminApi);
  private readonly dialogs=inject(MatDialog);
  readonly view=inject(ActivatedRoute).snapshot.data['view'] as AuditView;
  readonly heading=views[this.view];
  readonly authenticationActions=authenticationActions;
  readonly accessTypes=accessTypes;
  readonly accountReference=accountReference;
  readonly actionLabel=actionLabel;
  readonly objectLabel=objectLabel;
  readonly accessSubject=accessSubject;
  readonly accessReason=accessReason;
  readonly form=inject(FormBuilder).nonNullable.group(initialQuery);
  readonly events=new Results(filters=>this.api.audit(filters));
  readonly records=this.events.snapshot;
  readonly byAction=signal(false);
  readonly rangeError=signal(false);
  readonly rows=computed(()=>pageEvents(this.view,this.records.value()?.items ?? []));
  readonly totals=computed(()=>pageCounts(this.view,this.rows()));
  readonly groups=computed(()=>groupEvents(this.view,this.rows(),this.byAction()));
  readonly applied=computed(()=>Object.entries(this.events.filters()).map(([key,value])=>{
    const names:Record<string,string>={
      actor_user_id:'Actor', action:'Action', scope_id:'Scope', exercise_id:'Generation',
      operation_id:'Operation', object_id:'Object', object_type:'Object type', from_at:'From', to_at:'To',
    };
    return {key,label:names[key],value:key.endsWith('_at') ? value.slice(0,10)+' UTC' : value};
  }));

  constructor() { this.search(); }

  search() {
    const input=this.form.getRawValue();
    this.rangeError.set(!!input.from && !!input.to && input.to<input.from);
    if (this.rangeError() || this.form.invalid) return;
    this.events.search(queryFilters(this.view,input));
  }

  clear() {
    this.form.reset();
    this.search();
  }

  focusGroup(id:string) {
    // Use an exact server query to follow an identity or operation beyond this page.
    this.form.reset(this.view==='actors' ? {actor:id} : {operation:id});
    this.search();
  }

  inspect(event:AuditEvent) {
    this.dialogs.open(AuditEventDialogComponent,{data:event,width:'670px',maxWidth:'96vw',restoreFocus:true});
  }
}
