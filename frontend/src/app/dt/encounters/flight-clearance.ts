import type { Kind, Pose } from './battles';

// Conservative local bounds for the visual models, including rotor disks.
// Keep the animation sampler independent of Three.js and the hardware profile.
const hull:Record<Kind,[number,number,number,number]>={
  fighter:[5.4,3.7,1.4,.8],interceptor:[4.7,2.7,1.22,.69],bomber:[7.6,7.5,2.05,.95],
  helicopter:[5.6,5.6,1.61,.5],carrier:[15,4,4.55,3.85],frigate:[7.7,2.1,3.25,1.65],
  cutter:[4.5,1.1,1.68,1.12],transport:[3.5,1.85,1.55,1.55],tank:[6.2,1.9,2.2,2.2],
  rover:[3.9,1.55,1.75,1.75],patrol:[2.75,2,.96,.94],
};

export function envelope(kind:Kind,p:Pose){
  const [length,width,centre,height]=hull[kind];
  const cy=Math.cos(p.yaw),sy=Math.sin(p.yaw),cb=Math.cos(p.bank),sb=Math.sin(p.bank);
  const cp=Math.cos(p.pitch),sp=Math.sin(p.pitch);
  // Project the local axes in the same YZX order as the viewer.
  const upX=sy*sb-cy*sp*cb,upY=cp*cb,upZ=cy*sb+sy*sp*cb;
  return {
    x:p.x+centre*upX,y:p.y+centre*upY,z:p.z+centre*upZ,
    dx:length*Math.abs(cy*cp)+height*Math.abs(upX)+width*Math.abs(sy*cb+cy*sp*sb),
    dy:length*Math.abs(sp)+height*Math.abs(upY)+width*Math.abs(cp*sb),
    dz:length*Math.abs(sy*cp)+height*Math.abs(upZ)+width*Math.abs(cy*cb-sy*sp*sb),
  };
}
export type Bounds=ReturnType<typeof envelope>;
export function overlaps(a:Bounds,b:Bounds){
  return Math.abs(a.x-b.x)<a.dx+b.dx+.32 && Math.abs(a.z-b.z)<a.dz+b.dz+.32 &&
    Math.abs(a.y-b.y)<a.dy+b.dy+.32;
}
