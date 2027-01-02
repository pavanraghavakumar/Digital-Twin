import * as T from 'three';
import { ImprovedNoise } from 'three/addons/math/ImprovedNoise.js';
import { amber, charcoal, Kit, light, Materials, navy, randomFor, steel, white, type Spot } from './kit';
import { camp, cargo, fence, guardPost, hangar, jetty, waterStore, workYard } from './grounds';
import { crane, pad, warehouse } from './models';
import { fieldStation, fieldStores, fieldTower, loadingStand, motorPool, serviceHangar, supplyStack } from './depot';
import type { Landscape, Site } from './locations';

// The scale maps 10 local metres to one drawing unit. The surrounding ground,
// roads and architecture are illustrations. They contain no future feed positions.
export const east=(x:number)=>x/10-50;
export const south=(y:number)=>35-y/10;
const {sin,cos,hypot,min,max,abs}=Math;
const clamp=(value:number)=>max(0,min(value,1));
const sand=0xd9c58e;
const floor=-.045,sea=-.125;
const water=(id:Landscape)=>id==='REEF'||id==='DOCK'||id==='ISLAND';
const alpine=(id:Landscape)=>id==='LIFT'||id==='TRAIL';
const relief=new ImprovedNoise();

// Keep the station pads level. Broad, irregular slopes replace the repeating
// peaks visible at the edges of the valley when the map is rotated.
function valleyHeight(id:Landscape,x:number,z:number){
  const distance=max(abs(x)-51,abs(z)-31);
  if(distance<=0)return floor;
  const pass=id==='LIFT'?(x<0?22:16):(x<0?6:-5);
  const opening=T.MathUtils.smoothstep(abs(z-pass),5,18);
  const offset=id==='LIFT'?17.4:3.7;
  const hills=relief.noise(x/34,z/30,offset);
  const crags=relief.noise(x/13,z/11,offset+2);
  const detail=relief.noise(x/5,z/5,offset+5);
  const ramp=T.MathUtils.smoothstep(distance,0,24-8*hills);
  return floor+ramp*opening*max(3,12+14*hills+7*crags+3*detail);
}

// Extend only the outer vertices so wide replays never expose the cut edge
// of the mesh. Keep the original spacing throughout the park and its slopes.
const extend=(v:number,limit:number)=>v+Math.sign(v)*max(0,abs(v)-limit)**2/48;

/** Positive inland, negative over water. Streams and islands have distinct coastlines. */
export function coast(id:Landscape,x:number,z:number){
  const ripple=sin(x*.45+z*.31)*.52+cos(z*.75-x*.21)*.36;
  switch(id){
    case 'BRIDGE':return abs(x-1.5*sin(z*.25))-6.2+ripple;
    case 'FLOOD':return min(abs(x+2*sin(z*.18))-7,abs(x+22+z*.55)+max(0,z+11)*.9-3)+ripple;
    case 'DOCK':return -z-11;
    case 'REEF':return max(
      12-hypot(x+36,z-22),9-hypot(x-13,z-4),12-hypot(x-39,z+23),7-hypot(x+15,z+17),
      14-hypot(x+16,z+45),13-hypot(x-42,z-40),9-hypot(x+7,z-44),6-hypot(x-9,z+26)
    )+ripple*1.7;
    case 'ISLAND':return max(
      19-hypot(x+38,z+19),13-hypot(x+23,z+9),19-hypot(x-36,z+18),
      10-hypot(x-26,z+5),7-hypot(x+8,z+17),16-hypot(x+11,z-46),12-hypot(x-32,z-47)
    )+ripple*1.8;
    default:return 50;
  }
}

export function rise(id:Landscape,x:number,z:number){
  const shore=coast(id,x,z);
  if(shore<0)return sea;
  if(water(id))return floor;
  if(alpine(id))return valleyHeight(id,x,z);
  const edge=max(31,37-3*sin(x*.15)-1.7*cos(x*.43+z*.1));
  const ridge=max(0,abs(z)-edge);
  const weight=id==='FIRE'?.52:.19;
  const slope=T.MathUtils.smoothstep(shore,.6,10);
  return floor+min(23,ridge*weight)*slope*(.62+.19*sin(x*.17+z*.23)+.17*cos(z*.54-x*.16));
}

// Expose stone on slopes between about 20° and 55°. The height fade leaves
// the flat exercise floor, water and shoreline colours intact.
export function rockExposure(height:number,normalY:number){
  return .68*T.MathUtils.smoothstep(height,0,1.5)*T.MathUtils.smoothstep(1-normalY,.06,.42);
}

export function surface(area:Landscape,palette:Materials,low:boolean){
  const geo=new T.PlaneGeometry(280,248,low?132:210,low?118:186).rotateX(-Math.PI/2);
  const positions=geo.getAttribute('position'),colors=new Float32Array(positions.count*3);
  const inland=new Float32Array(positions.count);
  const color=new T.Color(),from=new T.Color(),to=new T.Color();
  const seed=randomFor(area+'-surface');
  const valley=alpine(area);
  const grass=area==='DEPOT'?0x84977a:area==='FIRE'?0xbba062:area==='FLOOD'?0x799979:alpine(area)?0x77956b:
    area==='DOCK'?0x7e9187:area==='RUNWAY'?0x909f6e:0x90a96f;
  for(let i=0;i<positions.count;i++){
    if(valley){
      positions.setX(i,extend(positions.getX(i),80));
      positions.setZ(i,extend(positions.getZ(i),56));
    }
    const x=positions.getX(i),z=positions.getZ(i),bank=coast(area,x,z),height=rise(area,x,z);
    positions.setY(i,height);
    inland[i]=bank;
    const noise=(seed()-.5)*.064+.086*sin(x*.18+z*.17)+.051*cos(x*.42-z*.28);
    if(bank<0){
      const offshore=area==='REEF'||area==='ISLAND';
      const deep=offshore?0x155478:area==='FLOOD'?0x40776f:0x245971;
      color.lerpColors(from.setHex(offshore?0x68d1bb:0x76b2ad),to.setHex(deep),clamp(-bank/(offshore?17:8)));
      if(bank>-.86)color.lerp(to.setHex(0xe2f8eb),.38);
    }else{
      color.lerpColors(from.setHex(sand),to.setHex(grass),T.MathUtils.smoothstep(bank,.65,2.74));
      if(height>2.15)color.lerp(to.setHex(0x697e73),clamp((height-2.15)/4));
      if(height>6)color.lerp(to.setHex(0x92a4a6),clamp((height-6)/5.5));
      if(height>8&&area==='LIFT')color.lerp(to.setHex(0xecf3f2),clamp((height-8)/2));
    }
    color.multiplyScalar(1+noise).toArray(colors,i*3);
  }
  geo.computeVertexNormals();
  // Bake the contrast once into the existing colour buffer. The normals come
  // from the displayed mesh so the colour transition follows either detail level.
  if(!water(area)){
    const normals=geo.getAttribute('normal'),stone=new T.Color(0x4b5c65);
    for(let i=0;i<positions.count;i++){
      const amount=rockExposure(positions.getY(i),normals.getY(i));
      if(amount>0)color.fromArray(colors,i*3).lerp(stone,amount).toArray(colors,i*3);
    }
  }
  geo.setAttribute('color',new T.BufferAttribute(colors,3));
  geo.setAttribute('inland',new T.BufferAttribute(inland,1));
  return new T.Mesh(geo,palette.ground);
}

// Static infrastructure in scene units. Every link is decorative and never
// drives a vehicle or establishes the route of an activity.
const roads:Partial<Record<Landscape,Spot[]>>={
  TRAIL:[[-70,6],[-42,8],[-31,5],[-18,7],[-8,-6],[6,-14],[22,-9.5],[36,-12.5],[66,-5]],
  BRIDGE:[[-73,5],[-31,1.5],[-17,0],[13.5,0],[27.5,-2],[40,-3.5],[70,1]],
  RUNWAY:[[-59,7],[-35,7],[18,7],[42,7],[61,18]],
  LIFT:[[-55,22],[-45,21],[-31,20],[-23,7],[9,14],[24,8],[40,15],[54,16]],
  DEPOT:[[-66,4],[-42,4],[-28,2],[-15,-4],[-2,8.5],[10,11.5],[22,3],[37.5,-4],[68,-6]],
  FIRE:[[-62,5],[-42,3.5],[-28.5,-6],[-15.5,3.5],[-1,-3.5],[14,-4.5],[25,8.5],[40,-3],[69,-4]],
  FLOOD:[[-68,-1],[-43,-1],[-30,.5],[-15.5,10.5],[-11.5,12],[12.5,12],[17.5,9],[25.5,-6.5],[38,-10],[70,-7]],
  DOCK:[[-64,-34],[72,-34]],
};

// The preview follows the modelled road. Look a little ahead and behind
// each axle to ease into bends while keeping both wheels on the deck.
export function crossingRoute(area:'FLOOD'|'BRIDGE'){
  const road=roads[area]!;
  const path=new T.CurvePath<T.Vector3>();
  for(let i=1;i<road.length;i++){
    const [x,z]=road[i-1]!,[endX,endZ]=road[i]!;
    path.add(new T.LineCurve3(new T.Vector3(x,0,z),new T.Vector3(endX,0,endZ)));
  }
  const length=path.getLength();
  const start=path.curves.slice(0,area==='FLOOD'?4:2).reduce((n,p)=>n+p.getLength(),0)
    +(area==='FLOOD'?11.5:17);
  return (seconds:number,vehicle:number)=>{
    const f=T.MathUtils.clamp(seconds/24,0,1);
    const travel=f-Math.sin(2*Math.PI*f)*.105;
    const distance=start-22+travel*54-vehicle*7;
    const before=path.getPoint((distance-1.35)/length),after=path.getPoint((distance+1.35)/length);
    const yaw=Math.atan2(before.x-after.x,before.z-after.z);
    const centre=before.lerp(after,.5);
    return {x:centre.x-.82*Math.cos(yaw),z:centre.z+.82*Math.sin(yaw),yaw};
  };
}

function nearest(x:number,z:number,path:Spot[]):Spot {
  let closest:Spot=[999,999];
  for(let i=1;i<path.length;i++){
    const [a,b]=path[i-1]!,[c,d]=path[i]!,dx=c-a,dz=d-b;
    const t=clamp(((x-a)*dx+(z-b)*dz)/(dx*dx+dz*dz||1));
    const u=a+dx*t,v=b+dz*t;
    if(hypot(x-u,z-v)<hypot(x-closest[0],z-closest[1]))closest=[u,v];
  }
  return closest;
}

function street(k:Kit,path:Spot[],width:number,taxiway:boolean){
  for(const [i,b] of path.entries()){
    k.post(...b,width+.65,.082,-.109,0xbcb59f);
    k.post(...b,width,.103,-.105,0x555f5f);
    if(!i)continue;
    const a=path[i-1]!,dx=b[0]-a[0],dz=b[1]-a[1],length=hypot(dx,dz),count=Math.ceil(length/2.9);
    k.link(a,b,width+.65,.08,-.11,0xbcb59f);
    k.link(a,b,width,.1,-.105,0x555f5f);
    for(const s of [-1,1]){
      const u=dz/length*s*(width/2-.19),v=-dx/length*s*(width/2-.19);
      k.link([a[0]+u,a[1]+v],[b[0]+u,b[1]+v],.08,.018,-.005,light);
    }
    const at=(t:number):Spot=>[a[0]+dx*t,a[1]+dz*t];
    if(taxiway)k.link(a,b,.17,.017,-.005,amber);
    else for(let s=0;s<count;s++)k.link(at((s+.18)/count),at((s+.67)/count),.14,.017,-.005,white);
  }
}

function runway(k:Kit,x:number,z:number,length:number,width:number){
  k.box(x,z,length+1,width+.84,.08,-.107,light);
  k.box(x,z,length,width,.13,-.13,0x3c494f);
  for(let i=-length/2+6;i<length/2-5;i+=4.7)k.box(x+i,z,2.35,.21,.018,0,white);
  for(const s of [-1,1]){
    k.box(x,z+s*(width*.5-.26),length-.3,.14,.018,0,white);
    for(let i=-length/2+.7;i<length/2;i+=3.4)k.post(x+i,z+s*(width/2+.18),.18,.22,-.04,amber);
    for(let i=-2;i<=2;i++)k.box(x+s*(length/2-2.63),z+i*width*.14,3.67,width*.068,.018,0,white);
    if(length>32)for(const t of [-1,1]){
      k.box(x+s*(length/2-11),z+t*width*.24,3.85,.68,.018,0,white);
      for(let i=0;i<2;i++)k.box(x+s*(length/2-18),z+t*(width*.18+i*.66),2.43,.28,.018,0,white);
    }
  }
}

function bridges(k:Kit,area:Landscape){
  const high=area==='BRIDGE';
  k.at(high?-1.75:.5,high?0:12,0,0,()=>{
    k.box(0,0,24,5.86,.31,-.33,steel);
    for(const x of [-8,8])k.box(x,0,.65,5.9,.42,-.49,charcoal);
    for(const side of [-1,1]){
      const opening=high&&side===-1;
      // Leave a break in the parapet where the practice deck meets the span.
      const rails:Spot[]=opening?[[-12,-.4],[2.9,12]]:[[-12,12]];
      for(const [a,b] of rails){
        k.box((a+b)/2,side*2.73,b-a,.32,.24,-.02,charcoal);
        k.box((a+b)/2,side*2.73,b-a,.13,.12,.79,white);
        const count=Math.ceil((b-a)/2);
        for(let n=0;n<=count;n++)k.box(a+(b-a)*n/count,side*2.73,.13,.13,.64,.21,steel);
      }
      if(!high){
        // The lower crossing carries a pair of weathered steel trusses.
        // Tie the two sides across the top clear of the vehicle deck.
        const z=2.62*side;
        k.box(0,z,23.9,.42,.21,.14,0x414b4a);
        k.box(0,z,23.4,.38,.22,3.49,0x526570);
        for(let i=0;i<=8;i++){
          const x=-11.6+i*2.9;
          k.box(x,z,.22,.28,3.45,.2,0x667779);
          if(i<8)k.part('block',x+1.45,z,4.37,.19,.2,1.82,0x4a5b64,0,i%2?-.84:.84);
          for(const h of [.21,3.25])k.box(x,z,.48,.41,.42,h,0x485351);
          if(side===1&&i%2===0)k.box(x,0,.21,5.24,.23,3.47,0x677978);
          if(i===0||i===8){
            k.box(x,z,.69,.67,1.32,-.35,0x929388);
            for(let j=0;j<4;j++)k.box(x,z,.38,.4,.23,.98+j*.23,j%2?charcoal:amber);
          }
        }
        continue;
      }
      for(const x of [-8,8]){
        k.box(x,side*2.62,.52,.54,6.14,.12,white);
        for(let n=-2;n<=2;n++){
          const span=n*1.87;if(!span)continue;
          const distance=hypot(span,6.1);
          k.part('block',x+span*.5,side*2.59,.105,.105,distance,3.21-distance/2,amber,0,Math.atan(span/6.1));
        }
      }
    }
  });
}

/** Padded rectangular footprints in drawing units. All structures are placed
 * after the whole roster has reserved its space, even if it has no visible pin. */
class Layout {
  private lots:{x:number;z:number;w:number;d:number}[]=[];
  private roads:{x:number;z:number;dx:number;dz:number;r:number}[]=[];
  constructor(readonly area:Landscape,readonly kit:Kit){}

  reserve(x:number,z:number,width:number,depth:number){
    this.lots.push({x,z,w:width/2,d:depth/2});
  }

  lane([x,z]:Spot,[u,v]:Spot,width:number){
    this.roads.push({x,z,dx:u-x,dz:v-z,r:width/2});
  }

  clear(x:number,z:number,width:number,depth:number){
    const w=width/2+.18,d=depth/2+.18;
    if(this.lots.some(p=>abs(x-p.x)<w+p.w&&abs(z-p.z)<d+p.d))return false;
    // Project the rectangle onto the normal of each road segment as well as
    // the two map axes. A long diagonal road does not block its entire valley.
    return !this.roads.some(p=>{
      const u=x-p.x,v=z-p.z;
      return abs(u-p.dx/2)<=w+p.r+abs(p.dx)/2 && abs(v-p.dz/2)<=d+p.r+abs(p.dz)/2 &&
        abs(u*p.dz-v*p.dx)<=w*abs(p.dz)+d*abs(p.dx)+p.r*hypot(p.dx,p.dz);
    });
  }

  level(x:number,z:number,width:number,depth:number){
    for(const u of [x-width/2,x+width/2])for(const v of [z-depth/2,z+depth/2]){
      if(coast(this.area,u,v)<.75||rise(this.area,u,v)!==floor)return false;
    }
    return true;
  }

  place(x:number,z:number,width:number,depth:number,build:(kit:Kit)=>void,yaw=0){
    if(!this.clear(x,z,width,depth)||!this.level(x,z,width,depth))return false;
    this.reserve(x,z,width,depth);
    this.kit.at(x,z,0,yaw,()=>build(this.kit));
    return true;
  }
}

function perimeter(plan:Layout,a:Spot,b:Spot){
  const [x,z]=a,dx=b[0]-x,dz=b[1]-z,n=Math.ceil(hypot(dx,dz)/3.35);
  const w=abs(dx)/n+.16,d=abs(dz)/n+.16;
  let start=true;
  for(let i=0;i<n;i++){
    const u=x+dx*(i+.5)/n,v=z+dz*(i+.5)/n;
    if(!plan.clear(u,v,w,d)||!plan.level(u,v,w,d)){
      start=true;
      continue;
    }
    fence(plan.kit,[x+dx*i/n,z+dz*i/n],[x+dx*(i+1)/n,z+dz*(i+1)/n],start);
    start=false;
  }
  plan.reserve(x+dx/2,z+dz/2,abs(dx)+.2,abs(dz)+.2);
}

function entrance(plan:Layout,path:Spot[]){
  for(const x of [46,-46]){
    const i=path.findIndex(p=>p[0]>=x),a=path[i-1]!,b=path[i]!;
    const dx=b[0]-a[0],dz=b[1]-a[1],length=hypot(dx,dz);
    const z=a[1]+(x-a[0])*dz/dx;
    for(const s of [1,-1]){
      const yaw=-Math.atan2(dz,dx)+(s<0?Math.PI:0);
      if(!plan.place(x-s*dz/length*5.58,z+s*dx/length*5.58,4.8,4.8,guardPost,yaw))continue;
      plan.kit.at(x,z,0,yaw,()=>{
        // Keep the carriageway open, with a pair of painted stop bars.
        for(const t of [-1,1])plan.kit.box(t*1.4,t*.86,.24,1.46,.018,.003,white);
      });
      const u=x+s*dz/length*3.46,v=z-s*dx/length*3.46;
      plan.place(u,v,.76,.76,k=>{
        k.box(0,0,.69,.69,.18,-.12,charcoal);
        for(let n=0;n<5;n++)k.post(0,0,.31,.28,.06+.28*n,n%2?white:charcoal);
        k.post(0,0,.44,.19,1.46,amber);
      });
      return;
    }
  }
}

function islandPier(plan:Layout,x:number,z:number){
  // Project off the nearest side of the station's foundation. Keep the dry
  // approach and the outer end clear of other sites and moored roster craft.
  const sides:Spot[]=[[0,1],[1,0],[-1,0],[0,-1]];
  const bank=([dx,dz]:Spot)=>coast(plan.area,x+dx*12,z+dz*12);
  for(const dir of sides.sort((a,b)=>bank(a)-bank(b))){
    const [dx,dz]=dir,u=x+dx*8.66,v=z+dz*8.42;
    if(bank(dir)>1||!plan.clear(u+.61*dx,v+.61*dz,dx?6.44:4.3,dx?4.3:6.44))continue;
    plan.kit.at(u,v,0,Math.atan2(dx,dz),()=>jetty(plan.kit,4.3,7.64));
    plan.reserve(u,v,dx?7.64:4.6,dx?4.6:7.64);
    return;
  }
}

function storage(plan:Layout,z:number){
  const paints=[0xb66344,navy,0x7a8665,0x537985,0xb1a175];
  for(let i=-4;i<=4;i++){
    plan.place(i*11,z,10.8,6.1,k=>{
      k.box(0,0,10.8,6.1,.13,-.13,0x758385);
      for(const s of [-1,1]){
        k.box(0,s*2.65,9.67,.13,.018,0,amber);
        for(const t of [-1,1]){
          const color=paints[(i+8+s+2*t)%paints.length]!;
          k.at(s*2.49,t*1.16,0,0,()=>cargo(k,color));
        }
      }
    });
  }
}

function shed(plan:Layout,x:number,z:number,paint:number){
  plan.place(x,z,8.7,8.3,k=>{
    k.box(0,0,8.7,8.3,.14,-.14,0x98a3a1);
    k.shadow(0,-.73,9.8,7.5,.016);
    warehouse(k,0,-.73,paint);
    for(const u of [-3,0,3])k.box(u,3.12,.12,1.78,.02,0,white);
  });
}

function dockyard(plan:Layout){
  const k=plan.kit;
  k.box(0,-13.21,144,5.4,.35,-.33,0x909b9b);
  plan.reserve(0,-13.21,144,5.4);
  for(let x=-70;x<70;x+=2.78){
    k.box(x,-10.72,1.28,.29,.044,.02,amber);
    k.box(x,-10.47,.73,.27,.41,-.26,charcoal);
  }
  for(const x of [-45,-22,1,30,51]){
    if(!plan.clear(x,-5.56,6.3,9.28))continue;
    k.at(x,-5.75,0,0,()=>jetty(k,6.1,9.7));
    crane(k,x,-6.14);
    plan.reserve(x,-5.75,6.4,9.7);
  }
  storage(plan,-39.7);
  for(const x of [-46,-34,-24,0,12,24,50])shed(plan,x,-25,navy);
}

function depot(plan:Layout){
  // Shared hardstands are carved out only after reserving the reported
  // sites, approach lanes and roster. No extra markers or future positions.
  const k=plan.kit;
  const apron=(start:Spot,end:Spot,w:number)=>{
    k.link(start,end,w+.5,.12,-.154,0xb7ab95);
    k.link(start,end,w,.125,-.15,0x767a73);
    plan.lane(start,end,w+.5);
  };
  apron([-44,-17.72],[30,-17.72],2.24);
  apron([-28,-17.72],[-28,2],2.8);
  apron([23,-17.72],[23,2.54],2.8);
  apron([-24,13.7],[1.3,13.7],2.18);
  apron([-24,13.7],[-24,.15],2.4);
  apron([3.4,20.6],[27.3,20.6],2.9);
  apron([3.4,20.6],[3.4,9.85],2.65);
  // Short concrete drives meet the service roads below their painted edges.
  const drive=(x:number,z:number,end:number,width:number)=>k.link([x,z],[x,end],width,.12,-.15,0x939486);
  // The roof overhang, apron and clearance behind each bay are part of
  // the reserved footprint. Do not fit a building by moving a record.
  for(const x of [-37,-21,24]){
    if(plan.place(x,-23.95,13.3,8.45,kit=>serviceHangar(kit,x===-21?0x817957:0x58644b))){
      drive(x,-20,-18,7.1);
    }
  }
  if(plan.place(-6.5,-23.95,10.5,8.3,fieldStation))drive(-6.5,-20,-18,3.7);
  if(plan.place(9,-24.25,14.4,9.6,motorPool))drive(9,-20,-18,13.96);
  else if(plan.place(10.9,-24.25,9.6,7.65,loadingStand))drive(10.9,-21,-18,9.4);
  if(plan.place(-38.9,-10.85,14.4,9.6,motorPool,Math.PI))drive(-38.9,-15,-17.4,13.96);
  else if(plan.place(-36.1,-11.55,9.6,7.65,loadingStand,Math.PI))drive(-36.1,-15,-17.4,9.4);
  if(plan.place(20,14.55,9.6,7.65,loadingStand))drive(20,18,20,9.4);
  plan.place(31.4,-11.22,9,6.5,waterStore);
  for(const x of [-20.5,-7.5])if(plan.place(x,21.7,10.8,11.5,fieldStores))drive(x,16.2,14,1.35);
  for(const x of [11,22])if(plan.place(x,25.82,10.8,6.1,kit=>supplyStack(kit,x/11)))drive(x,23,21,10.44);
  for(const [x,z] of [[-44,23.5],[44,24.2],[44,-25.4],[-44,12.4]] as const){
    plan.place(x,z,4.6,4.6,fieldTower);
  }
  // Optical details on the verges are static, even in a moving projection.
  for(const z of [-15.4,12.2])for(const x of [-41,-34,-21,-11,0,12,20,28,39]){
    plan.place(x,z,1.78,1.82,kit=>{
      kit.box(0,0,.85,.85,.34,-.08,steel);
      kit.post(0,0,.16,3.94,.23,charcoal);
      kit.box(0,0,1.3,.22,.13,4.1,charcoal);
      for(const s of [-1,1]){
        kit.box(s*.4,0,.53,.32,.33,4.18,steel);
        kit.box(s*.4,.17,.44,.04,.21,4.22,white);
      }
    });
  }
}

function facilities(plan:Layout){
  const {area,kit:k}=plan;
  switch(area){
    case 'TRAIL':
      for(const x of [-40,9,21])plan.place(x,-23,10.3,11,kit=>hangar(kit,0x657256));
      plan.place(25,19,10.8,11.5,camp);
      plan.place(-15,20,9,7,workYard);
      break;
    case 'BRIDGE':
      plan.place(34,19,10.8,11.5,camp);
      for(const x of [-37,-26,15,26])plan.place(x,-12,9,7,workYard);
      shed(plan,-39,-22,0x656e54);
      break;
    case 'RUNWAY':
      runway(k,0,0,96,7.93);
      plan.reserve(0,0,102,11.9);
      k.box(-3,-5.45,90,2.83,.09,-.103,0x586566);
      k.box(-3,-5.48,89,.15,.018,-.013,amber);
      for(const x of [-42,-9,29,43]){
        k.box(x,4.99,3.94,3.71,.09,-.103,0x586566);
        k.box(x,5.48,.15,3.05,.026,0,amber);
      }
      for(const x of [-42,-30,-1,11,23])plan.place(x,-12.3,10.3,11,kit=>hangar(kit,0x546b72));
      for(const x of [-35,-23,29,41])shed(plan,x,-24.2,0x647456);
      break;
    case 'LIFT':
      for(const [x,z] of [[29,-9.5],[-38.5,-2]] as const){
        plan.place(x,z,6.85,6.85,kit=>kit.at(0,0,-.15,0,()=>pad(kit,0,0,6.85)));
      }
      for(const x of [-39,-7,6,23])plan.place(x,-22.8,10.3,11,kit=>hangar(kit,0x4e6567));
      plan.place(22,21,10.8,11.5,camp);
      break;
    case 'ISLAND':
      plan.place(-37,-29.55,21,4.3,kit=>runway(kit,0,0,20,3.42));
      plan.place(-25.6,-18.35,10.3,11,kit=>hangar(kit,0x566c69));
      plan.place(26,-19.5,10.8,11.5,camp);
      perimeter(plan,[-46,-33],[-29,-33]);
      break;
    case 'REEF':
      plan.place(39,-30.5,3.85,2.82,guardPost);
      shed(plan,-16,-40,0x647456);
      plan.place(42,39,10.8,11.5,camp);
      break;
    case 'DOCK':
      dockyard(plan);
      break;
    case 'DEPOT':
      depot(plan);
      break;
    case 'FLOOD':
      plan.place(39.8,22,10.8,11.5,camp);
      plan.place(20.5,22,9,6.5,waterStore);
      shed(plan,-25,-23,0x5e714d);
      plan.place(-40,17,9,7,workYard);
      break;
    case 'FIRE':
      for(const x of [-40,-28])plan.place(x,-20,10.3,11,kit=>hangar(kit,0xa44935));
      plan.place(39,17,10.8,11.5,camp);
      plan.place(20,22,9,6.5,waterStore);
      plan.place(-15,17,9,6.5,waterStore);
      break;
  }
}

function canopy(k:Kit,x:number,z:number,y:number,seed:()=>number,area:Landscape){
  const conifer=alpine(area)||area==='FIRE'||area==='DEPOT',h=(1.36+seed()*2.12)*(conifer?1.22:1);
  const dark=seed()>.4?0x254637:0x3c5031,bright=seed()>.46?0x42623a:0x708145;
  if(area==='ISLAND'||area==='REEF'){
    k.post(x,z,.17,h*.93+.14,y-.14,0x775634);
    for(let i=0;i<5;i++){
      const yaw=i*Math.PI*.4+x;
      k.part('rock',x+cos(yaw)*.65,z-sin(yaw)*.65,1.76,.82,.4,y+h*.87-.16,
        i%2?dark:bright,yaw,-.25);
    }
  }else{
    k.post(x,z,.21,h*.53+.27,y-.27,0x665036);
    if(conifer){
      k.part('canopy',x,z,h*.65,h*.65,h*.72,y+h*.17,dark);
      k.part('canopy',x,z,h*.49,h*.49,h*.61,y+h*.39,bright);
    }else{
      const angle=sin(z*7+x*3)*Math.PI;
      k.part('crown',x,z,h*.84,h*.79,h*.65,y+h*.23,dark,angle);
      k.part('crown',x+cos(angle)*h*.11,z+sin(angle)*h*.11,h*.64,h*.6,h*.56,y+h*.5,bright,-angle);
      k.part('crown',x-cos(angle)*h*.27,z-sin(angle)*h*.27,h*.48,h*.42,h*.47,y+h*.39,bright,angle+.83);
    }
  }
  if(y===floor)k.shadow(x+.11,z-.36,h*1.04,h*.86,y+.018);
}

function planting(plan:Layout,low:boolean){
  const {area,kit:k}=plan,seed=randomFor(area+'-scenery');
  if(area==='FLOOD'||area==='BRIDGE'){
    const bank=randomFor(area+'-gravel');
    for(let i=0;i<(low?420:1230);i++){
      const x=bank()*27-13.5,z=bank()*102-51,d=coast(area,x,z);
      if(d<-.36||d>1.6||!plan.clear(x,z,1.08,1.08))continue;
      const h=rise(area,x,z),r=.14+bank()*.79;
      if(d>.42&&bank()<.42){
        k.part('crown',x,z,r*1.32,r,r*.83,h-.09,bank()>.45?0x7d7938:0x495735,x);
      }else k.part('rock',x,z,r,r*.77,r*.52,h-r*.19,bank()<.6?0x706f5c:0x979383,z);
    }
  }
  for(let i=0;i<(low?840:1900);i++){
    const x=seed()*156-78,z=seed()*108-54,bank=coast(area,x,z);
    if(!plan.clear(x,z,3.65,3.65))continue;
    if(bank<2.1||(area==='RUNWAY'&&abs(z)<18)||(area==='DEPOT'&&abs(z)<31&&abs(x)<52))continue;
    if(area==='DOCK'&&z> -46)continue;
    const h=rise(area,x,z);
    if(h>4.3||seed()>.91){
      const w=seed()*2.95+.57;
      k.part('rock',x,z,w,w*.87,w*.65,h-w*.28,h>9&&area==='LIFT'?0xe0f2f5:0x78867c);
    }else if(sin(x*.23)+cos(z*.28)>(area==='FIRE'?-.98:-.49)){
      canopy(k,x,z,h,seed,area);
    }
  }
}

// Some generated station layouts extend across the illustrative hillside road.
// Use a second valley alignment there, leaving the activity plinths unobstructed.
function serviceRoad(area:Landscape,stations:Spot[]){
  let road=roads[area];
  if(!road)return;
  if((area==='TRAIL'||area==='LIFT')&&stations.some(([x,z])=>{
    const [u,v]=nearest(x,z,road!);
    return hypot(u-x,v-z)<8.2;
  })){
    road=area==='TRAIL'?[[-62,6],[-42,6],[-25,4],[-11,7],[11,4],[28,4.9],[44,-3],[65,-5]]:
      [[-55,22],[-48,19],[-48,8],[-42,5.8],[-29,5.8],[-9,10],[10,8],[33,4],[43,5],[53,16]];
  }
  return [[-124,road[0]![1]],...road,[124,road[road.length-1]![1]]] as Spot[];
}

export function landscape(area:Landscape,palette:Materials,sites:Site[],low:boolean){
  const k=new Kit(palette),plan=new Layout(area,k);
  const stations:Spot[]=[];
  const valley=area==='LIFT'||area==='TRAIL'||area==='DEPOT';
  if(valley)plan.reserve(-49,2.5,9,16);
  for(const site of sites){
    const x=east(site.x),z=south(site.y);
    if(site.index===5)continue;
    if(site.resource){
      plan.reserve(x,z,3.9,3.9);
      continue;
    }
    plan.reserve(x,z,10.7,10.4);
    stations.push([x,z]);
    if(coast(area,x,z)<7||water(area))k.box(x,z,10.1,9.71,.47,-.41,steel);
  }
  const highway=serviceRoad(area,stations);
  if(highway){
    const width=area==='BRIDGE'?4.86:3.9;
    street(k,highway,width,area==='RUNWAY');
    for(let i=1;i<highway.length;i++)plan.lane(highway[i-1]!,highway[i]!,width+.65);
    for(const from of stations){
      const [x,z]=from;
      if(area==='DOCK'&&z> -10){
        k.box(x,(z-11)/2,3.6,z+11,.35,-.31,steel);
        plan.reserve(x,(z-11)/2,3.6,z+11);
        continue;
      }
      const outlet=nearest(x,z,highway);
      plan.lane(from,outlet,2.77);
      k.link(from,outlet,2.77,.16,-.177,0x878e83);
    }
    entrance(plan,highway);
  }
  if(area==='BRIDGE'||area==='FLOOD')bridges(k,area);
  facilities(plan);
  if(area==='REEF'||area==='ISLAND'){
    for(const [x,z] of stations)islandPier(plan,x,z);
  }else{
    const north=area==='DOCK'?-44:area==='DEPOT'?-30:-29,southEdge=area==='DOCK'?-14:area==='DEPOT'?30:29;
    for(const s of [-1,1])perimeter(plan,[48*s,north],[48*s,southEdge]);
    perimeter(plan,[-48,north],[48,north]);
    if(area!=='DOCK')perimeter(plan,[-48,southEdge],[48,southEdge]);
  }
  // Keep the valley floor and flight approaches open. These clearings are
  // fixed scenery and do not require, predict or animate a transport report.
  if(valley)plan.reserve(-3,4.5,91,18);
  // Leave a clear approach in front of the vehicle park's work tables,
  // including when the camera pulls back for a wider view.
  if(area==='TRAIL')for(const [x,z] of stations)plan.reserve(x,z+9,10,12);
  planting(plan,low);
  return k.finish();
}
