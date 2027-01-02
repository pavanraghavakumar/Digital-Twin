import * as T from 'three';

// One reusable canopy mesh. Broken edges, folded sprays and darker
// undersides give depth without a separate material for every tree.
export function foliage(evergreen=false){
  const core=evergreen?new T.ConeGeometry(.92,1.94,11,2).toNonIndexed():new T.IcosahedronGeometry(.91,1);
  const vertices:number[]=[],tint:number[]=[];
  const v=new T.Vector3();
  const add=(p:T.Vector3,gain:number)=>{
    vertices.push(p.x,p.y,p.z);
    const shade=(.86+.32*p.y)*gain;
    tint.push(shade,shade,shade*.96);
  };
  const points=core.getAttribute('position');
  for(let i=0;i<points.count;i++){
    v.fromBufferAttribute(points,i);
    v.multiplyScalar(1+.074*Math.sin(13*v.x+41*v.y-17*v.z));
    add(v,.82);
  }
  core.dispose();
  for(let i=0;i<(evergreen?27:48);i++){
    const a=i*2.39996,y=evergreen?(i/27-.5)*1.75:(i/48-.5)*1.82;
    const d=evergreen?.49*(1-y):Math.sqrt(1-y*y);
    const dx=Math.cos(a),dz=Math.sin(a),r=d*(.92+.12*Math.cos(i*17));
    const width=(evergreen?.28:.21)*(.76+.24*d);
    const tip=new T.Vector3(dx*r*1.15,y-.09,dz*r*1.15);
    const inside=new T.Vector3(dx*r*.58,y+.15,dz*r*.58);
    const wing=(side:number)=>new T.Vector3(dx*r-side*dz*width,y+.13,dz*r+side*dx*width);
    const tone=.92+.23*Math.sin(i*29);
    add(inside,tone);add(wing(1),tone);add(tip,tone);
    add(inside,tone);add(tip,tone);add(wing(-1),tone);
  }
  const geometry=new T.BufferGeometry();
  geometry.setAttribute('position',new T.Float32BufferAttribute(vertices,3));
  geometry.setAttribute('color',new T.Float32BufferAttribute(tint,3));
  geometry.computeVertexNormals();
  return geometry;
}
