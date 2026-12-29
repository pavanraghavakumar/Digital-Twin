import { Component, DestroyRef, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { DatePipe, NgTemplateOutlet } from '@angular/common';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatDialog } from '@angular/material/dialog';
import { tap } from 'rxjs';
import { ProblemHandler, Snapshot } from '../../core/api';
import { DtStreamService } from '../../core/stream';
import { BasisLabelComponent, ElapsedPipe, ProblemPanelComponent } from '../../shared/primitives';
import { IconComponent } from '../../shared/icon';
import { LabelPipe, ScopedApi, XtPipe } from '../api';
import { AssumptionDialogComponent, AssumptionReview, ConflictPanelComponent } from './assumption';
import { DtFusionService, Evidence, EvidenceItem, Field, latest } from './service';
import { OriginalReportDialogComponent } from './report';

const labels=new LabelPipe();
// Location values are references to named sites. Only their coordinates have a length unit.
export function evidenceValue(field:string,value:string|null,unit?:string|null){
  if(value===null || value==='')return 'Unknown';
  if(field==='availability')return labels.transform(value);
  if(field==='location' || !unit || unit==='code' || unit==='text')return value;
  return value+' '+unit;
}

@Component({
  selector:'app-evidence-panel',
  imports:[DatePipe, NgTemplateOutlet, LabelPipe, XtPipe, ElapsedPipe, BasisLabelComponent, ProblemPanelComponent,
    ConflictPanelComponent,IconComponent],
  templateUrl:'./evidence.html',
  styleUrl:'./evidence.css',
  host:{'[class.map-report]':'mapView()'},
})
export class EvidencePanelComponent {
  readonly recordId=input.required<string>();
  readonly mapView=input(false);
  readonly back=output<void>();
  readonly display=evidenceValue;
  readonly api=inject(ScopedApi);
  private readonly service=inject(DtFusionService);
  private readonly stream=inject(DtStreamService);
  private readonly dialogs=inject(MatDialog);
  private readonly destroy=inject(DestroyRef);
  readonly details=new Snapshot<Evidence>(inject(ProblemHandler));
  readonly fieldSources=computed(()=>{
    const byField=new Map<string,EvidenceItem[]>();
    for(const item of this.details.value()?.evidence.items??[]){
      const group=byField.get(item.field_code);
      if(group)group.push(item);
      else byField.set(item.field_code,[item]);
    }
    return byField;
  });
  readonly ready=computed(()=>this.details.state()==='ready' && this.details.value()?.record.id===this.recordId());
  // A live refresh can begin between pointer down and click. Keep the editor available
  // for this record, while the dialog still requires ready() and reviewed evidence to save.
  readonly canDraft=computed(()=>this.ready() || (this.details.state()==='refreshing' &&
    this.details.value()?.record.id===this.recordId()));
  readonly saved=signal(false);
  readonly latest=latest;
  readonly page=signal<{sources?:string;history?:string}>({});
  private selected='';
  constructor() {
    effect(()=>{
      const id=this.recordId();
      this.stream.changed();
      untracked(()=>{
        if (id!==this.selected) {
          this.details.clear();
          this.saved.set(false);
          this.selected=id;
          this.page.set({});
        }
        if (id) this.load();
      });
    });
    this.destroy.onDestroy(()=>this.details.clear());
  }
  load(page=this.page()) {
    this.details.load(this.service.detail(this.recordId(),page.sources,page.history).pipe(tap(()=>this.page.set(page))));
  }
  sources(next?:string) {this.load({...this.page(),sources:next});}
  history(next?:string) {this.load({...this.page(),history:next});}

  report(id:string) {
    this.dialogs.open(OriginalReportDialogComponent,{data:id,maxWidth:'96vw',width:'560px',restoreFocus:true});
  }
  assume(field:Field) {
    const view=this.details.value();
    if (!view || !this.canDraft() || !this.api.allows('dt.assumption.record') || !field.allowed_values?.length) return;
    const data:AssumptionReview={field,evidence:this.details.value,ready:this.ready,refreshProblem:this.details.problem,
      target:view.record.exercise_ref + ' · ' + view.record.name,refresh:()=>this.load()};
    this.saved.set(false);
    this.dialogs.open<AssumptionDialogComponent,AssumptionReview,boolean>(AssumptionDialogComponent,
      {data,width:'620px',maxWidth:'96vw',restoreFocus:true})
      .afterClosed().pipe(takeUntilDestroyed(this.destroy)).subscribe(result=>{
        if (result) {this.saved.set(true); this.stream.refresh();}
      });
  }
}
