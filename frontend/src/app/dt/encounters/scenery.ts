import { Matrix4, type InstancedMesh } from 'three';

interface Location {x:number;y:number;z:number}

// A camera can be above the ground at both ends and still look straight
// into a ridge. Raise only the eye enough to see over intervening terrain.
export function eyeHeight(eye:Location,target:Location,ground:(x:number,z:number)=>number){
  const dx=eye.x-target.x,dz=eye.z-target.z;
  const steps=Math.max(1,Math.ceil(Math.hypot(dx,dz)/3));
  let height=eye.y;
  for(let i=Math.max(1,Math.ceil(steps*.06));i<=steps;i++){
    const f=i/steps;
    const floor=ground(target.x+dx*f,target.z+dz*f);
    height=Math.max(height,target.y+(floor+.3-target.y)/f+2.2);
  }
  return height;
}

// Test the segment between the eye and each subject. Use separate radii for
// low, wide rocks so flying over the coastline does not erase whole islands.
export function sightlines(eye:Location,subjects:readonly Location[],lift=1.8,spread=5.8){
  const rays=subjects.map(point=>{
    const x=point.x-eye.x,y=point.y+lift-eye.y,z=point.z-eye.z;
    return {x,y,z,norm:Math.max(.0001,x*x+y*y+z*z)};
  });
  return (centre:Location,width:number,height=width,depth=width)=>{
    const x=centre.x-eye.x,y=centre.y-eye.y,z=centre.z-eye.z;
    if((x/width)**2+(y/height)**2+(z/depth)**2<1)return true;
    for(const ray of rays){
      const f=(x*ray.x+y*ray.y+z*ray.z)/ray.norm;
      if(f<0||f>1)continue;
      const pad=f*spread;
      const dx=(x-ray.x*f)/(width+pad),dy=(y-ray.y*f)/(height+pad),dz=(z-ray.z*f)/(depth+pad);
      if(dx*dx+dy*dy+dz*dz<1)return true;
    }
    return false;
  };
}

interface Part {mesh:InstancedMesh;index:number;matrix:Matrix4}
interface Cluster extends Location {width:number;height:number;depth:number;hidden:boolean;parts:Part[]}

// Remove the entire prop (including all the crowns of one tree) only while
// it obscures a model. Keep the original transforms for a seek or orbit.
export class Scenery {
  private readonly clusters:Cluster[]=[];
  private readonly buried=new Matrix4().makeTranslation(0,-600,0);

  cluster(x:number,y:number,z:number,width:number,height=width,depth=width){
    const parts:Part[]=[];
    this.clusters.push({x,y,z,width,height,depth,hidden:false,parts});
    return (mesh:InstancedMesh,index:number,matrix:Matrix4)=>parts.push({mesh,index,matrix});
  }

  clear(eye:Location,subjects:readonly Location[],lift=1.8,spread=5.8){
    const blocked=sightlines(eye,subjects,lift,spread);
    const changed=new Set<InstancedMesh>();
    for(const item of this.clusters){
      const hidden=blocked(item,item.width,item.height,item.depth);
      if(hidden===item.hidden)continue;
      item.hidden=hidden;
      for(const {mesh,index,matrix} of item.parts){
        mesh.setMatrixAt(index,hidden?this.buried:matrix);
        changed.add(mesh);
      }
    }
    changed.forEach(mesh=>mesh.instanceMatrix.needsUpdate=true);
  }
}
