import type {BufferGeometry,Color} from 'three';

/**
 * A small orthographic depth buffer in model space. Bake the reduction in
 * skylight under overhangs and beside tall fittings into the vertex colours.
 * No extra geometry, render passes or persistent maps, including in CPU mode.
 */
export function bakeSkyOcclusion(geo:BufferGeometry,glass:Color) {
  geo.computeBoundingBox();
  const {min,max}=geo.boundingBox!;
  const pos=geo.getAttribute('position'), rgb=geo.getAttribute('color');
  const extent=Math.max(max.x-min.x,max.z-min.z);
  if(!pos.count || !Number.isFinite(extent) || extent<=0 || max.y<=min.y)return;
  const size=48,scale=(size-3)/extent;
  const heights=new Float32Array(size*size).fill(-Infinity);
  const x=(i:number)=>1+(pos.getX(i)-min.x)*scale;
  const z=(i:number)=>1+(pos.getZ(i)-min.z)*scale;
  // Parts.mesh merges non-indexed triangles. Evaluate the actual sloping
  // surface at each grid point, never the rectangle around the triangle.
  for(let i=0;i<pos.count;i+=3){
    const x0=x(i),z0=z(i),x1=x(i+1),z1=z(i+1),x2=x(i+2),z2=z(i+2);
    const dx=x1-x0,dz=z1-z0,ex=x2-x0,ez=z2-z0;
    const det=dx*ez-ex*dz;
    if(Math.abs(det)<1e-7)continue;
    const y=pos.getY(i),dy=pos.getY(i+1)-y,ey=pos.getY(i+2)-y;
    const left=Math.ceil(Math.min(x0,x1,x2)),right=Math.max(x0,x1,x2);
    const near=Math.ceil(Math.min(z0,z1,z2)),far=Math.max(z0,z1,z2);
    for(let v=near;v<=far;v++)for(let u=left;u<=right;u++){
      const a=((u-x0)*ez-(v-z0)*ex)/det,b=(dx*(v-z0)-dz*(u-x0))/det;
      if(a<0||b<0||a+b>1)continue;
      const cell=v*size+u;
      heights[cell]=Math.max(heights[cell]!,y+a*dy+b*ey);
    }
  }
  const offsets=[0,-1,1,-size,size,-size-1,-size+1,size-1,size+1];
  for(let i=0;i<pos.count;i++){
    const r=rgb.getX(i),g=rgb.getY(i),b=rgb.getZ(i);
    // The shader recognises the exact glass colour. Preserve this palette
    // and the bright identification colours on both teams.
    if(Math.abs(r-glass.r)+Math.abs(g-glass.g)+Math.abs(b-glass.b)<.0001 ||
        Math.max(r,g,b)-Math.min(r,g,b)>.25)continue;
    const cell=Math.round(z(i))*size+Math.round(x(i)),y=pos.getY(i);
    let obscured=0;
    for(const offset of offsets){
      const rise=(heights[cell+offset]!-y)*scale;
      if(rise>.23)obscured+=Math.min(1,(rise-.23)/(offset===0?.85:2.5));
    }
    const blocked=obscured/offsets.length;
    rgb.setXYZ(i,r*(1-.40*blocked),g*(1-.37*blocked),b*(1-.32*blocked));
  }
}
