import { Component, computed, input, linkedSignal } from '@angular/core';
import type { GetBatchAnalysisResponse } from '../../core/openapi';
import { BasisLabelComponent } from '../../shared/primitives';
import { XtPipe } from '../api';
import { PlaybackLauncherComponent } from '../run-playback/launcher';
import { rankedSamples, sampleSource, type Rank } from '../run-playback/sample';
import { ObjectiveOutcomePipe } from '../runs/objective';

@Component({
  selector:'app-sample-replay',
  imports:[BasisLabelComponent,XtPipe,ObjectiveOutcomePipe,PlaybackLauncherComponent],
  templateUrl:'./sample-replay.html',styleUrl:'./sample-replay.css',
})
export class SampleReplayComponent {
  readonly study=input.required<GetBatchAnalysisResponse>();
  readonly initialVersion=input<string|null>();
  readonly embedded=input(false);
  // Refreshing a partial study must not silently substitute the new median for
  // the actual run the reader chose. Reset only for another study or plan.
  private readonly studyId=computed(()=>this.study().id);
  private readonly defaultVersion=computed(()=>{
    const requested=this.initialVersion(),versions=this.study().option_version_ids;
    return requested && versions.includes(requested)?requested:versions[0]??'';
  });
  readonly version=linkedSignal(()=>{this.studyId();return this.defaultVersion();});
  readonly plan=computed(()=>this.study().alternatives.find(a=>a.option_version_id===this.version()));
  readonly samples=computed(()=>rankedSamples(this.study(),this.version()));
  readonly chosen=linkedSignal<{id:string;rank?:Rank}>(()=>{this.studyId();this.version();return {id:''};});
  readonly selected=computed(()=>{
    const {id,rank}=this.chosen();
    if(!id || !this.samples().evaluated.some(cell=>cell.run_id===id))return null;
    const current=this.samples().picks.find(p=>p.cell.run_id===id && p.label===rank);
    return sampleSource(this.study(),id,current?.label);
  });
}
