import { describe,expect,it } from 'vitest';
import * as T from 'three';
import { battles } from './battles';
import { oceanSurface,rippleField } from './sea-surface';

describe('replayable sea surface',()=>{
  it('uses bounded deterministic texture data with filtering for distant water',()=>{
    const a=rippleField(),b=rippleField();
    expect(a.image.data?.byteLength).toBe(65536);
    expect(a.image.data).toEqual(b.image.data);
    expect(new Set(a.image.data as Uint8Array).size).toBeGreaterThan(150);
    expect(a.wrapS).toBe(T.RepeatWrapping);
    expect(a.wrapT).toBe(T.RepeatWrapping);
    expect(a.generateMipmaps).toBe(true);
    expect(a.minFilter).toBe(T.LinearMipmapLinearFilter);
    a.dispose();b.dispose();
  });

  it('uses the same clock for the surface and bow waves across night, day, storm and rewind',()=>{
    const map=rippleField(),clock={value:0};
    for(const battle of battles.filter(b=>b.domain==='Sea')){
      const {surface,wake}=oceanSurface(battle,clock,'#aaddff',map);
      for(const t of [0,24.5,31,24.5,0]){
        clock.value=t;
        for(const material of [surface,wake]){
          expect(material.uniforms['clock']!.value).toBe(t);
          expect(material.uniforms['storm']!.value).toBe(battle.id==='storm'?2.8:1);
          expect(material.uniforms['ripples']!.value).toBe(map);
        }
      }
      expect(wake.depthWrite).toBe(false);
      expect(wake.transparent).toBe(true);
      surface.dispose();wake.dispose();
    }
    map.dispose();
  });
});
