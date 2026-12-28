import * as T from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { valleySurface } from './ground-detail';
import { units } from './scenario';

describe('Valley crossing offline meadow detail',()=>{
  afterEach(()=>{ vi.restoreAllMocks(); });

  function scene(){
    const redraw=vi.fn();
    const aerial=new T.Texture();
    const ground=valleySurface(aerial,units.map(()=>new T.Group()),redraw);
    const standard=T.ShaderLib.standard;
    const shader={...standard,uniforms:{...standard.uniforms}} as Parameters<typeof ground.onBeforeCompile>[0];
    ground.onBeforeCompile(shader,T.WebGLRenderer.prototype);
    return {redraw,aerial,ground,uniforms:shader.uniforms};
  }

  it('updates an already compiled surface and releases the local tile',async()=>{
    const tile=new T.Texture<HTMLImageElement>(),dispose=vi.spyOn(tile,'dispose');
    const load=vi.spyOn(T.TextureLoader.prototype,'loadAsync').mockResolvedValue(tile);
    const {redraw,aerial,ground,uniforms}=scene();
    expect(uniforms['detailWeight']!.value).toBe(0);
    await Promise.resolve();
    expect(load).toHaveBeenCalledWith('/battles/aerial_grass_rock_diff_1k.jpg');
    expect(uniforms['meadow']!.value).toBe(tile);
    expect(uniforms['detailWeight']!.value).toBe(1);
    expect(ground.map).toBe(aerial);
    expect(redraw).toHaveBeenCalledOnce();
    ground.dispose();
    expect(dispose).toHaveBeenCalledOnce();
    aerial.dispose();
  });

  it('discards late texture loads after leaving the scene',async()=>{
    const tile=new T.Texture<HTMLImageElement>(),dispose=vi.spyOn(tile,'dispose');
    vi.spyOn(T.TextureLoader.prototype,'loadAsync').mockResolvedValue(tile);
    const {redraw,aerial,ground}=scene();
    ground.dispose();
    await Promise.resolve();
    expect(dispose).toHaveBeenCalledOnce();
    expect(redraw).not.toHaveBeenCalled();
    aerial.dispose();
  });

  it('keeps the aerial and grain active if the optional tile is missing',async()=>{
    vi.spyOn(T.TextureLoader.prototype,'loadAsync').mockRejectedValue(new Error('Tile missing'));
    const {aerial,ground,uniforms}=scene();
    await Promise.resolve();
    expect(ground.map).toBe(aerial);
    expect(uniforms['detailWeight']!.value).toBe(0);
    expect(uniforms['meadow']!.value).toBe(uniforms['soilGrain']!.value);
    ground.dispose();
    aerial.dispose();
  });
});
