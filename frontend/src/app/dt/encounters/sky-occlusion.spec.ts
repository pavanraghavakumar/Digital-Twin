import {describe,expect,it} from 'vitest';
import {BufferGeometry,Color,Float32BufferAttribute} from 'three';
import {bakeSkyOcclusion} from './sky-occlusion';

describe('ambient shading on the assembled model',()=>{
  it('shades sheltered metal while preserving glass, identification marks and the silhouette',()=>{
    const glass=new Color(.18,.2,.22);
    const geometry=new BufferGeometry();
    const points=[0,1,0, 0,1,2, 2,1,0, .3,0,.3, .3,0,.4, .4,0,.3,
      1.7,0,1.7, 1.7,0,1.9, 1.9,0,1.7];
    const position=new Float32BufferAttribute(points,3);
    const colors=new Float32BufferAttribute([...Array(12).fill(.5),...glass.toArray(),0,0,1,...Array(9).fill(.5)],3);
    geometry.setAttribute('position',position).setAttribute('color',colors);
    const shape=position.array.slice(), before=colors.array.slice();
    bakeSkyOcclusion(geometry,glass);
    expect(position.array).toEqual(shape);
    expect(colors.array.slice(0,9)).toEqual(before.slice(0,9));
    for(const channel of colors.array.slice(9,12)){
      expect(channel).toBeGreaterThan(.29);
      expect(channel).toBeLessThan(.4);
    }
    expect(colors.array.slice(12)).toEqual(before.slice(12));
  });
});
