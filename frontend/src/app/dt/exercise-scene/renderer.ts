import * as T from 'three';
import { canvasViewport } from '../../shared/webgl-viewport';
import { CameraGesture } from '../geography/viewport';
import { discard, Kit, Materials } from './kit';
import { taskModel } from './task-model';
import { arrangePins, distinctSites, type Landscape, type Site, type Tag } from './locations';
import { model, rosterModel } from './models';
import { crossingRoute, east, landscape, south, surface } from './terrain';
import { vehicle } from './transport';
import { detailSurfaces } from './surfaces';

export type Move='overview'|'above'|'focus'|'left'|'right'|'closer'|'farther';
const up=new T.Vector3(0,1,0);
const base=(p:Site)=>new T.Vector3(east(p.x),p.height/10,south(p.y));
const frames=(a:Site,b:Site)=>Math.hypot(a.x-b.x,a.y-b.y,a.height-b.height);
const heading=(p:Site)=>p.index===5||p.resource==='transport'?-(p.yaw??90)*Math.PI/180:0;

interface Station {
  centre:T.Vector3;
  height:number;
  task?:ReturnType<typeof taskModel>;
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
  private surfaces:ReturnType<typeof detailSurfaces>;
  private convoy?:{groups:T.Group[];position:ReturnType<typeof crossingRoute>};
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
  private workView=true;
  private inset=false;
  private readonly reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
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
    this.surfaces=detailSurfaces(area,this.palette,low,()=>this.request(false));
    if(!low){
      // Cache the static installation. Task props move independently.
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

  private closeUp(station?:Station){
    return !!station?.task && this.workView && !this.inset;
  }

  private aim(station:Station){
    if(this.closeUp(station)){
      this.centre.copy(station.task!.root.position).addScaledVector(up,1.04*station.size);
    }else if(this.zoom>1){
      this.centre.copy(station.centre).addScaledVector(up,station.height*.43);
    }else this.centre.set(0,0,0);
  }

  move(action:Move){
    const station=this.markers.get(this.selected??'');
    switch(action){
      case 'overview':this.workView=false;this.zoom=1;this.yaw=.14;this.pitch=.73;this.centre.set(0,0,0);break;
      case 'above':this.pitch=Math.PI/2-.001;this.yaw=0;break;
      case 'focus':
        if(!station)return;
        this.workView=!!station.task;
        this.zoom=station.task?1:3.8;this.pitch=station.task ? .36 : .54;
        if(station.task)this.yaw=.16;
        this.aim(station);
        break;
      case 'closer':case 'farther':
        this.zoom=T.MathUtils.clamp(this.zoom*(action==='closer'?1.38:1/1.38),
          this.closeUp(station) ? .42 : 1,this.closeUp(station)?2.5:6);
        if(station)this.aim(station);
        else if(this.zoom===1)this.centre.set(0,0,0);
        break;
      default:this.yaw+=action==='left'?-.32:.32;
    }
    this.request();
  }

  update(sites:Site[],selected:string|null,inset=false){
    if(this.disposed)return;
    const objects=distinctSites(sites,selected);
    const sceneID=JSON.stringify([this.area,objects.map(p=>[p.key,p.x,p.y,p.height,p.yaw,p.activity,p.work?.kind,p.work?.staff,
      p.work?.kind==='brief'?p.label:null])]);
    const status=JSON.stringify([selected,inset,objects.map(p=>[p.key,p.tone])]);
    this.points=objects;
    if(sceneID!==this.sceneID){
      if(!this.markers.size && this.workView && objects.some(p=>p.work)){
        this.workView=!this.reduced;
        if(this.workView)this.pitch=.36;
      }
      this.sceneID=sceneID;this.signalID='';this.build();
      this.dirty=true;
    }
    if(status!==this.signalID){
      if(!this.signalID || selected!==this.selected || inset!==this.inset){
        this.inset=inset;
        const next=this.markers.get(selected??'');
        if(next)this.aim(next);
      }
      this.signalID=status;
      this.selected=selected;
      this.indicate();this.dirty=true;
    }
    for(const p of this.points){
      const station=this.markers.get(p.key)!;
      if(p.work)station.task?.seek(p.progress??0,p.work.active,p.work.finished,this.reduced);
    }
    this.request(false);
  }

  private build(){
    discard(this.buildings);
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
      if(p.work){
        const task=station.task=taskModel(this.palette,p.work.kind,p.work.staff,p.label);
        task.root.position.set(centre.x,centre.y+.265*size,centre.z+3.19*size);
        task.root.scale.setScalar(size);
      }
      this.markers.set(p.key,station);
    }
    if(locations.length>fixed.length)this.buildings.add(roster.finish());
    this.scene.add(this.buildings);
    if(!this.low){
      for(const group of [this.furniture,this.buildings])group.traverse(mesh=>{
        if(mesh instanceof T.InstancedMesh && (mesh.material===this.palette.paint||mesh.material===this.palette.leaves))
          mesh.castShadow=mesh.receiveShadow=true;
      });
      this.renderer.shadowMap.needsUpdate=true;
    }
    for(const station of this.markers.values())if(station.task)this.buildings.add(station.task.root);
  }

  showMarkers(visible:boolean){this.flags.visible=visible;this.request(false);}

  previewCrossing(seconds:number|null){
    if(this.area!=='FLOOD'&&this.area!=='BRIDGE')return;
    if(!this.convoy&&seconds!==null){
      const groups=(['rescue','truck'] as const).map(type=>{
        const k=new Kit(this.palette);
        vehicle(k,type);k.shadow(-.35,-.3,3.2,type==='truck'?7.8:5.72,.055);
        const model=k.finish();model.scale.setScalar(.57);this.scene.add(model);
        return model;
      });
      this.convoy={groups,position:crossingRoute(this.area)};
    }
    const convoy=this.convoy;
    if(!convoy)return;
    for(const [i,model] of convoy.groups.entries()){
      model.visible=seconds!==null;
      if(seconds===null)continue;
      const {x,z,yaw}=convoy.position(seconds,i);
      model.position.set(x,.012,z);model.rotation.y=yaw;
      // Never draw illustrative traffic through a reported vehicle.
      model.visible=!this.points.some(p=>(p.index===5||p.resource==='transport')&&
        Math.hypot(east(p.x)-x,south(p.y)-z)<4.1);
    }
    this.surfaces.time.value=seconds??0;
    this.request(false);
  }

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
      const {camera}=this,centre=this.inset?new T.Vector3():this.centre;
      const yaw=this.inset ? .14 : this.yaw,pitch=this.inset ? .73 : this.pitch;
      const focus=this.markers.get(this.selected??''),close=this.closeUp(focus);
      const c=Math.cos(yaw),s=Math.sin(yaw),ratio=w/h;
      const side=51*Math.abs(c)+35*Math.abs(s),near=35*Math.abs(c)+51*Math.abs(s);
      const wide=Math.max(side/ratio,(near*Math.sin(pitch)+6*Math.cos(pitch)))*1.036;
      const briefing=close&&focus?.task?.root.name==='task-brief';
      const framing=briefing?Math.max(2.45/ratio,1.55):Math.max(4.32/ratio,2.14);
      const half=this.inset?wide:close?framing*focus!.size/this.zoom:wide/this.zoom;
      // The orthographic camera sits far outside the valley. Cut away foreground
      // ridges and trees in work views while keeping the whole apron in frame.
      const distance=228;
      // As the user zooms out, admit enough of the ground for the lower
      // edge of the viewport. The selected task sits 1.04 units below aim.
      const groundDepth=(half*Math.cos(pitch)-1.04*(focus?.size??1))/Math.sin(pitch);
      camera.near=close?Math.max(.2,distance-Math.max(3.6*focus!.size,groundDepth)):.2;
      camera.position.set(s*Math.cos(pitch),Math.sin(pitch),c*Math.cos(pitch)).multiplyScalar(distance).add(centre);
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
      const visible=pins.filter(p=>!(close&&this.selected===p.key) && (p.index<=6 || this.selected===p.key || this.zoom>=2.5));
      this.labels(arrangePins(visible,w,h,this.selected).slice(0,Math.min(14,Math.max(6,Math.floor(w*h/18000)))));
      this.dirty=false;
    }
    this.renderer.render(this.scene,this.camera);
  }

  dispose(){
    if(this.disposed)return;
    this.disposed=true;
    this.controller.abort();this.resize.disconnect();cancelAnimationFrame(this.frame);
    this.markers.clear();
    for(const group of [this.buildings,this.furniture,this.flags])discard(group);
    if(this.convoy)for(const group of this.convoy.groups)discard(group);
    this.surfaces.dispose();
    this.sun.shadow.dispose();this.terrain.geometry.dispose();this.palette.dispose();this.scene.clear();
    this.renderer.dispose();this.renderer.forceContextLoss();
  }
}
