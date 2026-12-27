import { describe,expect,it } from 'vitest';
import * as T from 'three';
import { soilGrain,valleySurface } from './ground-detail';
import { units } from './scenario';

describe('Valley terrain detail',()=>{
  it('repeats the same mipmapped grain without consuming the game random stream',()=>{
    const a=soilGrain(),b=soilGrain();
    expect(a.image.data?.byteLength).toBe(16384);
    expect(a.image.data).toEqual(b.image.data);
    expect(a.generateMipmaps).toBe(true);
    expect(a.wrapS).toBe(T.RepeatWrapping);
    expect(a.wrapT).toBe(T.RepeatWrapping);
    a.dispose();b.dispose();
  });

  it('keeps the installed aerial, follows all six positions and releases the detail layer',()=>{
    const aerial=new T.Texture();
    const actors=units.map(()=>new T.Group());
    const material=valleySurface(aerial,actors);
    const standard=T.ShaderLib.standard;
    const shader={...standard,uniforms:{...standard.uniforms}} as Parameters<typeof material.onBeforeCompile>[0];
    material.onBeforeCompile(shader,T.WebGLRenderer.prototype);
    expect(material.map).toBe(aerial);
    expect(shader.fragmentShader).toContain('#include <map_fragment>');
    expect(shader.fragmentShader).toContain('valleyCentres[6]');
    expect(shader.fragmentShader).toContain('texture2D(soilGrain');
    const centres=shader.uniforms['valleyCentres']!.value as T.Vector3[];
    expect(centres).toHaveLength(6);
    actors.forEach((actor,i)=>{
      actor.position.set(i+1,2,i-3);
      expect(centres[i]).toBe(actor.position);
    });
    const detail=shader.uniforms['soilGrain']!.value as T.Texture;
    let disposed=0;
    detail.addEventListener('dispose',()=>disposed++);
    material.dispose();
    expect(disposed).toBe(1);
    aerial.dispose();
  });
});
