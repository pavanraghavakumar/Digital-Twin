import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA } from '@angular/material/dialog';
import { of } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DtStreamService } from '../../core/stream';
import { DtSimulationService } from '../runs/service';
import { RunPlaybackComponent } from './player';

const iso=(minute:number)=>new Date(Date.UTC(2026,11,25,9,minute)).toISOString();

function replay(){
  vi.stubGlobal('matchMedia',()=>({matches:false}));
  vi.stubGlobal('requestAnimationFrame',()=>1);
  vi.stubGlobal('cancelAnimationFrame',vi.fn());
  const context=vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue(null);
  const playback=vi.fn((id:string)=>of({
    id,status:'succeeded',conditions:{},baseline_xt:iso(0),horizon_xt:iso(30),deadline_xt:iso(25),
    completion_xt:iso(20),staff_min:40,assumptions:[],failure_reasons:[],
    activities:[{activity_code:'CHECK',binding:id==='mapped'?'HALL':null,staff:2,staff_min:40,
      status:'completed',start_xt:iso(0),end_xt:iso(20)}],
  }));
  TestBed.configureTestingModule({providers:[
    {provide:MAT_DIALOG_DATA,useValue:{id:'mapped',choices:['mapped','unmapped']}},
    {provide:DtSimulationService,useValue:{playback}},
    {provide:DtStreamService,useValue:null},
  ]});
  const fixture=TestBed.createComponent(RunPlaybackComponent);
  fixture.detectChanges();
  const host=fixture.nativeElement as HTMLElement;
  const canvas=()=>host.querySelector<HTMLCanvasElement>('.screen canvas');
  return {fixture,player:fixture.componentInstance,host,canvas,context,playback};
}

describe('Saved station diagram recovery',()=>{
  afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();});

  it('pauses on context loss and retries in a fresh low-detail canvas at the selected instant',async()=>{
    const {fixture,player,host,canvas,context,playback}=replay();
    const original=canvas()!;
    player.speed(2);
    player.play();
    const loss=new Event('webglcontextlost',{cancelable:true});
    original.dispatchEvent(loss);
    fixture.detectChanges();
    expect(loss.defaultPrevented).toBe(true);
    expect(player.window()!.clock.playing).toBe(false);
    expect(canvas()).toBeNull();
    expect(host.querySelector('.station-recovery [role=status]')?.textContent).toContain('3D graphics unavailable');

    player.seek(10);
    fixture.detectChanges();
    expect(host.querySelector('.stations')?.textContent).toContain('HALL · In progress · 50%');
    host.querySelector<HTMLButtonElement>('.station-recovery button')!.click();
    fixture.detectChanges();
    expect(canvas()).toBeInstanceOf(HTMLCanvasElement);
    expect(canvas()).not.toBe(original);
    original.dispatchEvent(new Event('webglcontextlost'));
    expect(player.unavailable()).toBe(false);
    // With no GPU the retry must return to the same usable fallback.
    await vi.waitFor(()=>expect(player.unavailable()).toBe(true),{timeout:5000});
    fixture.detectChanges();
    expect(context).toHaveBeenCalledWith('webgl2',expect.objectContaining({antialias:false}));
    expect(player.window()!.clock).toMatchObject({position:10,rate:2,playing:false});
    expect(host.querySelector('.count')?.textContent).toContain('09:10:00');
    expect(host.querySelector('.phase [role=progressbar]')?.getAttribute('aria-valuenow')).toBe('50');
    expect(playback).toHaveBeenCalledTimes(2);
  });

  it('clears stale graphics warnings when comparing a run without station bindings',()=>{
    const {fixture,player,host,canvas}=replay();
    canvas()!.dispatchEvent(new Event('webglcontextlost',{cancelable:true}));
    fixture.detectChanges();
    expect(player.unavailable()).toBe(true);
    player.change('unmapped');
    fixture.detectChanges();
    expect(host.querySelector('.station-recovery')).toBeNull();
    expect(host.querySelector('.screen')?.textContent).toContain('No station bindings available');
    expect(canvas()).toBeNull();
  });
});
