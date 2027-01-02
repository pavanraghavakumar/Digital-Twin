import * as T from 'three';
import {randomSource} from './battles';

// A single needle spray shared by every bough. Cutouts write depth, so
// overlapping branches work in any orbit without sorting transparent trees.
function needles(){
  const canvas=document.createElement('canvas');
  canvas.width=384;
  canvas.height=512;
  const ctx=canvas.getContext('2d')!;
  const random=randomSource(7049);
  function twig(x:number,y:number,dx:number,dy:number,width:number,tone:number){
    ctx.strokeStyle='rgb('+tone+','+tone+','+tone+')';
    ctx.lineWidth=width;
    ctx.beginPath();
    ctx.moveTo(x,y);
    ctx.lineTo(x+dx,y+dy);
    ctx.stroke();
  }
  twig(192,512,0,-494,10,92);
  for(let i=0;i<38;i++){
    const t=i/38,side=i%2===0?1:-1;
    const y=507-t*464;
    const dx=side*(.45+random()*.55)*166*Math.pow(1-t,.52);
    const dy=-Math.min(y-10,50+random()*104);
    twig(192,y,dx,dy,6,117);
    for(let j=0;j<14;j++){
      const u=j/14,x=192+dx*u,z=y+dy*u;
      const a=(j%2===0?.24:1.32)+random()*.51;
      const length=Math.min(z-1,(12+random()*37)*(1.1-u*.53));
      const hx=side*Math.sin(a)*length,hy=-Math.cos(a)*length;
      const tone=Math.floor(118+random()*56+u*39);
      twig(x,z,hx,hy,5,tone);
      for(let k=0;k<7;k++){
        const s=k/7,b=a+(k%2?.58:-.58);
        twig(x+hx*s,z+hy*s,side*11*Math.sin(b),-11*Math.cos(b),3,tone+22);
      }
    }
  }
  const tile=new T.CanvasTexture(canvas);
  tile.anisotropy=2;
  return tile;
}

// Fold each spray over a radial branch. The outer tips hang below its
// centre line. Taller trees use the same mesh at different aspect ratios.
export function pineCrown(boughs:number,snow=false){
  const random=randomSource(410+boughs);
  const points:number[]=[],uv:number[]=[],colour:number[]=[],index:number[]=[];
  for(let i=0;i<boughs;i++){
    const level=i/boughs;
    const a=i*2.39996+random()*.37,dx=Math.cos(a),dz=Math.sin(a);
    const length=(.73+random()*.48)*Math.pow(1-level,.65);
    const breadth=length*(boughs<32?.88:.62);
    const base=.34+.69*level;
    const drop=.108*length+.046+random()*.064;
    const light=(.82+level*.54)*(.76+random()*.48);
    // Snow collects on upward folds. Leave needles showing on the edges
    // and beneath the higher boughs. Keep the same folded branch geometry.
    const frost=.45+.33*level+.21*Math.sin(51*a);
    const start=points.length/3;
    for(const v of [0,1])for(const s of [-1,0,1]){
      const side=s*breadth*(v?1:.48);
      const reach=length*v;
      const gain=light*(v?1.16:.66)*(s?.82:1);
      points.push(dx*reach-dz*side,base-v*drop-Math.abs(side)*.17,dz*reach+dx*side);
      uv.push((s+1)*.5,v);
      if(snow){
        const cover=T.MathUtils.smoothstep(frost+(s?-.15:.17)+(v?.06:-.08),.26,.9);
        colour.push(gain*(.036+cover*.91),gain*(.095+cover*.91),gain*(.082+cover*1.04));
      }else colour.push(gain*(.82+level*.26),gain,gain*(1.03-level*.22));
    }
    for(const n of [start,start+1])index.push(n,n+1,n+3,n+3,n+1,n+4);
  }
  const shape=new T.BufferGeometry();
  shape.setAttribute('position',new T.Float32BufferAttribute(points,3));
  shape.setAttribute('color',new T.Float32BufferAttribute(colour,3));
  shape.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
  shape.setIndex(index);
  shape.computeVertexNormals();
  return shape;
}

export function pineMaterial(){
  const tile=needles();
  const material=new T.MeshLambertMaterial({
    map:tile,alphaTest:.29,side:T.DoubleSide,vertexColors:true,
  });
  material.addEventListener('dispose',()=>tile.dispose());
  return material;
}
