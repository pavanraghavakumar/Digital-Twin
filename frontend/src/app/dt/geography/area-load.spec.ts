import { describe, expect, it, vi } from 'vitest';
import { firstValueFrom, of, Subject, throwError } from 'rxjs';
import { loadArea } from './area-load';
import type { AreaSnapshot } from './service';
import type { Fix, Scene } from './playback';

const snapshot={code:'GY',area_id:'area',scene_id:'yard',generation:'generation',
  exercise_xt:'2026-01-01T09:00:00Z',records:[],version:'1.0.0'} as unknown as AreaSnapshot;
const scene={id:'yard',area:'GY',generation:'generation',version:'1.0.0'} as Scene;
function api(){
  return {
    snapshot:vi.fn(()=>of(snapshot)),
    catalogue:vi.fn(()=>of([{id:'yard',version:'1.0.0',domain:'land'}])),
    detail:vi.fn(()=>of(scene)),
    tracks:vi.fn(()=>of<Fix[]>([]))
  };
}

describe('area snapshot and evidence are one display update',()=>{
  it('does not load unrelated or unspecified scenes',async()=>{
    const source=api();
    source.snapshot.mockReturnValueOnce(of({...snapshot,scene_id:null}));
    expect((await firstValueFrom(loadArea(source,'area',null))).scene).toBeNull();
    source.snapshot.mockReturnValueOnce(of({...snapshot,code:'unspecified'}));
    expect((await firstValueFrom(loadArea(source,'area',null))).scene).toBeNull();
    expect(source.catalogue).not.toHaveBeenCalled();
    source.catalogue.mockReturnValueOnce(of([{id:'other',version:'1.0.0',domain:'land'}]));
    expect((await firstValueFrom(loadArea(source,'area',null))).unavailable).toBe(true);
    expect(source.detail).not.toHaveBeenCalled();
  });
  it('revalidates the area when a scoped scene is missing and never reuses revoked data',async()=>{
    const source=api();
    source.detail.mockReturnValue(throwError(()=>({status:404})));
    const result=await firstValueFrom(loadArea(source,'area',null));
    expect(source.snapshot).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({snapshot,scene:null,fixes:[],unavailable:true});
    source.snapshot.mockReturnValueOnce(of(snapshot)).mockReturnValueOnce(throwError(()=>({status:404})));
    await expect(firstValueFrom(loadArea(source,'area',null))).rejects.toMatchObject({status:404});
  });
  it.each([401,403,409])('rejects access or generation status %s without a cached fallback',async status=>{
    const source=api();
    source.tracks.mockReturnValue(throwError(()=>({status})));
    await expect(firstValueFrom(loadArea(source,'area',scene))).rejects.toMatchObject({status});
  });
  it('never combines a newer clock with stale positions while fixes are loading',()=>{
    const source=api(),pending=new Subject<Fix[]>(),publish=vi.fn(),error=vi.fn();
    source.tracks.mockReturnValue(pending);
    loadArea(source,'area',scene).subscribe({next:publish,error});
    expect(publish).not.toHaveBeenCalled();
    pending.error({status:503});
    expect(publish).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith({status:503});
  });
  it('keeps the first valid area when optional local geometry cannot be read',async()=>{
    const source=api();
    source.detail.mockReturnValue(throwError(()=>({status:503})));
    const result=await firstValueFrom(loadArea(source,'area',null));
    expect(result).toMatchObject({snapshot,scene:null,fixes:[],unavailable:true});
  });
  it('cancels the in-flight track when switching to a different area or playback mode',()=>{
    const source=api(),pending=new Subject<Fix[]>(),publish=vi.fn();
    source.tracks.mockReturnValue(pending);
    const subscription=loadArea(source,'area',scene).subscribe(publish);
    expect(pending.observed).toBe(true);
    subscription.unsubscribe();
    expect(pending.observed).toBe(false);
    pending.next([]);pending.complete();
    expect(publish).not.toHaveBeenCalled();
  });
});
