import {TestBed} from '@angular/core/testing';
import {describe, expect, it, vi} from 'vitest';
import {ExerciseScene} from './view';

describe('Crossing preview',()=>{
  it('ignores a queued frame after stopping or seeking before the next paint',()=>{
    TestBed.overrideComponent(ExerciseScene,{set:{template:'',imports:[]}});
    const fixture=TestBed.createComponent(ExerciseScene);
    const scene=fixture.componentInstance;
    fixture.componentRef.setInput('area','FLOOD');
    fixture.componentRef.setInput('sites',[{key:'FLOOD-01'}]);
    scene.state.set('ready');
    fixture.detectChanges();
    const callbacks:FrameRequestCallback[]=[];
    const request=vi.spyOn(window,'requestAnimationFrame').mockImplementation(cb=>callbacks.push(cb));
    try{
      for(const target of [12,null]){
        scene.toggleCrossing();
        fixture.detectChanges();
        const late=callbacks.at(-1)!;
        if(target===null)scene.stopCrossing();
        else scene.seekCrossing(target);
        late(performance.now()+100);
        expect(scene.crossing()).toBe(target);
        expect(scene.running()).toBe(false);
        fixture.detectChanges();
      }
    }finally{
      request.mockRestore();
      fixture.destroy();
    }
  });
});
