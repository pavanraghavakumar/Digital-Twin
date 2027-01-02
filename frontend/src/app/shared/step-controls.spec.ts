import {Component} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {describe, expect, it} from 'vitest';
import {StepControls} from './step-controls';

@Component({
  imports:[StepControls],
  template:`<app-step-controls [disabled]="locked" amount="5 units" [increment]="5">
    <input type="range" aria-label="Time" min="1" max="9" step=".1" value="2.3"
      (input)="changed($any($event.target).valueAsNumber)">
  </app-step-controls>`
})
class Player {
  locked=false;
  value=2.3;
  changed(value:number){this.value=value;}
}

describe('Playback steps',()=>{
  it('respects fractional times, both bounds and disabled playback',()=>{
    const f=TestBed.createComponent(Player);
    f.detectChanges();
    const [back,forward]=f.nativeElement.querySelectorAll('button');
    forward.click();
    expect(f.componentInstance.value).toBeCloseTo(7.3);
    forward.click();
    expect(f.componentInstance.value).toBe(9);
    back.click();
    back.click();
    expect(f.componentInstance.value).toBe(1);
    f.componentInstance.locked=true;
    f.detectChanges();
    forward.click();
    expect(f.componentInstance.value).toBe(1);
  });
});
