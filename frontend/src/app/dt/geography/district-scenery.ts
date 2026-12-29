import * as T from 'three';
import { Kit, type Materials, randomFor, type Spot } from '../exercise-scene/kit';
import { type Camp, type District } from './camps';
import { layoutFor, type Layout } from './camp-layouts';
import { passenger, placeFeature, plant } from './camp-models';

// A separate, finer surface keeps kerbs and paint legible in the closest
// view. It covers only the fictional clearing, leaving the mapped roads intact.
export const surfaceSpan=232;
export function campSurface(site:Camp){
  const {lanes,lots,apron,lawn}=layoutFor(site);
  const canvas=document.createElement('canvas');
  const n=canvas.width=canvas.height=1536;
  const c=canvas.getContext('2d');
  if(!c)throw Error('Camp surface unavailable');
  const random=randomFor(site.key+'-paving');
  c.translate(n/2,n/2);c.scale(n/surfaceSpan,n/surfaceSpan);
  const grass=c.createRadialGradient(0,0,25,0,0,40);
  grass.addColorStop(0,lawn);grass.addColorStop(1,lawn+'00');
  c.fillStyle=grass;c.fillRect(-40,-40,80,80);
  for(const [x,z,w,d] of lots){
    const left=x-w/2,top=z-d/2;
    c.fillStyle='#847f6b';c.fillRect(left-.24,top-.24,w+.48,d+.48);
    c.fillStyle=apron;c.fillRect(left,top,w,d);
    c.fillStyle='#403a3228';
    for(let u=4;u<w;u+=4)c.fillRect(left+u,top,.11,d);
    for(let v=4;v<d;v+=4)c.fillRect(left,top+v,w,.11);
  }
  c.lineJoin='round';c.lineCap='round';
  for(const [extra,paint] of [[1.08,'#817e69'],[.82,'#ded7bc'],[0,'#55595a']] as const){
    for(const [width,...path] of lanes){
      c.beginPath();
      for(const [x,z] of path)c.lineTo(x,z);
      c.lineWidth=width+extra;c.strokeStyle=paint;c.stroke();
    }
  }
  c.lineCap='butt';
  for(const [width,...path] of lanes){
    if(width<4.5)continue;
    c.beginPath();
    for(const [x,z] of path)c.lineTo(x,z);
    c.lineWidth=.155;c.setLineDash([2,2]);c.strokeStyle='#f7ecd1';c.stroke();
  }
  c.setLineDash([]);
  // Mark the entry just before the first bend.
  const [width,a,b]=lanes[0]!;
  if(a&&b){
    c.save();c.translate(b[0],b[1]);c.rotate(Math.atan2(b[1]-a[1],b[0]-a[0]));
    c.fillStyle='#ede7d8';
    for(let i=-width/2+.35;i<width/2-.35;i+=.62)c.fillRect(-4.5,i,2.4,.31);
    c.restore();
  }
  c.globalCompositeOperation='source-atop';
  for(let i=0;i<44000;i++){
    c.fillStyle=i%2?'#ffefd418':'#39270b18';
    c.fillRect(86*random()-43,86*random()-43,.13+random()*.4,.1+random()*.39);
  }
  const map=new T.CanvasTexture(canvas);
  map.anisotropy=4;map.colorSpace=T.SRGBColorSpace;
  return map;
}

// Conservative metre cells for decorative scenery. Keep the site, water,
// buildings and access lanes clear. Bound the cost even in dense districts.
function populate(k:Kit,data:District,layout:Layout,seed:string){
  const random=randomFor(seed+'-street');
  const radius=336,span=radius*2+1;
  const occupied=new Uint8Array(span*span);
  function reserve(x:number,z:number,half:number){
    const a=Math.max(0,Math.floor(x-half)+radius),b=Math.min(span,Math.ceil(x+half)+radius+1);
    if(a>=b)return;
    for(let i=Math.max(0,Math.floor(z-half)+radius);i<=Math.min(span-1,Math.ceil(z+half)+radius);i++)
      occupied.fill(1,i*span+a,i*span+b);
  }
  const free=(x:number,z:number)=>Math.max(Math.abs(x),Math.abs(z))<radius&&
    !occupied[(Math.round(z)+radius)*span+Math.round(x)+radius];
  const avoid=(points:number[])=>{
    let west=Infinity,north=Infinity,east=-Infinity,south=-Infinity;
    for(let i=0;i<points.length;i+=2){
      const x=points[i]!/10,z=points[i+1]!/10;
      west=Math.min(west,x);east=Math.max(east,x);north=Math.min(north,z);south=Math.max(south,z);
    }
    const a=Math.max(0,Math.floor(west)+radius-3),b=Math.min(span,Math.ceil(east)+radius+4);
    if(a>=b)return;
    for(let i=Math.max(0,Math.floor(north)+radius-3);i<=Math.min(span-1,Math.ceil(south)+radius+3);i++)
      occupied.fill(1,i*span+a,i*span+b);
  };
  for(const [,points] of data.buildings)avoid(points);
  for(const [water,points] of data.land)if(water)avoid(points);
  reserve(0,0,40);
  const clear=(w:number,[x,z]:Spot,[u,v]:Spot)=>{
    const n=Math.ceil(Math.hypot(u-x,v-z)/3);
    for(let i=0;i<=n&&n>0;i++)reserve(x+(u-x)*i/n,z+(v-z)*i/n,w/2+3);
  };
  for(const [width,...path] of layout.lanes)
    for(let i=1;i<path.length;i++)clear(width,path[i-1]!,path[i]!);
  const paint=[0xe1e4db,0x6e808e,0x973c2f,0x315976,0xb8b5aa,0xe9cc82];
  let cars=0;
  for(const [w,,points] of data.roads){
    if(w<5)continue;
    for(let i=2;i<points.length&&cars<64;i+=2){
      const x=points[i-2]!/10,z=points[i-1]!/10;
      const dx=points[i]!/10-x,dz=points[i+1]!/10-z,len=Math.hypot(dx,dz);
      if(len<18||random()<.42)continue;
      const s=random()<.5?1:-1,offset=s*w*.24/len;
      const u=x+dx/2+dz*offset,v=z+dz/2-dx*offset;
      if(!free(u,v))continue;
      reserve(u,v,7);cars++;
      k.at(u,v,.03,Math.atan2(-s*dx,-s*dz),()=>passenger(k,'car',paint[Math.floor(random()*paint.length)]!));
    }
  }
  for(const [w,,points] of data.roads)
    for(let i=2;i<points.length;i+=2)
      clear(w,[points[i-2]!/10,points[i-1]!/10],[points[i]!/10,points[i+1]!/10]);
  let trees=0;
  for(let i=0;i<1800&&trees<240;i++){
    const r=i<100?84:radius,x=(random()*2-1)*r,z=(random()*2-1)*r;
    if(!free(x,z))continue;
    reserve(x,z,6);
    k.at(x,z,0,random()*Math.PI,()=>plant(k,layout.tree,.73+random()*.56,Math.hypot(x,z)<80));
    trees++;
  }
}

export function campSet(palette:Materials,site:Camp,data:District){
  const kit=new Kit(palette),layout=layoutFor(site);
  for(const entry of layout.plots)placeFeature(kit,entry);
  populate(kit,data,layout,site.key);
  const group=kit.finish();
  group.traverse(node=>{
    if(node instanceof T.Mesh&&node.material!==palette.shade)node.castShadow=node.receiveShadow=true;
  });
  return group;
}
