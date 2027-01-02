import { Box3, Mesh } from 'three';
import { describe, expect, it } from 'vitest';
import { names, type Kind } from './battles';
import { craft, parkedHelicopter } from './models';

it('rolls the wheels and tread links from travelled distance and can rewind',()=>{
  const tank=craft({id:0,slot:0,side:'Blue',name:'A1',kind:'tank',hull:122,lane:0,lost:Infinity});
  try{
    const p=tank.hull.geometry.getAttribute('position');
    const start=p.array.slice();
    tank.drive!(1.3);
    const moving=p.array.slice();
    expect(moving.some((x,i)=>Math.abs(x-start[i]!)>.01)).toBe(true);
    tank.drive!(0);
    expect(p.array.every((x,i)=>Math.abs(x-start[i]!)<.00001)).toBe(true);
    tank.drive!(1.3);
    expect(p.array.every((x,i)=>x===moving[i])).toBe(true);
  }finally{
    tank.hull.geometry.dispose();
    tank.hull.material.dispose();
  }
});

// Neutral pose in world units, including the group scale. Keep fittings within
// the same footprint as the model used to lay out each playback lane.
const limits:Record<Kind,[number,number,number,number,number]>={
  // rear, nose, half-width, below pivot, above pivot
  patrol:[2.2,.6,2,.02,1.9],tank:[3.7,6.2,1.9,0,4.4],rover:[2.6,3.9,1.55,0,3.5],
  transport:[3.3,3.5,1.85,0,3.1],helicopter:[5.6,5.3,5.3,1.12,2.1],
  fighter:[5,5.4,3.7,.6,2.2],interceptor:[4.3,4.7,2.7,.53,1.9],bomber:[6.8,7.6,7.5,1.1,3],
  cutter:[4.5,4.5,.9,.56,2.8],frigate:[7.7,7.7,1.6,1,4.9],carrier:[15,13.4,4,1.7,8.4],
};

describe('battle model geometry',()=>{
  it('grounds the helicopter on the Lantern pad and keeps every fitting within its painted circle',()=>{
    const model=parkedHelicopter();
    try{
      model.rotation.y=-2.48;
      model.updateMatrixWorld();
      const bounds=new Box3().setFromObject(model,true);
      expect(bounds.min.y).toBeCloseTo(0,5);
      expect(bounds.max.y).toBeGreaterThan(2.5);
      let radius=0;
      model.traverse(node=>{
        if(!(node instanceof Mesh))return;
        const p=node.geometry.getAttribute('position');
        for(let i=0;i<p.count;i++){
          const x=p.getX(i),z=p.getZ(i);
          radius=Math.max(radius,Math.hypot(x,z));
        }
      });
      expect(radius).toBeGreaterThan(5);
      expect(radius).toBeLessThan(6.5);
    }finally{
      model.traverse(node=>{
        if(node instanceof Mesh){node.geometry.dispose();node.material.dispose();}
      });
    }
  });

  it('keeps every model inside its envelope with a single mesh for all fixed details',()=>{
    for(const kind of Object.keys(names) as Kind[]){
      const {group,walkers,rotor}=craft({id:0,slot:0,side:'Blue',name:'A1',kind,hull:100,lane:0,lost:Infinity});
      const [rear,nose,width,below,above]=limits[kind];
      const {min,max}=new Box3().setFromObject(group,true);
      const extent=[-min.x,max.x,Math.max(-min.z,max.z),-min.y,max.y];
      const envelope=[rear,nose,width,below,above];
      expect(extent.every((n,i)=>Number.isFinite(n)&&n<=envelope[i]!),kind).toBe(true);
      expect(walkers.length).toBe(kind==='patrol'?3:0);
      expect(!!rotor).toBe(kind==='helicopter');
      let meshes=0,triangles=0;
      group.traverse(node=>{
        if(!(node instanceof Mesh))return;
        meshes++;
        const vertices=node.geometry.getAttribute('position').count;
        triangles+=vertices/3;
        expect(vertices%3).toBe(0);
        expect(node.geometry.getAttribute('color').count).toBe(vertices);
        expect(node.geometry.getAttribute('normal').count).toBe(vertices);
        for(const attr of ['position','normal','color']){
          expect(node.geometry.getAttribute(attr).array.every(Number.isFinite),kind+' '+attr).toBe(true);
        }
        node.geometry.dispose();
        node.material.dispose();
      });
      expect(meshes,kind).toBe(1+walkers.length*5+Number(!!rotor));
      // The fallback draws every triangle in software, even when details
      // are baked into one Three.js mesh.
      expect(triangles,kind).toBeLessThanOrEqual(kind==='patrol'?11000:kind==='tank'?6500:2800);
    }
  });
});
