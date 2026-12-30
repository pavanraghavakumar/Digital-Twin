import { Component, computed, inject } from '@angular/core';
import { ExerciseMenu } from '../../core/exercise-menu';
import { ScopedApi } from '../api';
import { BattlePreviewComponent } from './workflow-battle';

/** Preview the setting without starting an interactive trial during planning. */
@Component({
  selector:'app-exercise-arena',imports:[BattlePreviewComponent],
  template:`
    @if(allowed()){
      <section class="arena" aria-label="3D training">
        @defer (on viewport) {<app-battle-preview/>} @placeholder {<span></span>}
      </section>
    }
  `,
  styles:[`
    :host {display:block;min-width:0}
    :host:empty {display:none}
    .arena {position:relative;min-height:var(--arena-height,clamp(210px,32dvh,410px));display:flex;align-items:end;
      isolation:isolate;overflow:hidden;border-radius:16px;background:linear-gradient(110deg,#084163,#04223f)}
    app-battle-preview {z-index:-1}
    @media(max-width:600px){.arena {min-height:215px}}
  `],
})
export class ExerciseArenaComponent {
  private api=inject(ScopedApi);
  private owner=this.api.store.revision;
  private current=inject(ExerciseMenu).current;
  readonly allowed=computed(()=>{
    const scope=this.api.store.scope(),row=this.current();
    return !!scope && !!row && this.api.store.revision===this.owner && this.api.allows('dt.exercise.read') &&
      !this.api.store.session()?.forced && row.id===scope.exercise && row.generation===scope.generation;
  });
}
