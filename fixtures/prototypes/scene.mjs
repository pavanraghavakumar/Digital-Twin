// Original procedural models. +X east, +Y up, -Z north. Every pose is a function of script time.
import * as T from './three.module.js';

const el = id => document.getElementById(id);
const presets = { Low: [8,6,.72], Medium: [16,12,1], High: [32,24,1.25] };
const families = ['person','tracked','building','aircraft','radar','ship','water'];
const start = performance.now();
const renderer = new T.WebGLRenderer({ canvas:el('view'), antialias:false, alpha:false });
renderer.info.autoReset = false;
const scene = new T.Scene();
scene.background = new T.Color(0xabc9d2);
scene.fog = new T.FogExp2(0xbdd7db,.0085);
const sunlight = new T.DirectionalLight(0xfff6df,2.35);
sunlight.position.set(-24,45,19);
scene.add(sunlight,new T.HemisphereLight(0xe7f3ff,0x97a2a8,1.8));
const camera = new T.PerspectiveCamera(39,1104/530,.4,250);
const overhead = new T.OrthographicCamera(-55,55,32,-32,.1,200);
overhead.position.set(0,110,0);
overhead.up.set(0,0,-1);
overhead.lookAt(0,0,0);
const group = new T.Object3D(), part = new T.Object3D();
const mat = new T.MeshStandardMaterial({roughness:.82,metalness:.06});
const shapes = {
  box:new T.BoxGeometry(), disc:new T.CylinderGeometry(.5,.5,1,12),
  round:new T.SphereGeometry(.5,10,7), cone:new T.ConeGeometry(.5,1,8),
};
const batches = {};
for (const [key, geo] of Object.entries(shapes)) {
  const mesh=new T.InstancedMesh(geo,mat,2400);
  mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
  mesh.count=0;
  scene.add(mesh);
  batches[key]=mesh;
}
const colour=new T.Color();
const paint={ink:0x243d4a,sea:0x367f96,cream:0xf4e6c9,rust:0xbf5936,amber:0xffab39,steel:0x55737b,light:0xf8f9e9};
let placements=[],family='',triangles={},resources={},playing=!matchMedia('(prefers-reduced-motion: reduce)').matches;
const {sin,cos,PI}=Math;
let level='Medium', t=0, previous=performance.now(), firstPaint=0;
const pick = (a,b) => level==='Low'?a:b;
function at(kind,id,x,y,z,yaw=0,detail=true) {
  family=kind;
  group.position.set(x,y,z); group.rotation.set(0,yaw,0); group.updateMatrix();
  if (kind) {
    placements.push({id:kind+'-'+id,east:x,north:-z,up:y,detail});
    triangles[family]??=[];
    triangles[family].push(0);
  }
}
function draw(key,c,x,y,z,w,h,d,rx=0,ry=0,rz=0) {
  const batch=batches[key];
  part.position.set(x,y,z); part.scale.set(w,h,d);
  part.rotation.set(rx,ry,rz);part.updateMatrix();
  part.matrix.premultiply(group.matrix);
  const index=batch.count++;
  if(index>=batch.instanceMatrix.count)throw new Error('Instance capacity exceeded');
  batch.setMatrixAt(index,part.matrix);batch.setColorAt(index,colour.set(c));
  if(family)triangles[family][triangles[family].length-1]+=batch.geometry.index.count/3;
}
const box=(...p)=>draw('box',...p);
const disc=(...p)=>draw('disc',...p);
const ball=(...p)=>draw('round',...p);
function limb(c,origin,angle,len,width,z) {
  box(c,origin[0]+sin(angle)*len/2,origin[1]-cos(angle)*len/2,z,width,len,width,0,0,angle);
}
function person(i,time,detail) {
  const a=time*4+i, x=-20+(i%8)*4.4+time*.72;
  at('person',i,x,0,3+Math.floor(i/8)*1.7,0,detail);
  if(!detail){disc(paint.amber,0,.65,0,.34,1.3,.34);return;}
  const hip=.96+.025*cos(a*2),coat=i%3?paint.amber:paint.rust;
  box(coat,0,hip+.29,0,.34,.61,.45);
  box(paint.cream,0,hip+.37,0,.35,.08,.46);
  ball(0xb77e60,0,hip+.77,0,.31,.36,.32);
  disc(paint.cream,.025,hip+.92,0,.4,.11,.36);
  for(const s of [-1,1]){
    const phase=a+(s===1?0:PI);
    // The support foot stays stationary relative to the pier through half a stride.
    const cycle=((phase%(2*PI))+2*PI)%(2*PI);
    const f=cycle/PI;
    const dx=(f<1?.5-f:f-1.5)*.72*PI/4, rise=f<1?0:.14*sin(PI*(f-1));
    const dy=hip-.11-rise, bend=Math.acos(Math.min(1,Math.hypot(dx,dy)/.92));
    const thigh=Math.atan2(dx,dy)+bend;
    limb(paint.ink,[0,hip],thigh,.46,.17,s*.115);
    limb(paint.steel,[sin(thigh)*.46,hip-cos(thigh)*.46],thigh-2*bend,.46,.15,s*.115);
    box(paint.ink,dx+.055,.06+rise,s*.115,.295,.12,.165);
    const arm=-dx*1.3;
    limb(coat,[0,hip+.55],arm,.3,.135,s*.288);
    limb(0xb77e60,[sin(arm)*.3,hip+.55-cos(arm)*.3],arm+.37,.28,.115,s*.288);
  }
}
function vehicle(i,time,detail) {
  at('tracked',i,-27+i%5*9+time*.92,0,-1-Math.floor(i/5)*4,0,detail);
  box(detail?0x537461:paint.amber,0,1,0,4.7,1.18,2.45);
  if(!detail)return;
  box(0x6e8c71,.5,1.98,0,2,1,2.04);
  box(0x274858,.56,2.15,0,2.02,.48,2.065);
  box(paint.cream,-1.3,1.64,0,.9,.13,1.64);
  for(const s of [-1,1]){
    box(0x303539,0,.55,1.16*s,5.1,.98,.56);
    for(let k=-2;k<=2;k++){
      disc(0x59636a,k,.55,s*1.46,.87,.09,.87,PI/2);
      box(0xb2b6a2,k,.55,s*1.52,.51,.085,.03,0,0,-time*.92/.44);
    }
    for(let k=0;k<13;k++)box(0x8a9186,-2.45+(k*.39+time*.92)%5.06,.06,s*1.16,.2,.1,.58);
  }
}
function harbour(time){
  at('water',0,0,-.38,22);
  box(paint.sea,0,-.2,0,142,.3,26);
  for(let k=0;k<pick(32,65);k++)
    box(0x77b4bd,-48+(k*19+time*.85)%100,-.04+.03*sin(k+time),-11+(k*7.3)%21,1.4+.35*cos(k),.03,.075);
  at('',0,0,0,0);
  box(0x9aa29a,0,-.5,-12,120,1,43);
  box(0x5d7379,0,.01,-5,95,.02,15);
  for(let k=-10;k<=10;k++)box(paint.cream,k*4,.04,-3,2,.04,.11);
  for(let k=-6;k<=6;k++)box(k%2?paint.amber:paint.ink,k*7,.18,9.25,6.9,.4,.47);
  at('building',0,-13,0,-19);
  box(paint.cream,0,3.2,0,17,6.4,10);
  for(const s of [-1,1])box(0x415863,s*4.25,7.2,0,8.95,.36,11,0,0,-s*.19);
  for(const s of [-1,1]){
    box(0x263d4a,s*4.4,2.4,5.1,6.4,4.8,.2);
    const shift=1.8+1.6*sin(time*.7);
    box(0x77918e,s*4.4,2.4+shift/2,5.25,6.18,4.8-shift,.13);
    for(let k=0;k<4;k++)box(0x75a3b0,s*(k*1.75+1),5.69,5.19,1.45,.78,.2);
  }
  at('radar',0,6,0,-18);
  disc(paint.cream,0,4,0,1,8,1);
  for(let k=1;k<=3;k++)disc(paint.rust,0,2*k,0,1.02,.6,1.02);
  box(paint.ink,0,8.65,0,4.5,1.55,.45,0,time*1.4);
  box(paint.amber,0,9.54,0,4.6,.18,.48,0,time*1.4);
  at('ship',0,-22+time*1.55,-.36+.09*sin(time*1.3),17,0);
  group.rotation.x=.025*sin(time);group.updateMatrix();
  box(paint.ink,0,.68,0,15,1.9,4.6);
  box(paint.rust,0,.24,0,15.18,.34,4.65);
  for(const s of [-1,1])box(paint.ink,7.66,.72,s*1,2.8,1.72,2.36,0,s*.43);
  box(paint.cream,-2,2.75,0,5.6,2.55,3.85);
  box(0x335169,-2,3.3,0,5.7,.77,3.89);
  disc(paint.cream,-1,5,0,.23,3.8,.23);
  box(paint.rust,-5,3.35,0,1.22,2.34,1);
  for(let i=1;i<10;i++)box(0xc2e1dc,-7.9-i*.68,.07,.48*sin(i+time*3),.64,.07,3.75-i*.32);
  at('aircraft',0,-32+time*2.9,8+5*sin(time*.1),-18+4*sin(time*.31),0);
  group.rotation.x=.16*cos(time*.31);group.updateMatrix();
  ball(paint.cream,0,0,0,9.7,1.43,1.58);
  for(const s of [-1,1]){
    box(paint.rust,0,0,s*2.66,2.05,.23,5.42,0,-s*.23);
    box(paint.steel,-3.6,.4,s,1,.13,2,0,-s*.3);
    box(paint.amber,2.5,0,s*2.8,.08,3.25,.15,time*10);
    disc(paint.ink,1.55,0,s*2.8,1.1,1.8,1.1,0,0,PI/2);
  }
  box(paint.rust,-3.65,1,0,1.2,1.9,.21,0,0,-.31);
  ball(0x396876,2.2,.55,0,2,.68,1.12);
}
function render(time){
  const [people,mobile]=presets[level];
  triangles={};placements=[];
  Object.values(batches).forEach(b=>b.count=0);
  harbour(time);
  for(let i=0;i<32;i++) person(i,time,i<people);
  for(let i=0;i<22;i++) vehicle(i,time,i<mobile-2);
  for(const b of Object.values(batches)){
    b.instanceMatrix.needsUpdate=true;
    if(b.instanceColor)b.instanceColor.needsUpdate=true;
    b.computeBoundingSphere();
  }
  camera.position.set(22+21*cos(time*.22),18+10*sin(time*.18),38+10*sin(time*.24));
  camera.lookAt(-2,2,-4);
  renderer.info.reset();
  const {width:w,height:h}=el('view');
  renderer.setViewport(0,0,w,h);renderer.render(scene,camera);
  renderer.setViewport(12,12,w*.22,h*.26);renderer.setScissor(12,12,w*.22,h*.26);
  renderer.setScissorTest(true);renderer.render(scene,overhead);renderer.setScissorTest(false);
  const buffers=new Set();
  function count(attr){if(attr)buffers.add(attr.array.buffer);}
  for(const b of Object.values(batches)){
    count(b.geometry.index);Object.values(b.geometry.attributes).forEach(count);
    count(b.instanceMatrix);count(b.instanceColor);
  }
  resources={triangles:renderer.info.render.triangles,draw_calls:renderer.info.render.calls,
    buffer_bytes:[...buffers].reduce((n,b)=>n+b.byteLength,0),target_bytes:w*h*8,
    textures:renderer.info.memory.textures,max_texture_edge:0,people,other_movers:mobile,
    proxies:placements.filter(p=>!p.detail).length,
    family_triangles:Object.fromEntries(families.map(k=>[k,Math.max(...triangles[k])]))};
  if(!firstPaint)firstPaint=performance.now()-start;
  el('seek').value=time;el('clock').textContent=time.toFixed(1)+' s';
  el('status').textContent=level+' · '+resources.triangles.toLocaleString('en')+' triangles · '+resources.draw_calls+' draw calls · '+resources.proxies+' markers';
  if(el('list').closest('details').open) {
    el('list').replaceChildren(...placements.map(p=>{
      const row=document.createElement('tr');
      for(const s of [p.id,p.east.toFixed(1),p.north.toFixed(1),p.up.toFixed(1),p.detail?'Model':'Marker']){
        const cell=document.createElement('td');cell.textContent=s;row.append(cell);
      }
      return row;
    }));
  }
}
function preset(name){
  level=name;el('level').value=name;
  const scale=presets[name][2];
  renderer.setSize(Math.round(1104*scale),Math.round(530*scale),false);
  render(t);
}
function freeze(value){playing=!value;el('pause').textContent=playing?'Pause':'Play';}
function loop(now){
  if(playing){t=(t+Math.min(.1,(now-previous)/1000))%24;render(t);}
  previous=now;requestAnimationFrame(loop);
}
el('pause').onclick=()=>freeze(playing);
el('reset').onclick=()=>{freeze(true);render(t=0);};
el('level').onchange=()=>preset(el('level').value);
el('seek').oninput=()=>{freeze(true);render(t=Number(el('seek').value));};
document.querySelector('details').ontoggle=()=>render(t);
freeze(!playing);preset(level);requestAnimationFrame(loop);
window.trial=async(name,count=120)=>{
  freeze(true);
  const begin=performance.now();
  preset(name);
  const samples=[];
  let previous=await new Promise(requestAnimationFrame);
  const prepare_ms=performance.now()-begin;
  let peak=0, calls=0;
  for(let i=0;i<count;i++){
    render(t=24*i/count);
    const now=await new Promise(requestAnimationFrame);
    peak=Math.max(peak,resources.triangles);calls=Math.max(calls,resources.draw_calls);
    samples.push(now-previous);previous=now;
  }
  return {...resources,triangles:peak,draw_calls:calls,level,first_paint_ms:firstPaint,
          ready_ms:performance.getEntriesByType('navigation')[0].domInteractive,prepare_ms,samples};
};
