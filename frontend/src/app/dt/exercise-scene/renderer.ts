import * as T from 'three';
import { canvasViewport } from '../../shared/webgl-viewport';
import { CameraGesture } from '../geography/viewport';
import { amber, charcoal, discard, Kit, Materials, navy, white } from './kit';
import { arrangePins, distinctSites, type Landscape, type Site, type Tag } from './locations';
import { model, rosterModel } from './models';
import { east, landscape, south, surface } from './terrain';

export type Move='overview'|'above'|'focus'|'left'|'right'|'closer'|'farther';
const up=new T.Vector3(0,1,0);
const base=(p:Site)=>new T.Vector3(east(p.x),p.height/10,south(p.y));
const frames=(a:Site,b:Site)=>Math.hypot(a.x-b.x,a.y-b.y,a.height-b.height);
const heading=(p:Site)=>p.index===5||p.resource==='transport'?-(p.yaw??90)*Math.PI/180:0;

interface Station {
  centre:T.Vector3;
  height:number;
  cart?:T.Group;
  size:number;
}

/** Render only on a changed snapshot, replay frame, camera input or resize. */
export class ExerciseRenderer {
  private scene=new T.Scene();
  private camera=new T.OrthographicCamera(-64,64,40,-40,.2,550);
  private palette=new Materials();
  private renderer:T.WebGLRenderer;
  private sun=new T.DirectionalLight(0xffefd7,2.4);
  private terrain:ReturnType<typeof surface>;
  private furniture=new T.Group();
  private buildings=new T.Group();
  private flags=new T.Group();
  private markers=new Map<string,Station>();
  private resize:ResizeObserver;
  private controller=new AbortController();
  private drag=new CameraGesture();
  private points:Site[]=[];
  private centre=new T.Vector3();
  private selected:string|null=null;
  private sceneID='';
  private layoutID='';
  private signalID='';
  private width=0;
  private height=0;
  private zoom=1;
  private yaw=.14;
  private pitch=.73;
  private dirty=true;
  private disposed=false;
  private frame=0;
  private projected:{key:string;x:number;y:number;radius:number}[]=[];

  constructor(private canvas:HTMLCanvasElement,private area:Landscape,private low:boolean,
    private labels:(tags:Tag[])=>void,private pick:(key:string)=>void,private lost:()=>void){
    const context=canvas.getContext('webgl2',{antialias:!low,powerPreference:'low-power'});
    if(!context)throw new Error('WebGL 2 unavailable');
    const gl=this.renderer=new T.WebGLRenderer({canvas,context,antialias:!low,powerPreference:'low-power'});
    gl.setPixelRatio(low?1:Math.min(1.5,devicePixelRatio));
    const light=this.sun;
    light.position.set(-68,96,47);
    this.terrain=surface(area,this.palette,low);
    if(area==='DEPOT' || area==='TRAIL' || area==='LIFT'){
      // Keep the procedural relief usable while the local meadow tile
      // loads and if it is unavailable. No requests beyond this install.
      void new T.TextureLoader().loadAsync('/battles/aerial_grass_rock_diff_1k.jpg').then(tile=>{
        if(this.disposed){tile.dispose();return;}
        tile.wrapS=tile.wrapT=T.RepeatWrapping;
        tile.colorSpace=T.NoColorSpace;
        tile.repeat.set(6.7,5.9);
        tile.anisotropy=low?1:4;
        this.palette.ground.map=tile;
        this.palette.ground.needsUpdate=true;
        this.request();
      }).catch(()=>{ /* The vertex-coloured ground is always available. */ });
    }
    if(!low){
      // Cache the static installation. Replaying a task moves only its cart.
      gl.shadowMap.enabled=true;
      gl.shadowMap.type=T.PCFShadowMap;
      gl.shadowMap.autoUpdate=false;
      light.castShadow=this.terrain.receiveShadow=true;
      light.shadow.mapSize.set(1024,1024);
      Object.assign(light.shadow.camera,{left:-74,right:74,top:66,bottom:-66,near:1,far:230});
      light.shadow.camera.updateProjectionMatrix();
      light.shadow.bias=-.00035;
      light.shadow.normalBias=.085;
    }
    this.scene.background=new T.Color(0x8fb9ba);
    this.scene.add(light,new T.HemisphereLight(0xe5f4ff,0xb8c2ad,low?1.66:1.42),this.terrain);
    this.resize=new ResizeObserver(()=>this.request());
    this.resize.observe(canvas);
    const signal=this.controller.signal;
    canvas.addEventListener('webglcontextlost',event=>{event.preventDefault();this.lost();},{signal});
    canvas.addEventListener('pointerdown',event=>{
      if(this.drag.begin(event))canvas.setPointerCapture(event.pointerId);
    },{signal});
    canvas.addEventListener('pointermove',event=>{
      const movement=this.drag.move(event);
      if(!movement)return;
      const {dx,dy,pan}=movement;
      if(pan){
        const scale=(this.camera.right-this.camera.left)/Math.max(1,this.width);
        const c=Math.cos(this.yaw),s=Math.sin(this.yaw);
        this.centre.x=T.MathUtils.clamp(this.centre.x-(dx*c+dy*s)*scale,-50,50);
        this.centre.z=T.MathUtils.clamp(this.centre.z+(dx*s-dy*c)*scale,-35,35);
      }else{
        this.yaw-=dx*.008;
        this.pitch=T.MathUtils.clamp(this.pitch+dy*.007,.48,Math.PI/2-.001);
      }
      this.request();
    },{signal});
    canvas.addEventListener('pointerup',event=>{
      if(!this.drag.end(event))return;
      const box=canvas.getBoundingClientRect();
      const options=this.projected.map(p=>({...p,distance:Math.hypot(event.clientX-box.left-p.x,event.clientY-box.top-p.y)}))
        .filter(p=>p.distance<=p.radius).sort((a,b)=>a.distance-b.distance);
      if(options[0])this.pick(options[0].key);
    },{signal});
    for(const type of ['pointercancel','lostpointercapture'] as const)
      canvas.addEventListener(type,e=>this.drag.cancel(e.pointerId),{signal});
    canvas.addEventListener('wheel',event=>{
      if(document.activeElement!==canvas || event.ctrlKey || event.metaKey || event.altKey || !event.deltaY)return;
      event.preventDefault();this.move(event.deltaY<0?'closer':'farther');
    },{passive:false,signal});
  }

  move(action:Move){
    const station=this.markers.get(this.selected??'');
    switch(action){
      case 'overview':this.zoom=1;this.yaw=.14;this.pitch=.73;this.centre.set(0,0,0);break;
      case 'above':this.pitch=Math.PI/2-.001;this.yaw=0;break;
      case 'focus':
        if(!station)return;
        this.zoom=3.8;this.pitch=.54;
        this.centre.copy(station.centre).addScaledVector(up,station.height*.43);
        break;
      case 'closer':case 'farther':
        this.zoom=T.MathUtils.clamp(this.zoom*(action==='closer'?1.38:1/1.38),1,6);
        if(this.zoom===1)this.centre.set(0,0,0);
        else if(station)this.centre.copy(station.centre).addScaledVector(up,station.height*.43);
        break;
      default:this.yaw+=action==='left'?-.32:.32;
    }
    this.request();
  }

  update(sites:Site[],selected:string|null){
    if(this.disposed)return;
    const objects=distinctSites(sites,selected);
    const sceneID=JSON.stringify([this.area,objects.map(p=>[p.key,p.x,p.y,p.height,p.yaw,p.activity])]);
    const status=JSON.stringify([selected,objects.map(p=>[p.key,p.tone])]);
    this.points=objects;
    if(sceneID!==this.sceneID){
      this.sceneID=sceneID;this.signalID='';this.build();
      this.dirty=true;
    }
    if(status!==this.signalID){
      this.signalID=status;
      if(this.zoom>1){
        const next=this.markers.get(selected??'');
        if(next)this.centre.copy(next.centre).addScaledVector(up,next.height*.43);
      }
      this.selected=selected;
      this.indicate();this.dirty=true;
    }
    for(const p of this.points){
      const station=this.markers.get(p.key)!;
      if(station.cart){
        // Illustrate work inside the bound site. No travel between sites or
        // execution outcome is inferred. Scrubbing reproduces the same pose.
        station.cart.position.copy(station.centre);
        station.cart.position.x+=((p.progress??0)-.5)*6.6*station.size;
      }
    }
    this.request(false);
  }

  private build(){
    discard(this.buildings);
    for(const m of this.markers.values())if(m.cart)discard(m.cart);
    this.markers.clear();
    const locations=this.points.filter(p=>p.index!==5);
    const fixed=locations.filter(p=>!p.resource);
    const layoutID=JSON.stringify(locations.map(p=>[p.key,p.x,p.y]));
    if(layoutID!==this.layoutID){
      this.layoutID=layoutID;
      discard(this.furniture);
      this.furniture=landscape(this.area,this.palette,locations,this.low);
      this.scene.add(this.furniture);
    }
    const roster=new Kit(this.palette);
    for(const p of this.points){
      const centre=base(p);
      if(p.resource){
        // Draw all auxiliary markers in one batch per primitive instead of
        // allocating a mesh, material and draw call for each team or vehicle.
        const clearance=Math.min(...this.points.filter(q=>q!==p).map(q=>frames(p,q)));
        const scale=Math.min(1,clearance/21);
        let height=0;
        roster.at(centre.x,centre.z,centre.y,heading(p),()=>{height=rosterModel(roster,this.area,p,scale);});
        this.markers.set(p.key,{centre,height,size:.145*scale});
        continue;
      }
      const k=new Kit(this.palette);
      const nearest=Math.min(...fixed.filter(q=>q!==p).map(q=>frames(p,q)));
      // Stations are drawn as 92 m × 87 m plinths at overview scale. Shrink
      // only the vehicle when a report puts it next to a plinth.
      const gap=Math.min(...fixed.map(q=>Math.hypot(Math.max(0,Math.abs(p.x-q.x)-46),
        Math.max(0,Math.abs(p.y-q.y)-44),p.height-q.height)));
      const radius=this.area==='RUNWAY'||this.area==='DOCK'?58:this.area==='LIFT'?50:this.area==='BRIDGE'?26:39;
      const size=p.index===5?T.MathUtils.clamp(gap/radius,.24,1):Math.min(1,nearest/145);
      const height=model(k,this.area,p)*size;
      const group=k.finish();
      group.position.copy(centre);
      group.rotation.y=heading(p);
      group.scale.setScalar(size);
      if(p.index===5){
        // Draw the aircraft's footprint on the ground, even when airborne.
        const shadow=new Kit(this.palette);
        shadow.shadow(centre.x,centre.z,6*size,4.2*size,.105);
        this.buildings.add(shadow.finish());
      }
      this.buildings.add(group);
      const station:Station={centre,height,size};
      if(p.activity){
        const rider=new Kit(this.palette);
        rider.shadow(-.31,2.86,1.85,.94,.28);
        rider.box(0,3.19,1.42,.81,.28,.43,navy);
        rider.box(-.29,3.19,.75,.73,.23,.71,amber);
        rider.box(-.29,3.19,.65,.68,.46,.94,0x45636e);
        rider.box(-.29,3.19,.79,.79,.09,1.4,amber);
        rider.box(.43,3.19,.5,.74,.4,.72,white);
        for(const z of [2.85,3.53])rider.box(.14,z,.07,.07,.88,.71,charcoal);
        for(const x of [-.46,.46])for(const z of [2.79,3.59])
          rider.part('drum',x,z,.46,.46,.14,.41,charcoal,Math.PI/2,Math.PI/2);
        station.cart=rider.finish();station.cart.scale.setScalar(size);this.scene.add(station.cart);
      }
      this.markers.set(p.key,station);
    }
    if(locations.length>fixed.length)this.buildings.add(roster.finish());
    this.scene.add(this.buildings);
    if(!this.low){
      for(const group of [this.furniture,this.buildings])group.traverse(mesh=>{
        if(mesh instanceof T.InstancedMesh && mesh.material===this.palette.paint)
          mesh.castShadow=mesh.receiveShadow=true;
      });
      this.renderer.shadowMap.needsUpdate=true;
    }
  }

  showMarkers(visible:boolean){this.flags.visible=visible;this.request(false);}

  private indicate(){
    const visible=this.flags.visible;
    discard(this.flags);
    const k=new Kit(this.palette);
    const p=this.points.find(site=>site.key===this.selected);
    if(p){
      const {centre,size}=this.markers.get(p.key)!;
      // Leave the apron and access lanes visible, including at close range.
      const half=(p.index===5?4.2:4.75)*size,arm=1.25*size,stroke=.22*size;
      for(const a of [-1,1])for(const b of [-1,1]){
        const x=centre.x+a*half,z=centre.z+b*half,y=centre.y+.19;
        k.box(x-a*(arm-stroke)/2,z,arm,stroke,.06,y,0xffcd49);
        k.box(x,z-b*arm/2,stroke,arm-stroke,.06,y,0xffcd49);
      }
    }
    this.flags=k.finish();
    this.flags.visible=visible;
    this.scene.add(this.flags);
  }

  private request(camera=true){
    if(this.disposed)return;
    this.dirty ||= camera;
    if(this.frame)return;
    this.frame=requestAnimationFrame(()=>{
      this.frame=0;
      try{this.draw();}catch{this.lost();}
    });
  }

  private draw(){
    const w=this.canvas.clientWidth,h=this.canvas.clientHeight;
    if(!w||!h||this.disposed)return;
    if(w!==this.width||h!==this.height){
      this.width=w;this.height=h;this.renderer.setSize(w,h,false);canvasViewport(this.renderer);
      this.dirty=true;
    }
    if(this.dirty){
      const {camera,centre,yaw,pitch}=this;
      const c=Math.cos(yaw),s=Math.sin(yaw),ratio=w/h;
      const side=51*Math.abs(c)+35*Math.abs(s),near=35*Math.abs(c)+51*Math.abs(s);
      const half=Math.max(side/ratio,(near*Math.sin(pitch)+6*Math.cos(pitch)))*1.036/this.zoom;
      camera.position.set(s*Math.cos(pitch),Math.sin(pitch),c*Math.cos(pitch)).multiplyScalar(228).add(centre);
      camera.lookAt(centre);camera.left=-half*ratio;camera.right=half*ratio;camera.top=half;camera.bottom=-half;
      camera.updateProjectionMatrix();camera.updateMatrixWorld();
      const pixels=h/(half*2);
      this.projected=[];
      const pins=this.points.map(p=>{
        const station=this.markers.get(p.key)!;
        const foot=station.centre.clone().project(camera);
        const x=(foot.x+1)*w/2,y=(1-foot.y)*h/2;
        const height=station.height*pixels*Math.cos(pitch);
        this.projected.push({key:p.key,x,y:y-height/2,radius:Math.max(14,pixels*5*station.size)});
        return {key:p.key,index:p.index,x,y,height};
      });
      // Avoid a wall of numbers at overview scale. Every model stays pickable
      // through the canvas and linked list, including when its number is hidden.
      const visible=pins.filter(p=>p.index<=6 || this.selected===p.key || this.zoom>=2.5);
      this.labels(arrangePins(visible,w,h,this.selected).slice(0,Math.min(14,Math.max(6,Math.floor(w*h/18000)))));
      this.dirty=false;
    }
    this.renderer.render(this.scene,this.camera);
  }

  dispose(){
    if(this.disposed)return;
    this.disposed=true;
    this.controller.abort();this.resize.disconnect();cancelAnimationFrame(this.frame);
    for(const m of this.markers.values())if(m.cart)discard(m.cart);
    this.markers.clear();
    for(const group of [this.buildings,this.furniture,this.flags])discard(group);
    this.palette.ground.map?.dispose();
    this.sun.shadow.dispose();this.terrain.geometry.dispose();this.palette.dispose();this.scene.clear();
    this.renderer.dispose();this.renderer.forceContextLoss();
  }
}
