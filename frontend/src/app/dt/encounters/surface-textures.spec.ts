import { afterEach, expect, it, vi } from 'vitest';
import { Texture } from 'three';
import { fallbackSurface, prepareTexture } from './surface-textures';

afterEach(()=>{vi.useRealTimers();});

it('retries a missing photograph before presenting the first frame',async()=>{
  vi.useFakeTimers();
  const photo=new Texture(), install=vi.fn(), backup=vi.fn();
  const load=vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(photo);
  const ready=prepareTexture(load,install,()=>false,backup);
  await vi.runAllTimersAsync();
  await ready;
  expect(load).toHaveBeenCalledTimes(2);
  expect(install).toHaveBeenCalledExactlyOnceWith(photo);
  expect(backup).not.toHaveBeenCalled();
});

it('shows a tile while a request stalls and installs the real image when it arrives',async()=>{
  vi.useFakeTimers();
  const photo=new Texture(), temporary=new Texture(), install=vi.fn();
  let finish!:(map:Texture)=>void;
  const request=new Promise<Texture>(resolve=>{finish=resolve;});
  const ready=prepareTexture(()=>request,install,()=>false,()=>temporary);
  await vi.advanceTimersByTimeAsync(1500);
  await ready;
  expect(install).toHaveBeenCalledExactlyOnceWith(temporary);
  finish(photo);
  await vi.advanceTimersByTimeAsync(0);
  expect(install).toHaveBeenNthCalledWith(2,photo);
});

it('bounds retries and supplies a detailed tile if the local server stays offline',async()=>{
  vi.useFakeTimers();
  const load=vi.fn().mockRejectedValue(new Error('offline')), install=vi.fn();
  const ready=prepareTexture(load,install,()=>false,()=>fallbackSurface(true));
  await vi.advanceTimersByTimeAsync(1500);
  await ready;
  await vi.runAllTimersAsync();
  expect(load).toHaveBeenCalledTimes(3);
  expect(install).toHaveBeenCalledTimes(1);
  const map=install.mock.calls[0]![0];
  expect(map.generateMipmaps).toBe(true);
  expect(new Set(map.image.data).size).toBeGreaterThan(100);
  map.dispose();
});

it('disposes a late image and never repaints a closed battle',async()=>{
  vi.useFakeTimers();
  const photo=new Texture(), release=vi.spyOn(photo,'dispose'), install=vi.fn(), backup=vi.fn();
  let closed=false;
  const ready=prepareTexture(async()=>photo,install,()=>closed,backup);
  closed=true;
  await ready;
  expect(release).toHaveBeenCalledOnce();
  expect(install).not.toHaveBeenCalled();
  expect(backup).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});
