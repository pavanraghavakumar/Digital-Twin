import * as T from 'three';
import type { Parts } from './models';

// The lower run moves backwards at road speed, the upper run forwards.
const half=3.04,r=.54,straight=half*2,arc=Math.PI*r;
export const beltLength=2*(straight+arc);
const links=68,pitch=beltLength/links;
export function linkPose(distance:number){
  const s=T.MathUtils.euclideanModulo(distance,beltLength);
  if(s<straight)return {x:half-s,y:.06,angle:0};
  if(s<straight+arc){
    const angle=(s-straight)/r;
    return {x:-half-r*Math.sin(angle),y:.6-r*Math.cos(angle),angle:-angle};
  }
  if(s<2*straight+arc)return {x:s-straight-arc-half,y:1.14,angle:-Math.PI};
  const angle=(s-2*straight-arc)/r;
  return {x:half+r*Math.sin(angle),y:.6+r*Math.cos(angle),angle:-Math.PI-angle};
}

// Keep one hull draw. Rebuild each moving vertex range from rest for
// deterministic playback, including seeks and changes of speed.
export class RunningGear {
  private readonly ranges:{first:number;last:number;x:number;y:number;angle:number;offset?:number}[]=[];

  belt(parts:Parts,z:number){
    for(let j=0;j<links;j++){
      const offset=j*pitch,{x,y,angle}=linkPose(offset);
      const first=parts.vertexCount;
      parts.box(j%4===1?'#565449':j%3?'#45433d':'#383934',x,y,z,pitch*.86,.094,.815,0,0,angle);
      this.ranges.push({first,last:parts.vertexCount,x,y,angle,offset});
    }
  }

  wheel(first:number,last:number,x:number){
    this.ranges.push({first,last,x,y:.6,angle:0});
  }

  bind(geometry:T.BufferGeometry){
    const points=geometry.getAttribute('position') as T.BufferAttribute;
    const normals=geometry.getAttribute('normal') as T.BufferAttribute;
    const ranges=this.ranges.map(range=>{
      const start=3*range.first,end=3*range.last;
      return {...range,start,rest:points.array.slice(start,end),normal:normals.array.slice(start,end)};
    });
    let previous=0;
    return (distance:number)=>{
      if(distance===previous)return;
      previous=distance;
      for(const {start,rest,normal,x,y,angle,offset} of ranges){
        const pose=offset===undefined?{x,y,angle:-distance/.59}:linkPose(offset+distance);
        const c=Math.cos(pose.angle-angle),s=Math.sin(pose.angle-angle);
        for(let i=0;i<rest.length;i+=3){
          const dx=rest[i]!-x,dy=rest[i+1]!-y,nx=normal[i]!,ny=normal[i+1]!;
          points.array[start+i]=pose.x+dx*c-dy*s;
          points.array[start+i+1]=pose.y+dx*s+dy*c;
          normals.array[start+i]=nx*c-ny*s;
          normals.array[start+i+1]=nx*s+ny*c;
        }
      }
      // Include any simultaneous turret update in the same upload.
      for(const buffer of [points,normals]){
        buffer.clearUpdateRanges();
        buffer.needsUpdate=true;
      }
    };
  }
}
