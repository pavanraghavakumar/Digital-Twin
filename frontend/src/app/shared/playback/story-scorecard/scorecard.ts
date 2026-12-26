import { Component, computed, input } from '@angular/core';
import type { LanternPair } from '../../../core/openapi';
import { formatScore, type Coverage, label } from './score';

@Component({
  selector:'app-story-scorecard',
  template:`
    <p class="banner">{{label}}</p>
    @if (card();as score) {
      <h2>{{score.title}}</h2>
      <p>Simulated schedule · One point per team arriving by minute 40. Both teams are required.</p>
      <div class="sides">
        @for (side of score.sides;track side.run_id) {
          <section>
            <h3>Story {{side.story}} · {{side.count}}/2 · {{side.attained?'Met':'Missed'}}</h3>
            <p class="run">Run {{side.run_id}}</p>
            <p>Projected at minute 40 · {{side.count}} of 2 arrived</p>
            @for (item of side.milestones;track item.team) {
              <p><strong>{{item.team}}</strong> ·
                @if(item.completed_min===null){Incomplete at minute 45}
                @else if(item.completed_min>40){Late · completed at minute {{item.completed_min}}}
                @else{Completed at minute {{item.completed_min}}}
              </p>
            }
            <p>Scripted · {{side.scripted_verdict}}</p>
            <p>Scripted damage · {{side.scripted_damage.join(', ')}}</p>
          </section>
        }
      </div>
      <p class="explain">{{score.explanation}}</p>
      <p>The points describe only these fictional schedules. Scripted events and visual damage have no effect on the points.</p>
    } @else {
      <p role="alert">Comparison unavailable. Both complete viewings and matching verified schedules are required.</p>
    }
  `,
  styles:`
    :host{display:block;overflow-wrap:anywhere}
    .sides{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:1rem}
    section{padding:1rem;border:1px solid var(--line);background:#112737;border-radius:.6rem}
    h2,h3,.explain{margin:.4rem 0;color:var(--aqua)}p{margin:.5rem 0;line-height:1.5}
    .run,.banner{color:var(--muted);font: .85rem/1.5 var(--mono)}.banner{color:var(--amber)}
    @media(max-width:760px){.sides{grid-template-columns:1fr}}
  `
})
export class StoryScorecard {
  readonly pair=input.required<LanternPair>();
  readonly coverage=input.required<Coverage>();
  readonly label=label;
  readonly card=computed(()=>formatScore(this.pair(),this.coverage()));
}
