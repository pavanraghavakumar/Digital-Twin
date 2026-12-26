import { Vector3, type Camera, type Matrix4 } from 'three';

interface Location {x:number;y:number;z:number}

// The same test works for a camera inside the trees, a high overview and
// a manually rotated close-up. Only remove scenery between eye and vehicle.
export function sightlines(eye:Location,vehicles:readonly Location[]){
  const rays=vehicles.map(point=>{
    const x=point.x-eye.x,y=point.y+1.8-eye.y,z=point.z-eye.z;
    return {x,y,z,norm:Math.max(.0001,x*x+y*y+z*z)};
  });
  return (centre:Location,radius:number)=>{
    const x=centre.x-eye.x,y=centre.y-eye.y,z=centre.z-eye.z;
    if(x*x+y*y+z*z<radius*radius)return true;
    for(const ray of rays){
      const f=(x*ray.x+y*ray.y+z*ray.z)/ray.norm;
      if(f<0||f>1)continue;
      const dx=x-ray.x*f,dy=y-ray.y*f,dz=z-ray.z*f;
      // Widen the ray towards the model so the hull and the label stay clear.
      if(dx*dx+dy*dy+dz*dz < (radius+f*5.8)**2)return true;
    }
    return false;
  };
}

export interface Anchor {name:string;blue:boolean;left:number;top:number;visible:boolean}

// At a steep camera angle a world-space point above the turret projects onto
// the hull itself. Project the local hull corners and turret instead, including
// the slope of the terrain, then leave a small gap in CSS pixels.
const outline=[
  new Vector3(0,4.4,0),new Vector3(6.2,2.3,0),
  ...[-3.7,3.7].flatMap(x=>[-1.9,1.9].flatMap(z=>[0,2.35].map(y=>new Vector3(x,y,z)))),
];
export function vehicleLabel(world:Matrix4,camera:Camera,height:number){
  const point=new Vector3(0,1.5,0).applyMatrix4(world).project(camera);
  const left=50+point.x*50;
  const visible=Math.abs(point.z)<1 && Math.abs(point.x)<.98 && Math.abs(point.y)<.98;
  let top=point.y;
  for(const corner of outline){
    point.copy(corner).applyMatrix4(world).project(camera);
    if(Math.abs(point.z)<1)top=Math.max(top,point.y);
  }
  return {left,top:50-top*50-400/Math.max(height,1),visible};
}

// Use CSS pixels for label spacing, independent of the WebGL drawing buffer.
export function separateLabels(anchors:Anchor[],width:number,height:number,focused?:string){
  const placed:Anchor[]=[];
  const spacing=width<530?59:75;
  for(const tag of [...anchors].sort((a,b)=>Number(b.name===focused)-Number(a.name===focused))){
    if(!tag.visible||width<spacing||height<80){tag.visible=false;continue;}
    const x=Math.max(spacing/2,Math.min(width-spacing/2,tag.left*width/100));
    const y=Math.min(height-54,tag.top*height/100);
    tag.left=100*x/width;
    tag.visible=false;
    for(let offset=0;offset<=87;offset+=29){
      const top=y-offset;
      if(top<30)break;
      // On narrow side views the distant row can be a few pixels too close.
      // Prefer a small horizontal nudge to stacking a label far above its tank.
      const centre=[x,x-6,x+6,x-12,x+12].find(candidate=>
        candidate>=spacing/2 && candidate<=width-spacing/2 &&
        !placed.some(other=>Math.abs(other.left*width/100-candidate)<spacing&&Math.abs(other.top*height/100-top)<28));
      if(centre===undefined)continue;
      tag.left=100*centre/width;
      tag.top=top*100/height;
      tag.visible=true;
      placed.push(tag);
      break;
    }
  }
  return anchors;
}
