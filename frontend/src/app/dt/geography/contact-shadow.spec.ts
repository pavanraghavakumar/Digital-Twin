import { expect, it } from 'vitest';
import { footprintGeometry, footprintMaterial } from './contact-shadow';

it('fades contact shadows to a transparent rim without extra triangles, textures or depth writes',()=>{
  const geometry=footprintGeometry(),material=footprintMaterial();
  try{
    expect(geometry.getIndex()?.count).toBe(16*3);
    expect(geometry.hasAttribute('uv')).toBe(false);
    const color=geometry.getAttribute('color');
    expect(color.array.byteLength).toBeLessThanOrEqual(color.count*2*Float32Array.BYTES_PER_ELEMENT);
    expect(color.getW(0)).toBe(1);
    for(let i=1;i<color.count;i++)expect(color.getW(i)).toBe(0);
    expect(material).toMatchObject({vertexColors:true,transparent:true,depthWrite:false,map:null});
  }finally{
    geometry.dispose();
    material.dispose();
  }
});
