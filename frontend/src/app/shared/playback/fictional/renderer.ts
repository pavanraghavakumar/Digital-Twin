/** Offline, instanced 3D stage. All animation is an absolute sample of the shared player cursor. */
import * as T from 'three';
import {canvasViewport} from '../../webgl-viewport';
import type { Frame, Instance, Piece } from './story';

export interface ScreenName {label:string;x:number;y:number;kind:string}
type Shape=Piece['shape']|'shadow';
const yaw=(h:number)=>-h*Math.PI/180;
const rotation=(x=0,y=0,z=0)=>new T.Quaternion().setFromEuler(new T.Euler(x,y,z));
const vector=(x:number,y:number,z:number)=>new T.Vector3(x,z,-y);
const scale=(x:number,y:number,z:number)=>new T.Vector3(x,z,y);
const tint=new T.Color();

export class BasinRenderer {
  private readonly stage=new T.Scene();
  private readonly eye=new T.OrthographicCamera(-48,48,32,-32,.1,400);
  private readonly gl:T.WebGLRenderer;
  private readonly meshes=new Map<Shape,T.InstancedMesh>();
  private readonly base=new T.Matrix4();
  private readonly matrix=new T.Matrix4();
  private readonly listeners=new AbortController();
  private disposed=false;
  private width=0;
  private height=0;
  constructor(private readonly surface:HTMLCanvasElement,onLoss:()=>void) {
    const gl=this.gl=new T.WebGLRenderer({canvas:surface,powerPreference:'low-power',antialias:true});
    gl.setPixelRatio(Math.min(1.25,devicePixelRatio||1));
    this.stage.background=new T.Color('#b7cfca');
    const sun=new T.DirectionalLight('#ffe1bc',2.8);
    sun.position.set(12,36,18);
    this.stage.add(sun,new T.HemisphereLight('#e7ffff','#9ca888',1.65));
    const standard=new T.MeshStandardMaterial({flatShading:true,roughness:.9});
    const register=(key:Shape,geometry:T.BufferGeometry,count:number,material:T.Material=standard)=>{
      const batch=new T.InstancedMesh(geometry,material,count);
      batch.frustumCulled=false;batch.instanceMatrix.setUsage(T.DynamicDrawUsage);
      batch.setColorAt(0,tint);batch.count=0;
      this.meshes.set(key,batch);this.stage.add(batch);
    };
    register('box',new T.BoxGeometry(),700);
    register('cone',new T.ConeGeometry(.5,1,8),100);
    register('ball',new T.SphereGeometry(.5,8,4),200);
    register('wheel',new T.CylinderGeometry(.5,.5,1,8).rotateZ(Math.PI/2),100);
    register('shadow',new T.CircleGeometry(.5,16).rotateX(-Math.PI/2),64,
      new T.MeshBasicMaterial({transparent:true,opacity:.24,depthWrite:false}));
    surface.addEventListener('webglcontextlost',event=>{event.preventDefault();onLoss();},{signal:this.listeners.signal});
  }

  private put(shape:Shape,point:T.Vector3,size:T.Vector3,color:string,q=new T.Quaternion()){
    const mesh=this.meshes.get(shape)!;
    const n=mesh.count++;
    if(n>=mesh.instanceMatrix.count)throw Error('Story budget exceeded');
    this.matrix.compose(point,q,size).premultiply(this.base);
    mesh.setMatrixAt(n,this.matrix);mesh.setColorAt(n,tint.set(color));
  }

  private draw(item:Instance,t:number,wide:boolean,reduced:boolean){
    const {actor,model,pose,clip,impact,flash,distance,smoke}=item;
    const person=['Luma','Vale','Crew'].includes(actor.model_key);
    const vehicle=actor.model_key==='Sunbird'||actor.model_key==='Dusk';
    this.base.compose(vector(pose[0],pose[1],pose[2]+(vehicle?.06:0)),rotation(0,yaw(pose[3])),new T.Vector3(1,1,1));
    if(!actor.parent&&(vehicle||person))this.put('shadow',vector(.32,-.15,.1),
      vehicle?scale(3.6,5.9,1):scale(1.45,1,1),'#273835');
    for(const p of model.parts){
      if(wide&&(p.level==='near'||this.width<650&&p.level==='medium'))continue;
      if(p.joint==='whole'&&item.damaged||p.joint==='dent'&&!item.damaged)continue;
      const pos=vector(...p.at),size=scale(...p.size);
      let q=rotation();
      if(p.joint==='wheel') {
        // Freeze the final wheel angle, including on direct seeks after an impact.
        q=rotation(-distance/.53);
      }else if(vehicle){
        pos.y+=impact*.19;pos.z+=flash*.23; q=rotation(impact*.04,0,impact*.05);
      }else if(person){
        const side=Math.sign(p.at[0]);
        const walk=clip==='walk'&&!reduced;
        const stride=walk?Math.sin(distance*5.4)*side:0;
        const crouch=clip==='shelter'||clip==='ride';
        const response=clip==='respond';
        if(p.joint==='leg'||p.joint==='boot'){
          if(crouch){pos.y*=.55;pos.z-=p.joint==='boot'?.32:.17;size.y*=p.joint==='leg'?.65:1;q=rotation(.46);}
          else {pos.z+=stride*(p.joint==='leg'?.12:.26);pos.y+=walk?Math.max(0,Math.cos(distance*5.4)*side)*.14:0;
            q=rotation(p.joint==='leg'?stride*.45:0);}
        }else{
          if(crouch){pos.y-=.38;pos.z-=.15;q=rotation(-.21);}
          if(p.joint==='prop'&&response){
            pos.z=-.84+flash*.13;pos.y=1.39;q=rotation(-Math.PI/2);
          }
          if(p.joint==='arm'||p.joint==='hand'){
            const raised=response||clip==='shelter';
            if(raised){
              pos.z-=p.joint==='arm'?.24:.55;pos.y+=p.joint==='arm'?.05:.41;
              q=rotation(-1.38);pos.z+=flash*.12;
            }else {pos.z-=stride*.2;q=rotation(-stride*.45);}
          }
        }
      }
      this.put(p.shape,pos,size,p.color,q);
    }
    if(flash>0){
      const size=(vehicle?1.2:.67)*flash;
      const x=vehicle?-.52:.37,y=vehicle?3.41:1.24,z=vehicle?2.51:1.39;
      this.put('ball',vector(x,y,z),scale(size,size*1.65,size),'#ffe79a');
      this.put('box',vector(x,y+1.88,z),scale(.09*flash,2.4*flash,.09*flash),'#ffcb76');
    }
    if(impact>0){
      for(const side of [-1,1]){
        this.put('ball',vector(1.54,-1.4+side*impact,1.48+impact*.4),
          scale(.38*impact,.69*impact,.23*impact),'#ffba49');
        this.put('ball',vector(1.91*side,-1.5,.18+impact*.17),
          scale(.64*impact,1.41*impact,.53*impact),'#c59b6b');
      }
    }
    if(smoke>0){
      for(let j=0;j<4;j++){
        const r=(.6+j*.19)*(1-smoke);
        this.put('ball',vector(1.4+smoke*.92,-1+j*.24,1.78+smoke*2.6+j*.42),
          scale(r,r,r*1.2),j%2?'#756a67':'#8e8179');
      }
    }
    if(item.wheels&&t<12){
      for(let j=0;j<4;j++){
        const n=(distance*.25+j*.25)%1;
        const r=(1-n)*.68;
        this.put('ball',vector(j%2?-1.04:1.04,-2.8-n*1.7,.2+n*.23),scale(r,r,r*.75),'#cfb691');
      }
    }
  }

  render(frame:Frame) {
    if(this.disposed)return [];
    const width=Math.max(1,this.surface.clientWidth),height=Math.max(1,this.surface.clientHeight);
    if(this.width!==width||this.height!==height){
      this.width=width;this.height=height;this.gl.setSize(width,height,false);
      canvasViewport(this.gl);
    }
    const [x,y,span]=frame.camera;
    const aspect=width/height;
    const half=Math.max(span/2,span*.315*aspect);
    this.eye.left=-half;this.eye.right=half;this.eye.top=half/aspect;this.eye.bottom=-half/aspect;
    this.eye.position.copy(vector(x,y-75,84));this.eye.lookAt(vector(x,y,0));
    this.eye.updateProjectionMatrix();this.eye.updateMatrixWorld();
    for(const mesh of this.meshes.values())mesh.count=0;
    for(const item of frame.actors)this.draw(item,frame.time,span>50,frame.reduced);
    for(const mesh of this.meshes.values()){
      mesh.visible=!!mesh.count;mesh.instanceMatrix.needsUpdate=true;
      if(mesh.instanceColor)mesh.instanceColor.needsUpdate=true;
    }
    this.gl.render(this.stage,this.eye);
    if(this.gl.info.render.triangles>250000||this.gl.info.render.calls>180)throw Error('Renderer limit');
    // Project the labels using the same final camera and keep their screen-space
    // rectangles clear of other badges. Compact views use the map's abbreviations.
    const labels:ScreenName[]=[];
    const occupied:{x:number;y:number;half:number}[]=[];
    const compact=width<650;
    const add=(label:string,p:T.Vector3,kind:string,offset=0)=>{
      const v=p.project(this.eye);
      if(Math.abs(v.x)>=.99||Math.abs(v.y)>=1)return;
      const half=label.length*(compact?3.75:4.3)+8;
      const projected=(v.x+1)*width/2;
      const x=Math.max(half+1,Math.min(width-half-1,projected+offset*(half+12)));
      const top=(1-v.y)*height/2;
      for(const dy of [0,-25,25,-50,50,-75,75]){
        const y=Math.min(height-2,Math.max(25,top+dy));
        if(occupied.some(r=>Math.abs(r.x-x)<r.half+half+2&&Math.abs(r.y-y)<24))continue;
        occupied.push({x,y,half});labels.push({label,x:x/width*100,y:y/height*100,kind});return;
      }
    };
    for(const {actor,pose,damaged} of frame.actors){
      if(actor.parent||actor.model_key==='Set')continue;
      const team=actor.model_key==='Luma'||actor.model_key==='Vale';
      if(team&&!actor.actor_key.endsWith('-3'))continue;
      const symbol=actor.model_key.slice(0,1)+(team?'':actor.actor_key.slice(-1));
      const name=compact?symbol:team?actor.model_key:actor.label;
      const e=pose[0]+(actor.actor_key==='dusk-1'?2:actor.actor_key==='dusk-2'?-2:0);
      add(name+(damaged?compact?' ×':' · hit':''),vector(e,pose[1],team?1.4:4.5),actor.model_key,
        team?(e<45?1:-1):0);
    }
    if(span>50&&!compact)for(const [name,[e,n]] of Object.entries(frame.places)) {
      add(name,vector(e+(name==='Glass Yard'?-4:0),n+(name==='Square'?-9:0),name==='Painted arch'?12:5),'place');
    }
    return labels;
  }
  dispose(){
    if(this.disposed)return;
    this.disposed=true;this.listeners.abort();
    const materials=new Set<T.Material>();
    for(const mesh of this.meshes.values()){
      mesh.geometry.dispose();mesh.dispose();
      for(const m of Array.isArray(mesh.material)?mesh.material:[mesh.material])materials.add(m);
    }
    materials.forEach(m=>m.dispose());this.meshes.clear();this.stage.clear();this.gl.dispose();
  }
}
