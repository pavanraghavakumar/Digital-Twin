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
      if(placed.some(other=>Math.abs(other.left*width/100-x)<spacing&&Math.abs(other.top*height/100-top)<28))continue;
      tag.top=top*100/height;
      tag.visible=true;
      placed.push(tag);
      break;
    }
  }
  return anchors;
}
