import { Component, computed, inject, input } from '@angular/core';
import { ExerciseCalendar, wallStamp } from '../exercise-time';
import { axisOffset, clockLabel } from './timeline';

@Component({
  selector:'app-deadline-axis',
  template:`
    <div class="ticks"><span>{{label(start(),start())}}</span><span>{{label(end(),start())}}</span></div>
    <div class="caption" [style.--at]="offset()+'%'">
      <strong>Deadline {{label(instant(),start())}}</strong>
    </div>
  `,
  styles:`
    :host {display:block;min-width:0;margin-block-start:12px;color:var(--muted);
      font-size:13px;line-height:1.45;font-variant-numeric:tabular-nums}
    .ticks {display:flex;justify-content:space-between;flex-wrap:wrap;gap:0 .5rem}
    .ticks span:last-child {margin-inline-start:auto}
    .caption {position:relative;--half:min(5.5em,50%);color:var(--amber)}
    /* Keep the label centered on its tick. Near the ends only the text moves
       inwards. Separate rows keep long or next-day times clear of the ends. */
    strong {display:block;position:relative;text-align:center;width:calc(2 * var(--half));
      left:clamp(0px,calc(var(--at) - var(--half)),calc(100% - 2 * var(--half)))}
    .caption::after {content:'';display:block;position:relative;top:1px;
      left:clamp(0px,calc(var(--at) - 1px),calc(100% - 2px));
      height:5px;width:2px;background:currentColor}
  `
})
export class DeadlineAxisComponent {
  readonly start=input.required<number>();
  readonly end=input.required<number>();
  readonly deadline=input.required<string>();
  readonly instant=computed(()=>Date.parse(this.deadline()));
  readonly offset=computed(()=>axisOffset(this.start(),this.end(),this.deadline()));
  private readonly calendar=inject(ExerciseCalendar);
  label(time:number,start:number){
    const offset=this.calendar.offset();
    return clockLabel(wallStamp(time,offset),wallStamp(start,offset));
  }
}
