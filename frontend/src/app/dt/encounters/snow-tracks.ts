import { BufferGeometry, DoubleSide, Float32BufferAttribute, Mesh, MeshBasicMaterial } from 'three';
import { durationOf, pose, type Simulation } from './battles';

// Precompute the practice tyre impressions in time order. Scrubbing in
// either direction changes just the draw range of one mesh. No wall clock,
// trail history or samples from another trial can affect a replay.
export function snowTracks(sim:Simulation,height:(x:number,z:number)=>number){
  const points:number[]=[],indices:number[]=[],uv:number[]=[],counts:number[]=[0];
  const vehicles=sim.units.filter(u=>u.kind==='tank'||u.kind==='rover'||u.kind==='transport');
  const steps=durationOf(sim)*2;
  const last=vehicles.map(u=>pose(sim,u,0));
  const distances=vehicles.map(()=>0);
  for(let step=1;step<=steps;step++){
    for(const [i,u] of vehicles.entries()){
      const a=last[i]!,b=pose(sim,u,step/2);
      const travelled=Math.hypot(a.x-b.x,a.z-b.z);
      if(travelled<.02)continue;
      const scale=u.kind==='tank'?1:u.kind==='rover'?.79:.96;
      const halfWidth=u.kind==='tank'?.37:.22;
      for(const side of [-1,1]){
        const start=points.length/3;
        for(const p of [a,b])for(const edge of [-1,1]){
          const across=(1.39*side+edge*halfWidth)*scale;
          const x=p.x+across*Math.sin(p.yaw),z=p.z+across*Math.cos(p.yaw);
          points.push(x,height(x,z)+.026,z);
          uv.push((1+edge)*.5,(distances[i]!+(p===b?travelled:0))/(u.kind==='tank'?.32:.22));
        }
        indices.push(start,start+1,start+2,start+1,start+2,start+3);
      }
      last[i]=b;
      distances[i]=distances[i]!+travelled;
    }
    counts.push(indices.length);
  }
  const surface=new BufferGeometry();
  surface.setAttribute('position',new Float32BufferAttribute(points,3));
  surface.setAttribute('uv',new Float32BufferAttribute(uv,2));
  surface.setIndex(indices);
  surface.setDrawRange(0,0);
  const material=new MeshBasicMaterial({
    color:sim.battle.id==='snow'?0x354961:0x2b1a0f,transparent:true,opacity:sim.battle.id==='snow'?.27:.33,depthWrite:false,side:DoubleSide,
    polygonOffset:true,polygonOffsetFactor:-1,forceSinglePass:true,
  });
  // Keep the tread pitch fixed in world space, even when a vehicle stops.
  // Fade the fine pattern at distance so oblique camera moves do not shimmer.
  material.onBeforeCompile=shader=>{
    shader.vertexShader='varying vec2 mark;\n'+shader.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\nmark=uv;');
    shader.fragmentShader='varying vec2 mark;\n'+shader.fragmentShader.replace('#include <color_fragment>',`
      #include <color_fragment>
      float edge=abs(mark.x-.5)*2.;
      float tooth=abs(fract(mark.y+edge*.33)-.5);
      float wear=sin(mark.y*2.47+mark.x*28.)*sin(mark.y*1.05-mark.x*15.);
      float groove=1.-smoothstep(.16,.29,tooth);
      float detail=1.-smoothstep(.22,.83,fwidth(mark.y));
      diffuseColor.a*=(1.-smoothstep(.63,1.,edge+.11*wear))*mix(.79,.51+.7*groove+.13*wear,detail);
    `);
  };
  const mesh=new Mesh(surface,material);
  mesh.renderOrder=-1;
  return {sim,mesh,seek:(seconds:number)=>{
    surface.setDrawRange(0,counts[Math.min(steps,Math.max(0,Math.floor(seconds*2)))]!);
  },dispose:()=>{surface.dispose();material.dispose();}};
}
