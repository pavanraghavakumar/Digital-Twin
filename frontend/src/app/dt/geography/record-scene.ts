import * as T from 'three';
import { canvasViewport } from '../../shared/webgl-viewport';
import { discard, Kit, Materials, randomFor } from '../exercise-scene/kit';
import { drawRecordFooting, drawRecordGrid } from './record-map';
import { buildRecordModel, recordModel } from './record-model';
import { RecordCamp } from './record-camp';
import { IndiaGlobe, type Centre } from './india-globe';
import { readDistrict, type Camp, type Orbit } from './camps';
import { StreetScene } from './district';
import type { reliefProjection } from './relief';

type Lens=ReturnType<typeof reliefProjection>;
type Model=ReturnType<typeof recordModel>;

function surface(){
  const ctx=document.createElement('canvas').getContext('2d');
  if(!ctx)throw Error('Texture surface unavailable');
  const texture=new T.CanvasTexture(ctx.canvas);
  texture.colorSpace=T.SRGBColorSpace;
  return {ctx,texture};
}

// Locally generated concrete and gravel. Only the material is textured.
// The shelter, glazing, roof, vehicle, tyres and ground all have geometry.
function apron(){
  const {ctx,texture}=surface(),random=randomFor('record-apron');
  const side=512;
  ctx.canvas.width=ctx.canvas.height=side;
  ctx.fillStyle='#747b68';ctx.fillRect(0,0,side,side);
  const tiles=['#969892','#a0a097','#939590','#a6a69c'];
  for(let i=0;i<6;i++)for(let j=0;j<5;j++){
    ctx.fillStyle=tiles[Math.floor(random()*tiles.length)]!;
    ctx.fillRect(29+i*76,51+j*82,75,81);
  }
  for(let i=0;i<51000;i++){
    const n=random();
    ctx.fillStyle=n<.5?'#1f242620':'#f1efcd21';
    ctx.fillRect(random()*side,random()*side,1+random()*2,random()*3);
  }
  ctx.strokeStyle='#3d474640';ctx.lineWidth=4;
  ctx.beginPath();ctx.arc(256,256,251,0,Math.PI*2);ctx.stroke();
  texture.needsUpdate=true;
  return texture;
}

function paintTexture(){
  const {ctx,texture}=surface(),random=randomFor('exterior-finish');
  ctx.canvas.width=ctx.canvas.height=256;
  const wear=ctx.createLinearGradient(0,0,0,256);
  wear.addColorStop(0,'#c3c3bd');wear.addColorStop(.09,'#eeeeed');
  wear.addColorStop(.7,'#fafaf7');wear.addColorStop(1,'#c5c5be');
  ctx.fillStyle=wear;ctx.fillRect(0,0,256,256);
  for(let i=0;i<13000;i++){
    ctx.fillStyle=i%3===0?'#5c544a21':'#ffffff22';
    ctx.fillRect(random()*256,random()*256,random()*2.1,random()*3.2);
  }
  texture.needsUpdate=true;
  return texture;
}

interface Station {group:T.Group;type:Model;base:T.Mesh;body:T.Group;scale:number}

/** The same orthographic camera places the registered grid, the physical
 * meshes and the accessible DOM labels. The depth buffer hides rear faces. */
export class RecordScene {
  private readonly gl:T.WebGLRenderer;
  private readonly scene=new T.Scene();
  private readonly camera=new T.OrthographicCamera(-1,1,1,-1,1,10000);
  private readonly materials=new Materials();
  private readonly sun=new T.DirectionalLight(0xffedd0,2.3);
  private readonly pad=new T.CircleGeometry(10.2,72).rotateX(-Math.PI/2);
  private readonly slab=new T.PlaneGeometry(18.7,13.18).rotateX(-Math.PI/2);
  private readonly concrete=new T.MeshStandardMaterial({map:apron(),roughness:.97});
  private readonly grid=surface();
  private readonly stations=new Map<string,Station>();
  private readonly ray=new T.Raycaster();
  private readonly lightTarget=new T.Vector3();
  private dirty=true;
  private width=0;
  private height=0;
  private camp?:RecordCamp;
  private earth?:IndiaGlobe;
  private town?:StreetScene;
  private atlas?:Promise<unknown>;
  private readonly cancel=new AbortController();
  private ready?:Promise<void>;
  private disposed=false;

  constructor(canvas:HTMLCanvasElement,private readonly refresh:()=>void){
    const context=canvas.getContext('webgl2',{alpha:false,antialias:true,powerPreference:'low-power'});
    if(!context)throw Error('WebGL 2 unavailable');
    const gl=this.gl=new T.WebGLRenderer({canvas,context,antialias:true});
    this.materials.paint.map=paintTexture();
    this.grid.texture.generateMipmaps=false;
    this.grid.texture.minFilter=T.LinearFilter;
    this.scene.background=this.grid.texture;
    const sun=this.sun;
    gl.shadowMap.enabled=true;
    gl.shadowMap.autoUpdate=false;
    gl.shadowMap.type=T.PCFShadowMap;
    sun.castShadow=true;
    sun.shadow.mapSize.set(1024,1024);
    sun.shadow.bias=-.00035;
    sun.shadow.normalBias=.12;
    this.scene.add(sun,sun.target,new T.HemisphereLight(0xe2efff,0xc0bda8,1.58));
  }

  private build(key:string,type:Model){
    const kit=new Kit(this.materials);
    const scale=buildRecordModel(kit,type);
    const body=kit.finish();
    body.scale.setScalar(scale);
    body.traverse(node=>{
      if(node instanceof T.Mesh)node.castShadow=node.receiveShadow=true;
    });
    const base=new T.Mesh(this.pad,this.concrete);
    base.receiveShadow=true;
    base.position.y=-.02;
    const group=new T.Group();
    group.add(base,body);
    this.scene.add(group);
    const station:Station={group,type,base,body,scale};
    this.stations.set(key,station);
    this.dirty=true;
    return station;
  }

  private resize(width:number,height:number){
    const ratio=Math.min(Math.max(devicePixelRatio||1,1.5),2,2560/Math.max(width,height));
    const {gl,grid}=this;
    if(width!==this.width||height!==this.height||ratio!==gl.getPixelRatio()){
      this.width=width;this.height=height;
      gl.setDrawingBufferSize(width,height,ratio);
      // A texture's GPU allocation has immutable dimensions. Keeping the
      // old allocation here leaves old grid/compass pixels after a resize.
      grid.texture.dispose();
      grid.ctx.canvas.width=gl.domElement.width;grid.ctx.canvas.height=gl.domElement.height;
    }
    canvasViewport(gl);
  }
  loadGlobe(){
    if(!this.ready){
      this.earth=new IndiaGlobe();
      this.ready=this.earth.load().catch((error:unknown)=>{
        this.earth?.dispose();this.earth=undefined;this.ready=undefined;
        throw error;
      });
    }
    return this.ready;
  }
  globe(width:number,height:number,view:Centre,zoom:number,exercisePoint?:Centre){
    this.resize(width,height);
    return this.earth!.draw(this.gl,width,height,view,zoom,exercisePoint);
  }
  place(x:number,y:number){return this.earth?.pick(this.gl.domElement,x,y);}
  async loadAtlas(){
    this.atlas??=fetch('/india-streets.json',{mode:'same-origin',cache:'no-cache',credentials:'omit',signal:this.cancel.signal})
      .then(response=>{
        if(!response.ok)throw Error('Missing street data');
        return response.json();
      }).catch((error:unknown)=>{this.atlas=undefined;throw error;});
    return this.atlas;
  }
  streets(width:number,height:number,site:Camp,data:unknown,orbit:Orbit){
    this.resize(width,height);
    if(this.town?.site!==site){
      this.closeStreets();
      try{
        this.town=new StreetScene(site,readDistrict(data,site),this.materials);
      }catch(error){
        // Successful HTTP responses can still contain an incomplete extract.
        // A retry must be able to fetch a repaired copy.
        this.atlas=undefined;
        throw error;
      }
    }
    return this.town.draw(this.gl,width,height,orbit);
  }
  locate(x:number,y:number){return this.town?.pick(this.gl.domElement,x,y);}
  closeStreets(){this.town?.dispose();this.town=undefined;}

  draw(lens:Lens,boundary:number[][],selected:string|null){
    const {width,height,c,s,cy,cx,oy,factor,compression,rows,focused}=lens;
    if(!width||!height)return;
    const {gl,camera,sun,grid}=this;
    this.resize(width,height);
    if(focused&&!this.camp){
      this.camp=new RecordCamp(this.materials,()=>{if(!this.disposed)this.refresh();});
      this.scene.add(this.camp.group);
      this.dirty=true;
    }
    if(this.camp&&this.camp.group.visible!==focused){
      this.camp.group.visible=focused;this.dirty=true;
    }
    this.scene.background=focused?null:grid.texture;
    const ctx=grid.ctx;
    if(!focused){
      ctx.setTransform(ctx.canvas.width/width,0,0,ctx.canvas.height/height,0,0);
      drawRecordGrid(ctx,lens,boundary,compression);
    }
    const rise=Math.sqrt(1-compression*compression);
    Object.assign(camera,{left:-width/2,right:width/2,top:oy,bottom:oy-height});
    camera.updateProjectionMatrix();
    camera.position.set(s*rise,compression,c*rise).multiplyScalar(5000);
    camera.lookAt(0,0,0);
    const active=new Set<string>();
    let radius=0;
    for(const row of rows){
      if(!row.selectable||!row.symbolSize)continue;
      const size=row.symbolSize,type=recordModel(row);
      active.add(row.key);
      let station=this.stations.get(row.key);
      if(station&&station.type!==type){discard(station.group);station=undefined;}
      const {group,base,body,scale}=station??this.build(row.key,type);
      base.geometry=focused?this.slab:this.pad;
      // The motor pool uses the same physical truck scale as its neighbours.
      body.scale.setScalar(focused?1:scale);
      const x=(row.x-cx)*factor,y=(row.elevation??0)*factor,z=(cy-row.y)*factor;
      if(group.scale.x!==size||group.position.x!==x||group.position.y!==y||group.position.z!==z){
        group.position.set(x,y,z);group.scale.setScalar(size);this.dirty=true;
      }
      if(row.key===selected||!radius){
        this.lightTarget.copy(group.position);radius=size*(focused?47:13);
      }
      if(focused&&this.camp){
        this.camp.focus(type,group.position,size);
      }else drawRecordFooting(ctx,row.u,row.ground,size,row.key===selected,compression);
    }
    for(const [key,station] of this.stations){
      if(!active.has(key)){discard(station.group);this.stations.delete(key);this.dirty=true;}
    }
    if(!focused)grid.texture.needsUpdate=true;
    if(radius&&(this.dirty||!sun.target.position.equals(this.lightTarget))){
      sun.target.position.copy(this.lightTarget);
      sun.position.set(-1.3,2,1.12).multiplyScalar(radius).add(this.lightTarget);
      Object.assign(sun.shadow.camera,{left:-radius,right:radius,bottom:-radius,top:radius,near:1,far:5*radius});
      sun.shadow.camera.updateProjectionMatrix();
      gl.shadowMap.needsUpdate=true;this.dirty=false;
    }
    gl.render(this.scene,camera);
  }

  pick(x:number,y:number){
    const rect=this.gl.domElement.getBoundingClientRect();
    this.ray.setFromCamera(new T.Vector2(2*(x-rect.left)/rect.width-1,1-2*(y-rect.top)/rect.height),this.camera);
    let nearest=Infinity,key:string|undefined;
    for(const [id,{group}] of this.stations){
      const hit=this.ray.intersectObject(group)[0];
      if(hit&&hit.distance<nearest){nearest=hit.distance;key=id;}
    }
    return key;
  }

  dispose(){
    this.cancel.abort();this.closeStreets();
    this.disposed=true;
    this.earth?.dispose();this.camp?.dispose();this.slab.dispose();
    for(const station of this.stations.values())discard(station.group);
    this.stations.clear();
    this.grid.texture.dispose();this.concrete.map?.dispose();
    this.materials.paint.map?.dispose();
    this.concrete.dispose();this.pad.dispose();this.materials.dispose();
    this.sun.shadow.dispose();this.scene.clear();this.gl.dispose();
  }
}
