import { describe,expect,it } from 'vitest';
import * as T from 'three';
import { soilGrain,valleySurface } from './ground-detail';
import { units } from './scenario';
import { canopyShade, ridgeLine, woodland } from './woodland';
import { pineCrown } from '../encounters/conifers';
import { broadleafCrown } from '../encounters/broadleaf';

describe('Valley terrain detail',()=>{
  it('keeps the same tree line on replay, clear of the tracks and all six lanes',()=>{
    const detailed=woodland(false),light=woodland(true);
    expect(light.length).toBeGreaterThan(450);
    expect(light.filter(tree=>tree.deciduous).length).toBeGreaterThan(60);
    expect(light.some(tree=>!tree.deciduous)).toBe(true);
    expect(detailed.slice(0,light.length)).toEqual(light);
    expect(detailed.every(({x,z})=>
      (Math.abs(x)>49||Math.abs(z)>36)&&Math.abs(x-4*Math.sin(z*.07))>=6&&
      Math.abs(z-1.8*Math.sin(x*.08))>=6)).toBe(true);
    const shade=canopyShade(detailed);
    const data=shade.image.data as Uint8Array;
    expect(data[256*512+256]).toBe(0);
    expect(data.some(x=>x>220)).toBe(true);
    const ground=valleySurface(new T.Texture(),units.map(()=>new T.Group()),undefined,shade);
    let releases=0;
    shade.addEventListener('dispose',()=>releases++);
    ground.dispose();ground.map?.dispose();
    expect(releases).toBe(1);
  });

  it('keeps the backdrop outside the height tile and all plant geometry bounded',()=>{
    const ridge=ridgeLine(),position=ridge.geometry.getAttribute('position');
    let nearest=Infinity;
    for(let i=0;i<position.count;i++){
      nearest=Math.min(nearest,Math.max(Math.abs(position.getX(i)),Math.abs(position.getZ(i))));
    }
    expect(nearest).toBeGreaterThanOrEqual(229.99);
    ridge.geometry.dispose();ridge.material.dispose();
    const pines=[23,28,31,48,56].map(n=>pineCrown(n));
    for(const tree of [...pines,broadleafCrown(true),broadleafCrown(false)]){
      tree.computeBoundingBox();
      expect(tree.boundingBox!.max.y).toBeLessThan(pines.includes(tree)?1.04:1.12);
      expect(tree.getAttribute('uv').count).toBe(tree.getAttribute('position').count);
      expect(tree.getAttribute('normal').array.every(Number.isFinite)).toBe(true);
      tree.dispose();
    }
  });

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
