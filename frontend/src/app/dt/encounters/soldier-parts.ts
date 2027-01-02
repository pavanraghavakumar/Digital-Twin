import * as T from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { bakeSkyOcclusion } from './sky-occlusion';

export type Point=[number,number,number];
export type Section=[height:number,front:number,back:number,halfWidth:number];
export type Finish='plain'|'cloth'|'steel'|'lens'|'skin'|'webbing';
const finishes:Record<Finish,number>={plain:0,cloth:1,steel:2,lens:3,skin:4,webbing:5};
const up=new T.Vector3(0,1,0);
const power=(v:number,k:number)=>Math.sign(v)*Math.pow(Math.abs(v),k);

// The profile stations are in millimetres. Each row describes one closed
// contour. Keep shared normals along the sides and a sharp lip at the caps.
function profile(rows:Section[],sides:number,round:number,fold:number){
  const points:number[]=[],indices:number[]=[];
  for(const [j,[y,front,back,width]] of rows.entries()){
    for(let i=0;i<sides;i++){
      const a=i*2*Math.PI/sides;
      const k=j*sides+i,next=j*sides+(i+1)%sides;
      const crease=fold&&j&&j<rows.length-1?fold*Math.sin(a*2+j*1.87):0;
      points.push((front+back+(front-back)*power(Math.cos(a),round))*.5,y+crease,width*power(Math.sin(a),round));
      if(j)indices.push(k-sides,k,next,next,next-sides,k-sides);
    }
  }
  for(const j of [0,rows.length-1]){
    const start=points.length/3;
    points.push(...points.slice(j*sides*3,(j+1)*sides*3));
    for(let i=1;i<sides-1;i++){
      if(j)indices.push(start,start+i+1,start+i);
      else indices.push(start,start+i,start+i+1);
    }
  }
  const geo=new T.BufferGeometry();
  geo.setAttribute('position',new T.Float32BufferAttribute(points,3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

// One mesh per animated segment. Colour and surface type travel with each
// triangle, so a skin tone or a tan stock can never pick up the sleeve print.
export class SoldierParts {
  private readonly pieces:T.BufferGeometry[]=[];
  constructor(readonly detailed:boolean){}
  add(g:T.BufferGeometry,colour:string,finish:Finish='plain'){
    g.deleteAttribute('uv');
    const n=g.getAttribute('position').count;
    const rgb=new Float32Array(n*3),tint=new T.Color(colour);
    for(let i=0;i<n;i++)tint.toArray(rgb,i*3);
    g.setAttribute('color',new T.BufferAttribute(rgb,3));
    g.setAttribute('finish',new T.Uint8BufferAttribute(new Uint8Array(n).fill(finishes[finish]),1));
    this.pieces.push(g);
    return g;
  }
  form(colour:string,rows:Section[],x=0,z=0,finish:Finish='cloth',round=1,sides=12,fold=0){
    const shape=profile(rows,this.detailed?sides:6,round,fold);
    return this.add(shape.translate(x,0,z),colour,finish);
  }
  box(colour:string,x:number,y:number,z:number,w:number,h:number,d:number,finish:Finish='plain',angle=0){
    return this.add(new T.BoxGeometry(w,h,d).rotateZ(angle).translate(x,y,z),colour,finish);
  }
  oval(colour:string,x:number,y:number,z:number,rx:number,ry:number,rz:number,finish:Finish='plain',angle=0){
    const shape=new T.SphereGeometry(1,this.detailed?10:6,this.detailed?6:4);
    return this.add(shape.scale(rx,ry,rz).rotateZ(angle).translate(x,y,z),colour,finish);
  }
  // Endpoints are joint centres. A sequence of rings can bunch at a cuff or
  // swell at the shoulder without putting a hard edge across the elbow.
  sleeve(colour:string,from:Point,to:Point,rings:[number,number][]){
    const axis=new T.Vector3(...to).sub(new T.Vector3(...from));
    const shape=profile(rings.map(([t,r])=>[t*axis.length(),r,-r,r]),this.detailed?10:6,1,this.detailed?6:0);
    shape.applyQuaternion(new T.Quaternion().setFromUnitVectors(up,axis.normalize()));
    this.add(shape.translate(...from),colour,'cloth');
  }
  rod(colour:string,from:Point,to:Point,r:number,finish:Finish='plain',end=r){
    const axis=new T.Vector3(...to).sub(new T.Vector3(...from));
    const length=axis.length();
    const shape=new T.CylinderGeometry(end,r,length,this.detailed?10:5).translate(0,length*.5,0);
    shape.applyQuaternion(new T.Quaternion().setFromUnitVectors(up,axis.normalize()));
    this.add(shape.translate(...from),colour,finish);
  }
  panel(colour:string,outline:[number,number][],width:number,z=0,finish:Finish='steel'){
    const shape=new T.Shape(outline.map(([x,y])=>new T.Vector2(x,y)));
    const body=new T.ExtrudeGeometry(shape,{depth:width,bevelEnabled:false});
    this.add(body.translate(0,0,z-width*.5),colour,finish);
  }
  move(matrix:T.Matrix4){
    for(const g of this.pieces)g.applyMatrix4(matrix);
  }
  mesh(material:T.MeshStandardMaterial){
    const flat=this.pieces.map(g=>g.index?g.toNonIndexed():g);
    const geometry=mergeGeometries(flat)!.scale(.001,.001,.001);
    for(const g of flat)g.dispose();
    for(const g of this.pieces)if(g.index)g.dispose();
    bakeSkyOcclusion(geometry,new T.Color('#203d4c'));
    const mesh=new T.Mesh(geometry,material);
    mesh.castShadow=mesh.receiveShadow=true;
    return mesh;
  }
}
