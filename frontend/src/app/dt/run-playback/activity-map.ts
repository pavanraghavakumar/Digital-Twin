import { Component, input, output } from '@angular/core';
import type { MapMarker } from './scene';

@Component({
  selector:'app-activity-map',
  template:`
    <div class="drawing">
    <svg role="img" [attr.aria-label]="paths().length?'Illustrative activity map':'Locations from the saved baseline'" viewBox="0 0 320 156">
      @for(path of paths();track $index){
        @if(path){<polyline [attr.points]="path" [class.selected]="focus()===$index"/>}
      }
      @for(m of markers();track m.id){
        <g [class.selected]="m.selected" [class.done]="m.done" [class.resource]="m.compact">
          @if(m.label){<title>{{m.id+1}} · {{m.label}}</title>}
          @if(!m.compact){<line [attr.x1]="m.x" [attr.y1]="m.y" [attr.x2]="m.cx" [attr.y2]="m.cy"/>}
          <circle [attr.cx]="m.x" [attr.cy]="m.y" [attr.r]="m.compact?3:2"/>
        </g>
      }
      @for(m of markers();track m.id){
        @if(!m.compact){
        <g [class.selected]="m.selected" [class.done]="m.done">
          @if(m.label){<title>{{m.id+1}} · {{m.label}}</title>}
          <circle [attr.cx]="m.cx" [attr.cy]="m.cy" r="8"/>
          <circle class="progress" [attr.cx]="m.cx" [attr.cy]="m.cy" r="10" pathLength="100"
            [attr.stroke-dasharray]="(m.progress*100)+' 100'" [attr.transform]="'rotate(-90 '+m.cx+' '+m.cy+')'"/>
          <text [attr.x]="m.cx" [attr.y]="m.cy+4">{{m.id+1}}</text>
        </g>
        }
      }
    </svg>
    @if(taskNames();as tasks){
      @for(m of markers();track m.id){
        <button type="button" class="pin" [style.left.%]="m.cx/320*100" [style.top.%]="m.cy/156*100"
          [attr.aria-label]="'Follow '+(m.id+1)+' · '+tasks[m.id]" [attr.aria-pressed]="m.selected"
          [title]="'Follow '+tasks[m.id]" (click)="picked.emit(m.id)"></button>
      }
    }
    </div>
    <span>{{paths().length?'Illustrative work areas':'Saved locations · North up'}}</span>`,
  styles:`
    :host {display:block;min-width:0;text-align:center}
    .drawing {position:relative}
    .drawing button.pin {position:absolute;transform:translate(-50%,-50%);min-width:24px;min-height:24px;
      width:6.5%;height:auto;aspect-ratio:1;padding:0;background:transparent;border:0;border-radius:50%}
    .drawing button.pin:is(:hover,:focus-visible) {outline:2px solid var(--ice);outline-offset:1px}
    span {font-size:.8rem;color:var(--muted)}
    svg {display:block;width:100%;height:auto;aspect-ratio:320/156;background-color:#041d31;border:1px solid var(--line);border-radius:8px;
      background-image:linear-gradient(#16354b 1px,transparent 1px),linear-gradient(90deg,#16354b 1px,transparent 1px);
      background-size:10% 20%}
    polyline {fill:none;stroke:#5986a7;stroke-width:1.6;stroke-dasharray:4 3}
    polyline.selected {stroke:var(--ice);stroke-dasharray:none}
    g {color:#9ad8ff}
    g.done {color:#7ff4cd}
    g.selected {color:#ffda80}
    .resource circle {stroke:#041d31;stroke-width:1}
    line,.progress {stroke:currentColor;stroke-width:1.3}
    circle {fill:currentColor}
    .progress {fill:none}
    text {font:700 12px var(--font);fill:#04243f;text-anchor:middle;stroke:none}
  `,
})
export class ActivityMapComponent {
  readonly markers=input.required<MapMarker[]>();
  readonly paths=input<string[]>([]);
  readonly focus=input<number>();
  readonly taskNames=input<string[]>();
  readonly picked=output<number>();
}
