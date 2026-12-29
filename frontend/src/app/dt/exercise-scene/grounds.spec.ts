import { Box3, InstancedMesh, Matrix4, Vector3, type Group } from 'three';
import { describe, expect, it } from 'vitest';
import { discard, Materials } from './kit';
import { landscapes, type Landscape, type Site } from './locations';
import { landscape } from './terrain';

function occupied(group:Group,x:number,z:number){
  // Ignore the floor, shadows and paint. Check full extents, including an
  // overhanging roof whose origin would lie outside this rectangle.
  const space=new Box3(new Vector3(x-1.5,.28,z-1.5),new Vector3(x+1.5,10,z+1.5));
  const world=new Box3(),matrix=new Matrix4();
  for(const mesh of group.children){
    if(!(mesh instanceof InstancedMesh))continue;
    mesh.geometry.computeBoundingBox();
    for(let i=0;i<mesh.count;i++){
      mesh.getMatrixAt(i,matrix);
      if(world.copy(mesh.geometry.boundingBox!).applyMatrix4(matrix).intersectsBox(space))return true;
    }
  }
  return false;
}

describe('Illustrative training grounds',()=>{
  it.each(Object.keys(landscapes) as Landscape[])('batches %s scenery by shared shape',area=>{
    const palette=new Materials(),group=landscape(area,palette,[],true);
    try{
      const shapes=group.children.map(child=>{
        if(!(child instanceof InstancedMesh))throw Error('Unbatched scenery');
        return child.geometry;
      });
      expect(shapes.length).toBeGreaterThan(0);
      expect(new Set(shapes).size).toBe(shapes.length);
      expect(Object.values(palette.geometry)).toEqual(expect.arrayContaining(shapes));
    }finally{discard(group);palette.dispose();}
  });

  it.each([
    {area:'TRAIL',x:25,z:19,index:7,resource:'team'},
    {area:'DEPOT',x:11,z:26.4,index:22,resource:'transport'},
    {area:'DEPOT',x:-37,z:-23.95,index:18,resource:'team'},
    {area:'DEPOT',x:44,z:24.2,index:20,resource:'transport'},
    {area:'DEPOT',x:-38.9,z:-10.85,index:12,resource:'team'},
    {area:'DEPOT',x:-7.5,z:21.7,index:9,resource:'transport'},
    {area:'FLOOD',x:39.8,z:22,index:6,resource:undefined},
  ] as const)('leaves the footprint of $area record $index clear',({area,x,z,index,resource})=>{
    const site:Site={key:area+'-'+index,index,resource,label:'Example',height:0,yaw:null,
      x:(x+50)*10,y:(35-z)*10,status:'Baseline',tone:'unknown'};
    const palette=new Materials(),empty=landscape(area,palette,[],true),marked=landscape(area,palette,[site],true);
    try{
      expect(occupied(empty,x,z)).toBe(true);
      expect(occupied(marked,x,z)).toBe(false);
    }finally{discard(empty);discard(marked);palette.dispose();}
  });
});
