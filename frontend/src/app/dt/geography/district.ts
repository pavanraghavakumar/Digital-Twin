import * as T from 'three';
import { discard, Kit, type Materials, randomFor } from '../exercise-scene/kit';
import { campBuildings } from './record-camp';
import { buildRecordModel } from './record-model';
import { type Camp, type District, type Orbit, streetLevels } from './camps';

export interface DistrictFrame {
  roads:{x:number;y:number;name:string}[];
  pin:{x:number;y:number}|null;
  buildings:number;
  segments:number;
}

const extent=1240;
const size=2048;

// Coordinates in the archive are decimetres east and south, relative to
// the site. The road paint is a ground material, never a network basemap.
function groundMap(data:District,seed:string){
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=size;
  const ctx=canvas.getContext('2d',{alpha:false});
  if(!ctx)throw Error('Map texture unavailable');
  const factor=size/extent;
  ctx.fillStyle='#b3ac94';ctx.fillRect(0,0,size,size);
  ctx.translate(size/2,size/2);ctx.scale(factor,factor);
  const trace=(points:number[])=>{
    ctx.beginPath();
    for(let i=0;i<points.length;i+=2)ctx.lineTo(points[i]!/10,points[i+1]!/10);
  };
  const random=randomFor(seed);
  for(const [water,points] of data.land){
    trace(points);ctx.closePath();
    ctx.fillStyle=water?'#458da1':['#81965d','#8b9d66','#72945a'][Math.floor(random()*3)]!;
    ctx.fill();
  }
  for(let i=0;i<52000;i++){
    ctx.fillStyle=i%2?'#fffadd12':'#43392112';
    ctx.fillRect((random()-.5)*extent,(random()-.5)*extent,1+random()*2,1+random()*2);
  }
  for(const [,points] of data.buildings){
    trace(points);ctx.closePath();
    ctx.fillStyle='#756e5d';ctx.strokeStyle='#43383066';ctx.lineWidth=4;
    ctx.fill();ctx.stroke();
  }
  ctx.lineCap='round';ctx.lineJoin='round';
  for(const pass of [0,1,2]){
    for(const [width,,points] of data.roads){
      if(pass===2&&width<7)continue;
      trace(points);
      ctx.strokeStyle=pass===0?'#d5cbb3':pass===2?'#f8e3b8':width<3?'#d3c7ad':width<7?'#818580':'#646c71';
      ctx.setLineDash(pass===2?[4,4]:[]);
      ctx.lineWidth=pass===0?width+1.7:pass===2?.55:width;
      ctx.stroke();
    }
  }
  const texture=new T.CanvasTexture(canvas);
  texture.colorSpace=T.SRGBColorSpace;texture.anisotropy=4;
  return texture;
}

function ring(points:number[]){
  const polygon:T.Vector2[]=[];
  for(let i=0;i<points.length;i+=2)polygon.push(new T.Vector2(points[i]!/10,points[i+1]!/10));
  return polygon;
}

// One batched mesh keeps draw calls independent of the building count.
// Positive data values are OSM heights, negative values encode floor counts.
// The neutral two-storey fallback is a visual estimate only.
export function cityMesh(data:District){
  const vertices:number[]=[],colours:number[]=[],uv:number[]=[];
  const wall=new T.Color(),roof=new T.Color();
  const add=(p:T.Vector2,h:number,c:T.Color,u=-1)=>{
    vertices.push(p.x,h,p.y);colours.push(c.r,c.g,c.b);uv.push(u,h);
  };
  for(const [height,points,holes] of data.buildings){
    const h=height>0?height:height<0?-height*3.2:6.4;
    const outer=ring(points),inside=holes.map(ring);
    const faces=T.ShapeUtils.triangulateShape(outer,inside);
    const all=[outer,...inside].flat();
    const finish=Math.abs(points[0]!+points[1]!)%5;
    wall.setHex([0xebe3d0,0xc6b6a5,0xd2cdc0,0xe1d0b5,0xc6d1d1][finish]!);
    roof.setHex([0xd8c9ad,0xb8aba0,0x99a4a5,0xb38268,0xd5d4c8][finish]!);
    for(const f of faces){
      for(let i=2;i>=0;i--)add(all[f[i]!]!,h,roof);
    }
    for(const contour of [outer,...inside]){
      contour.forEach((a,i)=>{
        const b=contour[(i+1)%contour.length]!,w=a.distanceTo(b);
        add(a,0,wall,0);add(b,0,wall,w);add(b,h,wall,w);
        add(a,0,wall,0);add(b,h,wall,w);add(a,h,wall,0);
      });
    }
  }
  const mesh=new T.BufferGeometry();
  mesh.setAttribute('position',new T.Float32BufferAttribute(vertices,3));
  mesh.setAttribute('color',new T.Float32BufferAttribute(colours,3));
  mesh.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
  mesh.computeVertexNormals();
  return mesh;
}

function cityMaterial(){
  const material=new T.MeshLambertMaterial({side:T.DoubleSide,vertexColors:true});
  material.onBeforeCompile=shader=>{
    shader.vertexShader='varying vec2 wall;\n'+shader.vertexShader.replace('#include <uv_vertex>','#include <uv_vertex>\nwall=uv;');
    shader.fragmentShader='varying vec2 wall;\n'+shader.fragmentShader.replace('#include <color_fragment>',`
      #include <color_fragment>
      vec2 pane=abs(fract(wall/vec2(3.6,3.2))-0.5);
      float fade=1.0-smoothstep(1.1,3.5,max(fwidth(wall.x),fwidth(wall.y)));
      float glass=step(.12,wall.x)*step(pane.x,.26)*step(pane.y,.23)*fade;
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.065,.133,.163),glass*.91);
    `);
  };
  return material;
}

function campSet(palette:Materials,site:Camp){
  const kit=new Kit(palette);
  campBuildings(kit,true);
  kit.box(0,0,18.7,13.18,.09,-.1,0xb0ada2);
  buildRecordModel(kit,site.key==='hyderabad'?'stores':site.key==='delhi'?'office':'shelter');
  const group=kit.finish();
  group.scale.setScalar(.78);
  group.position.y=.13;
  group.traverse(node=>{if(node instanceof T.Mesh)node.castShadow=node.receiveShadow=true;});
  return group;
}

export class StreetScene {
  private readonly world=new T.Scene();
  private readonly eye=new T.PerspectiveCamera(38,1,.25,3200);
  private readonly light=new T.DirectionalLight(0xfff1d9,2.45);
  private readonly block:T.Mesh<T.BufferGeometry,T.MeshLambertMaterial>;
  private readonly floor:T.Mesh<T.PlaneGeometry,T.MeshLambertMaterial>;
  private readonly camp:T.Group;
  private readonly signs:{name:string;point:T.Vector3;priority:number}[]=[];
  private readonly ray=new T.Raycaster();
  private dirty=true;
  constructor(readonly site:Camp,private readonly data:District,palette:Materials){
    const light=this.light;
    light.position.set(-270,330,210);light.castShadow=true;
    Object.assign(light.shadow.camera,{left:-390,right:390,top:390,bottom:-390,near:1,far:1050});
    light.shadow.camera.updateProjectionMatrix();
    light.shadow.mapSize.set(1536,1536);
    light.shadow.bias=-.00008;light.shadow.normalBias=.08;
    this.world.background=new T.Color(0x9baea7);
    this.world.fog=new T.Fog(0xb9c9c3,670,1520);
    this.block=new T.Mesh(cityMesh(data),cityMaterial());
    this.block.castShadow=this.block.receiveShadow=true;
    this.floor=new T.Mesh(new T.PlaneGeometry(extent,extent).rotateX(-Math.PI/2),
      new T.MeshLambertMaterial({map:groundMap(data,site.key)}));
    this.floor.receiveShadow=true;
    this.camp=campSet(palette,site);
    this.world.add(light,light.target,new T.HemisphereLight(0xeaf5ff,0xc8bb9b,1.28),this.floor,this.block,this.camp);
    for(const [width,name,points] of data.roads){
      if(!name||name.length>34||width<3)continue;
      let length=0,point=new T.Vector3();
      for(let i=2;i<points.length;i+=2){
        const x=points[i]!,z=points[i+1]!,a=points[i-2]!,b=points[i-1]!;
        const len=Math.hypot(x-a,z-b);
        if(len>length){length=len;point=new T.Vector3((x+a)/20,.6,(z+b)/20);}
      }
      if(length>=45)this.signs.push({name,point,priority:width*Math.min(length,500)});
    }
    this.signs.sort((a,b)=>b.priority-a.priority);
  }

  draw(gl:T.WebGLRenderer,width:number,height:number,orbit:Orbit):DistrictFrame {
    const {yaw,pitch,level,east,south}=orbit;
    const distance=streetLevels[level-1]!;
    const focus=new T.Vector3(east,level>5?2:0,south);
    const horizontal=Math.cos(pitch)*distance;
    const eye=this.eye;
    eye.aspect=width/height;
    eye.fov=2*Math.atan(.344/Math.min(1,eye.aspect))*180/Math.PI;
    eye.position.set(horizontal*Math.sin(yaw),Math.sin(pitch)*distance,horizontal*Math.cos(yaw)).add(focus);
    eye.lookAt(focus);eye.updateProjectionMatrix();
    if(this.dirty){gl.shadowMap.needsUpdate=true;this.dirty=false;}
    gl.render(this.world,eye);
    const project=(point:T.Vector3)=>{
      const p=point.clone().project(eye);
      return {x:(p.x+1)*width/2,y:(1-p.y)*height/2,visible:Math.abs(p.z)<1};
    };
    const mark=project(new T.Vector3(0,5.4,0));
    const pin=mark.visible&&mark.x>45&&mark.x<width-45&&mark.y>49&&mark.y<height-25?mark:null;
    const roads:DistrictFrame['roads']=[];
    for(const sign of this.signs){
      const {x,y,visible}=project(sign.point);
      if(!visible||x<96||x>width-96||y<61||y>height-47||width<440&&y<95)continue;
      if(pin&&Math.abs(x-pin.x)<151&&Math.abs(y-pin.y)<69)continue;
      if(roads.some(r=>r.name===sign.name||Math.abs(x-r.x)<191&&Math.abs(y-r.y)<39))continue;
      roads.push({x,y,name:sign.name});
      if(roads.length>=Math.min(5,Math.ceil(width*height/82000)))break;
    }
    return {roads,pin,buildings:this.data.buildings.length,segments:this.data.roads.length};
  }

  pick(canvas:HTMLCanvasElement,x:number,y:number){
    const box=canvas.getBoundingClientRect();
    this.ray.setFromCamera(new T.Vector2(2*(x-box.left)/box.width-1,1-2*(y-box.top)/box.height),this.eye);
    const p=this.ray.intersectObject(this.floor)[0]?.point;
    if(!p)return;
    return {east:T.MathUtils.clamp(p.x,-325,325),south:T.MathUtils.clamp(p.z,-325,325)};
  }
  dispose(){
    this.light.shadow.dispose();
    this.floor.material.map?.dispose();
    for(const mesh of [this.block,this.floor]){mesh.geometry.dispose();mesh.material.dispose();}
    discard(this.camp);
    this.world.clear();
  }
}
