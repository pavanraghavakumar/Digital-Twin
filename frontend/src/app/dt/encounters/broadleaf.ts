import * as T from 'three';
import { randomSource } from './battles';

// A shared cutout of a branched spray. The tree instances supply the leaf
// colour, and smaller mip levels merge the leaves into a distant canopy.
function spray(){
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=384;
  const c=canvas.getContext('2d')!;
  const random=randomSource(42993);
  function branch(x:number,y:number,dx:number,dy:number,level:number){
    c.strokeStyle=level===2?'#514337':'#6a6752';
    c.lineWidth=1+level*2;
    c.beginPath();c.moveTo(x,y);c.lineTo(x+dx,y+dy);c.stroke();
    if(level>0){
      for(let j=0;j<7;j++){
        const u=.18+.13*j;
        const a=Math.atan2(dy,dx)+(j%2?1:-1)*(.38+random()*.87);
        const length=(level===2?119:52)*(1.21-u*.5);
        branch(x+u*dx,y+u*dy,Math.cos(a)*length,Math.sin(a)*length,level-1);
      }
      return;
    }
    for(let j=0;j<25;j++){
      const u=random(),a=random()*Math.PI*2;
      const r=Math.sqrt(random())*29;
      const v=Math.round(120+64*u+random()*68);
      c.fillStyle='rgb('+v+','+v+','+Math.floor(v*.91)+')';
      c.beginPath();
      c.ellipse(x+u*dx+r*Math.cos(a),y+u*dy+r*Math.sin(a),7+random()*9,4+random()*4,a,0,2*Math.PI);
      c.fill();
    }
  }
  branch(192,384,0,-301,2);
  const tile=new T.CanvasTexture(canvas);
  tile.anisotropy=2;
  return tile;
}

// Short, upward branches form a rounded crown with a luminous outer rim.
// Fold the sprays along their ribs so they have depth even from overhead.
export function broadleafCrown(light:boolean){
  const random=randomSource(22518),count=light?23:39;
  const points:number[]=[],uv:number[]=[],colour:number[]=[],index:number[]=[];
  for(let i=0;i<count;i++){
    const t=i/count,angle=2.4*i+random()*.35;
    const x=Math.cos(angle),z=Math.sin(angle);
    const length=(.8+random()*.41)*Math.sqrt(1-(t*1.31-.36)**2);
    const base=.28+.41*t,tip=base+.12+.17*t+random()*.13;
    const wide=(light?.69:.57)*(.8+random()*.4);
    const exposure=.65+random()*.35+t*.48;
    const start=points.length/3;
    for(const v of [0,1])for(const j of [-1,0,1]){
      const side=j*wide*(v?1:.37),radius=length*v;
      points.push(x*radius-z*side,(v?tip:base)-Math.abs(side)*.16,z*radius+x*side);
      uv.push(.5+j*.5,v);
      const gain=exposure*(v?1.33:.45)*(j?.82:1);
      colour.push(gain*(.91+.18*t),gain,gain*(1.1-.32*t));
    }
    for(let j=start;j<=start+1;j++)index.push(j,j+1,j+3,j+3,j+1,j+4);
  }
  const geometry=new T.BufferGeometry();
  geometry.setAttribute('position',new T.Float32BufferAttribute(points,3));
  geometry.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
  geometry.setAttribute('color',new T.Float32BufferAttribute(colour,3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

export function broadleafMaterial(){
  const map=spray();
  const material=new T.MeshLambertMaterial({map,alphaTest:.28,side:T.DoubleSide,vertexColors:true});
  material.addEventListener('dispose',()=>map.dispose());
  return material;
}
