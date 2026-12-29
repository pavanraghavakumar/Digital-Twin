import { BufferGeometry, DoubleSide, Float32BufferAttribute, Mesh, MeshBasicMaterial } from 'three';
import { pose, type Simulation } from './battles';

// Precompute the practice tyre impressions in time order. Scrubbing in
// either direction changes just the draw range of one mesh. No wall clock,
// trail history or samples from another trial can affect a replay.
export function snowTracks(sim:Simulation,height:(x:number,z:number)=>number){
  const points:number[]=[],indices:number[]=[],counts:number[]=[0];
  const vehicles=sim.units.filter(u=>u.kind==='tank'||u.kind==='rover'||u.kind==='transport');
  const steps=sim.battle.seconds*2;
  const last=vehicles.map(u=>pose(sim,u,0));
  for(let step=1;step<=steps;step++){
    for(const [i,u] of vehicles.entries()){
      const a=last[i]!,b=pose(sim,u,step/2);
      if(Math.hypot(a.x-b.x,a.z-b.z)<.02)continue;
      const scale=u.kind==='tank'?1:u.kind==='rover'?.79:.96;
      const halfWidth=u.kind==='tank'?.37:.22;
      for(const side of [-1,1]){
        const start=points.length/3;
        for(const p of [a,b])for(const edge of [-1,1]){
          const across=(1.39*side+edge*halfWidth)*scale;
          const x=p.x+across*Math.sin(p.yaw),z=p.z+across*Math.cos(p.yaw);
          points.push(x,height(x,z)+.026,z);
        }
        indices.push(start,start+1,start+2,start+1,start+2,start+3);
      }
      last[i]=b;
    }
    counts.push(indices.length);
  }
  const surface=new BufferGeometry();
  surface.setAttribute('position',new Float32BufferAttribute(points,3));
  surface.setIndex(indices);
  surface.setDrawRange(0,0);
  const material=new MeshBasicMaterial({
    color:0x354961,transparent:true,opacity:.27,depthWrite:false,side:DoubleSide,
    polygonOffset:true,polygonOffsetFactor:-1,forceSinglePass:true,
  });
  const mesh=new Mesh(surface,material);
  mesh.renderOrder=-1;
  return {sim,mesh,seek:(seconds:number)=>{
    surface.setDrawRange(0,counts[Math.min(steps,Math.max(0,Math.floor(seconds*2)))]!);
  },dispose:()=>{surface.dispose();material.dispose();}};
}
