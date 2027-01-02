import * as T from 'three';
import { foliage } from '../foliage';
import { footprintGeometry, footprintMaterial } from '../geography/contact-shadow';

type Shape='block'|'drum'|'roof'|'canopy'|'crown'|'rock'|'shadow'|'ring';
export type Spot=[number,number];
export const charcoal=0x34464e, steel=0x728d94, white=0xf4f1e6, amber=0xffba39,
  ocean=0x167990, pool=0x5ccfd4, light=0xc5d6ce, orange=0xdf6336, navy=0x19415b;

/** A small palette shared by the instanced landscape, equipment and moving work indicators. */
export class Materials {
  // Shared fittings can outlive an individual station when its layout is rebuilt.
  private readonly fittings=new Set<{dispose():void}>();
  own<T extends {dispose():void}>(value:T){this.fittings.add(value);return value;}
  readonly paint=new T.MeshStandardMaterial({roughness:.88,flatShading:true});
  readonly ground=new T.MeshLambertMaterial({vertexColors:true});
  readonly leaves=new T.MeshLambertMaterial({vertexColors:true,side:T.DoubleSide});
  readonly flat=new T.MeshBasicMaterial({side:T.DoubleSide});
  readonly shade=footprintMaterial();
  readonly geometry={
    block:new T.BoxGeometry(),
    drum:new T.CylinderGeometry(.5,.5,1,12),
    roof:new T.CylinderGeometry(.025,.5,1,4).rotateY(Math.PI/4).scale(Math.SQRT2,1,Math.SQRT2),
    canopy:foliage(true).scale(.5,.5,.5),
    crown:foliage().scale(.5,.5,.5),
    rock:new T.IcosahedronGeometry(.5,0),
    shadow:footprintGeometry(),
    ring:new T.RingGeometry(.45,.5,48).rotateX(-Math.PI/2),
  };
  dispose(){
    for(const item of this.fittings)item.dispose();
    this.fittings.clear();
    for(const shape of Object.values(this.geometry))shape.dispose();
    for(const material of [this.paint,this.ground,this.flat,this.shade,this.leaves])material.dispose();
  }
}

interface Instance {matrix:T.Matrix4; paint:number}
export class Kit {
  private readonly objects=new Map<Shape,Instance[]>();
  private frame=new T.Matrix4();
  private readonly position=new T.Vector3();
  private readonly size=new T.Vector3();
  private readonly rotation=new T.Quaternion();
  private readonly angles=new T.Euler();
  constructor(private readonly palette:Materials){}
  at(x:number,z:number,y:number,angle:number,build:()=>void){
    const prior=this.frame;
    this.frame=prior.clone().multiply(new T.Matrix4().makeRotationY(angle).setPosition(x,y,z));
    build();
    this.frame=prior;
  }
  // x and z locate the footprint in the horizontal plane. y is its base.
  part(shape:Shape,x:number,z:number,w:number,d:number,h:number,y:number,paint:number,yaw=0,roll=0){
    const matrix=new T.Matrix4().compose(this.position.set(x,y+h/2,z),
      this.rotation.setFromEuler(this.angles.set(0,yaw,roll)),this.size.set(w,h,d)).premultiply(this.frame);
    const pieces=this.objects.get(shape)??[];
    pieces.push({matrix,paint});this.objects.set(shape,pieces);
  }
  box(x:number,z:number,w:number,d:number,h:number,y:number,paint:number,angle=0){
    this.part('block',x,z,w,d,h,y,paint,angle);
  }
  post(x:number,z:number,w:number,h:number,y:number,paint:number){
    this.part('drum',x,z,w,w,h,y,paint);
  }
  shadow(x:number,z:number,w:number,d:number,y=.12){
    this.part('shadow',x+.38,z+.33,w,d,.01,y,0x102734);
  }
  link(a:Spot,b:Spot,width:number,h:number,y:number,paint:number){
    const dx=b[0]-a[0],dz=b[1]-a[1];
    this.box(a[0]+dx/2,a[1]+dz/2,width,Math.hypot(dx,dz)+.06,h,y,paint,Math.atan2(dx,dz));
  }
  finish(){
    const group=new T.Group(),color=new T.Color();
    for(const [shape,pieces] of this.objects){
      const material=shape==='shadow'?this.palette.shade:shape==='ring'?this.palette.flat:
        shape==='crown'||shape==='canopy'?this.palette.leaves:this.palette.paint;
      const mesh=new T.InstancedMesh(this.palette.geometry[shape],material,pieces.length);
      pieces.forEach((piece,i)=>{
        mesh.setMatrixAt(i,piece.matrix);mesh.setColorAt(i,color.setHex(piece.paint));
      });
      group.add(mesh);
    }
    this.objects.clear();
    return group;
  }
}

export function discard(group:T.Group){
  group.removeFromParent();
  group.traverse(object=>{if(object instanceof T.InstancedMesh)object.dispose();});
  group.clear();
}

export function randomFor(name:string){
  let state=3299;
  for(const char of name)state=(Math.imul(state,31)+char.charCodeAt(0))>>>0;
  return ()=>{state=(Math.imul(1664525,state)+1013904223)>>>0;return state/4294967296;};
}
