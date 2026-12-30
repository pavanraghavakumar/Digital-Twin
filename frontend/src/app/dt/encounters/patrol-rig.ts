import type { Pose } from './battles';

// Shared by the practice models and the clock-driven playback. Keep these
// transforms independent of the WebGL renderer so the blueprint agrees too.
const formation=[[-.11,0],[-.23,-1.46],[-.18,1.46],[-.82,-.73],[-.73,.72]] as const;
export const rig={hip:.91,shoulder:.489,lean:-.07,raise:.42,reach:.592,lift:.102,offset:.09};
export function placeInPatrol(id:number,index:number){
  const [x,z]=formation[index]!;
  return {x,z,scale:index===0?1:1-(index*3+id)%5*.012};
}

export function patrolFrames(id:number,from:Pose,to:Pose){
  // Undo the terrain and facing rotation (YZX) of the model group.
  const cy=Math.cos(from.yaw),sy=Math.sin(from.yaw);
  const cp=Math.cos(from.pitch),sp=Math.sin(from.pitch);
  const cb=Math.cos(from.bank),sb=Math.sin(from.bank);
  const dx=to.x-from.x,dy=to.y-from.y,dz=to.z-from.z;
  const ahead=cy*dx-sy*dz,side=sy*dx+cy*dz,up=cp*dy-sp*ahead;
  const tx=cp*ahead+sp*dy,ty=cb*up+sb*side,tz=cb*side-sb*up;
  const shoulderX=-rig.shoulder*Math.sin(rig.lean);
  const shoulderY=rig.hip+rig.shoulder*Math.cos(rig.lean);

  return formation.map((_,index)=>{
    const {x,z,scale}=placeInPatrol(id,index);
    // The prop lies slightly to the right of the spine, above the arms'
    // common hinge. Solve both rotations before locating its actual tip.
    const ax=(tx-x)/scale,az=(tz-z)/scale;
    const forward=Math.sqrt(Math.max(0,ax*ax+az*az-rig.offset**2));
    const turn=Math.atan2(-az,ax)+Math.atan2(rig.offset,forward);
    const rise=ty/scale-shoulderY,run=forward-shoulderX;
    const elevation=Math.atan2(rise,run)-Math.asin(rig.lift/Math.max(rig.lift,Math.hypot(run,rise)));
    const tipX=shoulderX+rig.reach*Math.cos(elevation)-rig.lift*Math.sin(elevation);
    const tipY=shoulderY+rig.reach*Math.sin(elevation)+rig.lift*Math.cos(elevation);
    const lx=x+scale*(tipX*Math.cos(turn)+rig.offset*Math.sin(turn));
    const ly=scale*tipY,lz=z+scale*(rig.offset*Math.cos(turn)-tipX*Math.sin(turn));
    const vertical=cb*ly-sb*lz,depth=sb*ly+cb*lz;
    const local=cp*lx-sp*vertical;
    const tip={x:from.x+cy*local+sy*depth,y:from.y+sp*lx+cp*vertical,z:from.z+cy*depth-sy*local};
    return {turn,elevation,tip};
  });
}

// A single scored exchange has a lead and one staggered supporting gesture.
// Only a front figure on the open side joins in. Rear figures stay clear.
export function supportBeat(turn:number){
  return {index:turn>=0?1:2,delay:.18};
}
