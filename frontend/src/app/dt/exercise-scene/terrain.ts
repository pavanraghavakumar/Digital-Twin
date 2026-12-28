import * as T from 'three';
import { amber, charcoal, Kit, light, Materials, navy, ocean, orange, randomFor, steel, white, type Spot } from './kit';
import { crane, pad, shelter, warehouse } from './models';
import type { Landscape, Site } from './locations';

// The scale maps 10 local metres to one drawing unit. The surrounding ground,
// roads and architecture are illustrations. They contain no future feed positions.
export const east=(x:number)=>x/10-50;
export const south=(y:number)=>35-y/10;
const {sin,cos,hypot,min,max,abs}=Math;
const clamp=(value:number)=>max(0,min(value,1));
const sand=0xead397;
const water=(id:Landscape)=>id==='REEF'||id==='DOCK'||id==='ISLAND';
const alpine=(id:Landscape)=>id==='LIFT'||id==='TRAIL';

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
  if(shore<0)return -.27;
  if(water(id))return -.22;
  // Keep a level footprint around the outer pads, apron and warehouses.
  const ridge=max(0,abs(z)-(alpine(id)?31:37)+3*sin(x*.15)+1.7*cos(x*.43+z*.1),alpine(id)?abs(x)-49:0);
  const weight=alpine(id)?1.48:id==='FIRE'?.52:.19;
  return -.19+min(23,ridge*weight)*(.62+.19*sin(x*.17+z*.23)+.17*cos(z*.54-x*.16));
}

// Expose stone on slopes between about 20° and 55°. The height fade leaves
// the flat exercise floor, water and shoreline colours intact.
export function rockExposure(height:number,normalY:number){
  return .68*T.MathUtils.smoothstep(height,0,1.5)*T.MathUtils.smoothstep(1-normalY,.06,.42);
}

export function surface(area:Landscape,palette:Materials,low:boolean){
  const geo=new T.PlaneGeometry(280,248,low?132:210,low?118:186).rotateX(-Math.PI/2);
  const positions=geo.getAttribute('position'),colors=new Float32Array(positions.count*3);
  const color=new T.Color(),from=new T.Color(),to=new T.Color();
  const seed=randomFor(area+'-surface');
  const grass=area==='FIRE'?0xc0a362:area==='FLOOD'?0x7ca886:alpine(area)?0x77976d:0x94ae78;
  for(let i=0;i<positions.count;i++){
    const x=positions.getX(i),z=positions.getZ(i),bank=coast(area,x,z),height=rise(area,x,z);
    positions.setY(i,height);
    const noise=(seed()-.5)*.066+.06*sin(x*.18+z*.17)+.045*cos(x*.42-z*.28);
    if(bank<0){
      const offshore=area==='REEF'||area==='ISLAND';
      const deep=offshore?0x145c87:area==='FLOOD'?0x4a837e:0x216884;
      color.lerpColors(from.setHex(offshore?0x74e6d1:0x79bdb9),to.setHex(deep),clamp(-bank/(offshore?17:8)));
      if(bank>-.74)color.lerp(to.setHex(0xe2f8eb),.36);
    }else{
      color.setHex(bank<1.25?sand:grass);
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
  return new T.Mesh(geo,palette.ground);
}

// Static infrastructure in scene units. Every link is decorative and never
// drives a vehicle or establishes the route of an activity.
const roads:Partial<Record<Landscape,Spot[]>>={
  TRAIL:[[-70,6],[-42,8],[-31,5],[-18,7],[-8,-6],[6,-14],[22,-9.5],[36,-12.5],[66,-5]],
  BRIDGE:[[-73,5],[-31,1.5],[-17,0],[13.5,0],[27.5,-2],[40,-3.5],[70,1]],
  RUNWAY:[[-59,7],[-35,7],[18,7],[42,7],[61,18]],
  LIFT:[[-57,22],[-41,15],[-27,6],[9,14],[24,8],[40,15],[66,16]],
  DEPOT:[[-66,4],[-42,4],[-28,2],[-15,-4],[-2,8.5],[10,11.5],[22,3],[37.5,-4],[68,-6]],
  FIRE:[[-62,5],[-42,3.5],[-28.5,-6],[-15.5,3.5],[-1,-3.5],[14,-4.5],[25,8.5],[40,-3],[69,-4]],
  FLOOD:[[-68,-1],[-43,-1],[-30,.5],[-15.5,10.5],[.5,12],[17.5,9],[25.5,-6.5],[38,-10],[70,-7]],
  DOCK:[[-64,-23],[17,-23],[72,-24]],
};

function nearest(x:number,z:number,path:Spot[]):Spot {
  let closest:Spot=[999,999];
  for(let i=1;i<path.length;i++){
    const [a,b]=path[i-1]!,[c,d]=path[i]!,dx=c-a,dz=d-b;
    const t=clamp(((x-a)*dx+(z-b)*dz)/(dx*dx+dz*dz));
    const u=a+dx*t,v=b+dz*t;
    if(hypot(x-u,z-v)<hypot(x-closest[0],z-closest[1]))closest=[u,v];
  }
  return closest;
}

function street(k:Kit,path:Spot[],width:number){
  for(const [i,b] of path.entries()){
    k.post(...b,width,.044,.003,0x637170);
    if(!i)continue;
    const a=path[i-1]!,dx=b[0]-a[0],dz=b[1]-a[1],count=Math.ceil(hypot(dx,dz)/2.9);
    k.link(a,b,width+.58,.07,-.15,0xc1b79d);
    k.link(a,b,width,.066,-.034,0x637170);
    const at=(t:number):Spot=>[a[0]+dx*t,a[1]+dz*t];
    for(let s=0;s<count;s++)k.link(at((s+.18)/count),at((s+.67)/count),.14,.017,.052,white);
  }
}

function runway(k:Kit,x:number,z:number,length:number,width:number){
  k.box(x,z,length+1,width+.84,.06,-.13,light);k.box(x,z,length,width,.1,-.059,0x455961);
  for(let i=-length/2+4.8;i<length/2-4;i+=4.7)k.box(x+i,z,2.35,.21,.02,.07,white);
  for(const s of [-1,1]){
    k.box(x,z+s*(width*.5-.26),length-.3,.14,.02,.07,white);
    for(let i=-length/2+.7;i<length/2;i+=3.4)k.post(x+i,z+s*(width/2+.18),.18,.29,.018,amber);
    for(let i=-2;i<=2;i++)k.box(x+s*(length/2-2.63),z+i*width*.14,3.67,width*.068,.03,.079,white);
  }
}

function bridges(k:Kit,area:Landscape){
  const high=area==='BRIDGE';
  k.at(high?-1.75:.5,high?0:11.91,0,high?0:.039,()=>{
    k.box(0,0,24,5.86,.31,-.27,steel);
    for(const side of [-1,1]){
      k.box(0,side*2.73,24,.17,.29,.045,white);
      for(const x of [-8,8]){
        k.box(x,0,.65,5.9,.62,-.49,charcoal);
        if(high)k.box(x,side*2.62,.52,.54,6.14,.15,white);
        if(high)for(let n=-2;n<=2;n++){
          const span=n*2.48;if(!span)continue;
          const distance=Math.hypot(span,5.9);
          k.part('block',x+span*.5,side*2.59,.105,.105,distance,3.15-distance/2,amber,0,Math.atan(span/5.9));
        }
      }
    }
  });
}

function canopy(k:Kit,x:number,z:number,y:number,seed:()=>number,conifer:boolean){
  const h=(1.33+seed()*2.28)*(conifer?1.22:1);
  k.post(x,z,.21,h*.53,y,0x665036);
  const dark=seed()>.4?0x236551:0x37684d,bright=seed()>.46?0x4f9059:0x70a459;
  if(conifer){
    k.part('canopy',x,z,h*.65,h*.65,h*.72,y+h*.17,dark);
    k.part('canopy',x,z,h*.49,h*.49,h*.61,y+h*.39,bright);
  }else k.part('rock',x,z,h*.83,h*.77,h*.74,y+h*.28,bright);
  k.shadow(x+.18,z+.18,h*.8,h*.64,y+.12);
}

export function landscape(area:Landscape,palette:Materials,sites:Site[],low:boolean){
  const k=new Kit(palette),seed=randomFor(area+'-scenery');
  const road=roads[area];
  const highway:Spot[]|undefined=road?[[-124,road[0]![1]],...road,[124,road[road.length-1]![1]]]:undefined;
  const lanes:Spot[][]=highway?[highway]:[];
  const sitesXY=sites.filter(p=>p.index!==5).map((p):Spot=>[east(p.x),south(p.y)]);
  for(const site of sites){
    // Reserve the roster's footprints when scattering scenery, without adding
    // a road, concrete station or jetty for each individual person or vehicle.
    if(site.index===5 || site.resource)continue;
    const x=east(site.x),z=south(site.y);
    if(water(area)){
      k.box(x,z,10.1,9.71,.51,-.46,steel);
      if(coast(area,x,z)<7 && ![1,4].includes(site.index)){
        k.box(x,z+5.75,3.88,3.06,.28,-.19,0xb99362);
        for(const s of [-1,1])k.post(x+s*1.78,z+6.9,.36,.74,-.31,charcoal);
      }
    }else if(highway){
      const outlet=nearest(x,z,highway);
      lanes.push([[x,z],outlet]);
      k.link([x,z],outlet,2.53,.05,-.093,0x91958b);
    }
  }
  if(highway)street(k,highway,area==='BRIDGE'?4.86:3.9);
  if(area==='BRIDGE'||area==='FLOOD')bridges(k,area);
  if(area==='RUNWAY'){
    runway(k,0,0,96,7.93);
    for(const x of [-42,-10,30,43])k.box(x,5.25,3.6,3.45,.12,-.09,steel);
    for(const x of [-44,-36,-28]){
      warehouse(k,x,-12,0x648394);k.box(x,-12,7.74,7.42,.31,-.17,0x819893);
    }
  }
  if(area==='LIFT'){
    pad(k,29,-9.5);pad(k,-38.5,-2);
    sitesXY.push([29,-9.5],[-38.5,-2]);
  }
  if(area==='ISLAND')runway(k,-32,-25.1,24,3.42);
  if(area==='DOCK'){
    k.box(0,-13,145,5.1,.26,-.15,0x8f9691);
    k.box(-13.5,-7.4,3.4,7,.24,-.18,0x94a29e);
    for(let i=-67;i<68;i+=2)k.box(i,-10.54,1.08,.32,.14,.11,amber);
    for(const x of [-53,-23,1,29,54]){
      k.box(x,-9.4,6,11,.4,-.24,0x94a29e);
      crane(k,x,-9.5);
    }
    for(const row of [0,1,2])for(let n=-9;n<10;n++){
      k.box(n*5,-30-2.08*row,4.7,1.84,1.51,-.14,[orange,navy,ocean,amber][Math.floor(seed()*4)]!);
    }
  }
  if(area==='DEPOT'){
    for(let x=-45;x<48;x+=10){
      warehouse(k,x,-29,x>0?ocean:steel);
      k.box(x,-29,8.85,8.93,.28,-.12,0x91a29c);
    }
    for(let n=-29;n<=28;n++)for(const i of [-1,1]){
      k.box(n*1.92,27+1.16*i,1.83,1.8,1.31,-.05,[orange,navy,steel,white][Math.floor(seed()*4)]!);
    }
    k.box(0,27,124,7.4,.14,-.18,0x667980);
  }
  // Scatter only outside site footprints, routes and the airfield.
  for(let i=0;i<(low?840:1900);i++){
    const x=seed()*156-78,z=seed()*108-54,bank=coast(area,x,z),h=rise(area,x,z);
    if(sitesXY.some(([u,v])=>hypot(x-u,z-v)<7.3))continue;
    if(bank<-2.8){
      if(!low && seed()>.21)k.box(x,z,seed()*1.9+.39,.071,.025,-.23,seed()>.73?0x70b5c5:0x438fa7,.16);
      continue;
    }
    if(bank<2.2||area==='DOCK'||(area==='RUNWAY'&&abs(z)<18)||(area==='DEPOT'&&abs(z)<31))continue;
    if(area==='ISLAND'&&abs(z+25)<4.5&&x<-16)continue;
    if(area==='FLOOD'&&abs(z-22)<7&&abs(x-31)<13)continue;
    if(area==='LIFT'&&abs(z)<5&&x< -22)continue;
    if(lanes.some(path=>{const [u,v]=nearest(x,z,path);return hypot(x-u,z-v)<3.57;}))continue;
    if(h>4.3||seed()>.91){
      const w=seed()*2.95+.57;
      k.part('rock',x,z,w,w*.87,w*.65,h-w*.15,h>9&&area==='LIFT'?0xe0f2f5:0x78867c);
    }else if(sin(x*.23)+cos(z*.28)>(area==='FIRE'?-.98:-.49)){
      canopy(k,x,z,h,seed,alpine(area)||area==='FIRE');
    }
  }
  if(area==='FLOOD'){
    for(const x of [22,28,34,40])for(const z of [19,25])shelter(k,x,z,z===19?orange:white);
  }
  return k.finish();
}
