import { Component, input, model, signal, viewChild, type ElementRef } from '@angular/core';
import { AreaReliefComponent } from './relief';
import type { ExerciseLocation } from './exercise-location';

/** Keep one local WebGL surface mounted as the globe preview. It retains
 * camera, selection, data source and replay cursor while Earth is open. */
@Component({
  selector:'app-exercise-globe',
  imports:[AreaReliefComponent],
  template:`
    <div [class.open]="opened() && exercise()" [class.entering]="entering()">
      @if(opened() && exercise();as active){
        <div class="earth">
          <app-area-relief [items]="[]" [boundary]="[]" [records]="true" [globeOnly]="true"
            [exercise]="active" (resumeScene)="enter()"/>
        </div>
      }
      <div class="local">
        @if(opened() && exercise();as active){
          <div class="identity">
            <span>{{basis()}} · 3D</span>
            <strong>{{active.name}}</strong>
            <small>Fictional globe location</small>
          </div>
        }
        <ng-content/>
        @if(opened() && exercise()){
          <div class="entry">
            @if(detail()){<span>{{detail()}}</span>}
            <button #launch type="button" (click)="enter()">Open in 3D <span aria-hidden="true">↗</span></button>
          </div>
        }
      </div>
    </div>
  `,
  styleUrl:'./exercise-globe.css',
})
export class ExerciseGlobe {
  readonly opened=model(false);
  readonly exercise=input<ExerciseLocation|null>(null);
  readonly basis=input('Recorded');
  readonly detail=input('');
  readonly entering=signal(false);
  private timer?:ReturnType<typeof setTimeout>;
  private readonly launch=viewChild<ElementRef<HTMLButtonElement>>('launch');
  enter(){
    if(this.entering()||!this.opened())return;
    const local=this.launch()?.nativeElement.closest('.local');
    const finish=()=>{
      this.entering.set(false);
      this.opened.set(false);
      local?.querySelector('canvas')?.focus({preventScroll:true});
    };
    if(matchMedia('(prefers-reduced-motion: reduce)').matches){finish();return;}
    this.entering.set(true);
    this.timer=setTimeout(finish,300);
  }
  ngOnDestroy(){clearTimeout(this.timer);}
}
