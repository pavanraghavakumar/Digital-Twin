import { BoxGeometry, Color, CylinderGeometry, DirectionalLight, Group, HemisphereLight, Mesh,
  MeshStandardMaterial, OrthographicCamera, Scene, SphereGeometry, Vector3, WebGLRenderer } from 'three';
import {canvasViewport} from '../../shared/webgl-viewport';
import { discard, Materials } from '../exercise-scene/kit';
import { taskModel } from '../exercise-scene/task-model';
import { activityKind } from './activity-kind';
import { stationLayout } from './station-layout';

type StationPose={
  activity:{activity_code:string;activity_name?:string|null;binding:string|null;staff:number};
  progress:number;finished:boolean;state?:string;
};

/** Preserve the staff count, including the operators already at the workbench.
 * The support team stays clear of the animated task and the progress strip. */
export function stationWork(palette:Materials,activity:StationPose['activity']){
  const count=Math.min(12,Math.max(0,activity.staff));
  const work=taskModel(palette,activityKind(activity.activity_code,activity.activity_name),count);
  work.root.position.set(0,.062,.04);
  work.root.scale.setScalar(.48);
  const remaining=count-work.operators;
  const support=Array.from({length:remaining},(_,person)=>{
    const row=Math.floor(person/4),rowSize=Math.min(4,remaining-row*4);
    return new Vector3((person%4-(rowSize-1)/2)*.8,.05,1.24+row*.64);
  });
  return {work,support};
}

/** Generic station diagrams only. No coordinates or movement here represent ground observations. */
export class ProjectedStage {
  private readonly scene=new Scene();
  private readonly renderer:WebGLRenderer;
  private readonly camera=new OrthographicCamera(-9,9,6,-6,.1,500);
  private readonly pads:Group[]=[];
  private focus=-1;
  private zoom=1;
  private readonly slab=new BoxGeometry(1,1,1);
  private readonly tube=new CylinderGeometry(.16,.20,.5,8);
  private readonly head=new SphereGeometry(.15,10,6);
  private readonly paints=new Map<number,MeshStandardMaterial>();
  private readonly palette=new Materials();
  private readonly teams:{work:ReturnType<typeof taskModel>;bar:Mesh}[]=[];
  private readonly resize:ResizeObserver;
  constructor(private canvas:HTMLCanvasElement,rows:StationPose[],low:boolean,failed:()=>void,private reduced=false) {
    const context=canvas.getContext('webgl2',{antialias:!low,powerPreference:'low-power'});
    if(!context || context.isContextLost())throw new Error('WebGL 2 unavailable');
    this.renderer=new WebGLRenderer({canvas,context,antialias:!low,powerPreference:'low-power'});
    this.renderer.setPixelRatio(low?1:Math.min(1.5,devicePixelRatio));
    this.scene.background=new Color(0x091828);
    const key=new DirectionalLight(0xfff1da,2.1);
    key.position.set(-3,10,7);
    const rim=new DirectionalLight(0x86d6ff,1.25);
    rim.position.set(5,5,-8);
    this.scene.add(new HemisphereLight(0xd7eeff,0x68899d,1.55),key,rim);
    const detailed=!low && rows.reduce((sum,r)=>sum+Math.min(12,r.activity.staff),0)<=48;
    rows.forEach(({activity})=>{
      const pad=new Group();
      this.pads.push(pad);
      this.scene.add(pad);
      const box=(x:number,y:number,z:number,w:number,h:number,d:number,color:number)=>{
        const mesh=new Mesh(this.slab,this.paint(color));
        mesh.position.set(x,y,z);mesh.scale.set(w,h,d);pad.add(mesh);
        return mesh;
      };
      box(0,-.25,0,4.6,.45,7,0x1b3850);
      box(0,0,-.1,4,.1,6.4,0x2b5265);
      for(const side of [-1,1]){
        box(side*1.85,.067,0,.04,.026,5.8,0x70a6b7);
        box(side*1.85,.073,-2.6,.18,.034,.52,0xf2c069);
      }
      box(0,.25,-1.65,3.2,.4,2.25,0x5b8298);
      const halls=activity.binding==='HALL';
      if(halls){
        for(const dx of [-1.4,1.4])for(const dz of [-2.55,-.75])box(dx,1.1,dz,.13,1.6,.13,0x93b7c7);
        box(0,1.98,-1.65,3.24,.16,2.3,0xb9d4de);
      }else if(activity.binding==='EQUIPMENT'){
        for(let j=0;j<3;j++)box(-.95+j*.94,.88,-1.6,.8,.8,1.68,0x9a875b);
      }else{
        box(0,.98,-1.82,2.7,1.1,.22,0xa5cfec);
        box(0,1,-1.68,2.42,.84,.04,0x1c516c);
      }
      const {work,support}=stationWork(this.palette,activity);
      pad.add(work.root);
      for(const position of support)this.worker(pad,position,detailed);
      box(0,.056,.67,3.38,.012,.026,0x70a6b7);
      box(0,.14,3.05,3.5,.15,.16,0x172738);
      this.teams.push({work,bar:box(0,.16,3.05,1,.16,.18,0x86bdff)});
    });
    this.resize=new ResizeObserver(()=>{
      try{
        this.fit();
        this.renderer.render(this.scene,this.camera);
      }catch{failed();}
    });
    try{
      this.fit();
      this.render(rows);
      this.resize.observe(canvas);
    }catch(error){this.dispose();throw error;}
  }
  private paint(color:number){
    let existing=this.paints.get(color);
    if(!existing){existing=new MeshStandardMaterial({color});this.paints.set(color,existing);}
    return existing;
  }
  private worker(pad:Group,position:Vector3,detailed:boolean){
    const root=new Group();
    const jacket=new Mesh(this.tube,this.paint(0x4daaea)),head=new Mesh(this.head,this.paint(0xdeab86));
    // The low-detail silhouette doubles as the legs and must meet the floor.
    jacket.position.y=detailed ? .51 : .345;
    jacket.scale.set(.92,detailed ? .72 : 1.38,.74);
    head.position.y=.81;
    head.scale.setScalar(.81);
    const cap=new Mesh(this.tube,this.paint(0xffbf3e));
    cap.scale.set(.78,.14,.83);cap.position.y=.91;
    root.add(jacket,head,cap);
    if(detailed){
      for(const side of [-1,1]){
        const leg=new Mesh(this.slab,this.paint(0x102937));
        const arm=new Mesh(this.slab,this.paint(0x91dcff));
        leg.scale.set(.106,.36,.13);leg.position.set(side*.082,.18,0);
        arm.scale.set(.08,.30,.10);arm.position.set(side*.20,.5,0);
        root.add(leg,arm);
      }
      const stripe=new Mesh(this.tube,this.paint(0xbaf3db));
      stripe.position.y=.48;stripe.scale.set(.96,.076,.8);
      root.add(stripe);
    }
    root.position.copy(position);
    root.rotation.y=Math.PI+Math.atan2(position.x,position.z);
    pad.add(root);
  }
  cameraView(focus:number,zoom:number){
    if(this.focus===focus && this.zoom===zoom)return;
    this.focus=focus;this.zoom=zoom;
    this.fit();
    this.renderer.render(this.scene,this.camera);
  }
  private fit(){
    const width=Math.max(1,this.canvas.clientWidth),height=Math.max(1,this.canvas.clientHeight),aspect=width/height;
    const selected=this.pads[this.focus],single=!!selected || this.pads.length===1;
    const layout=stationLayout(this.pads.length,aspect);
    this.pads.forEach((pad,i)=>{
      pad.visible=!selected || pad===selected;
      pad.position.set(layout[i]!.x,0,layout[i]!.z);
    });
    const target=selected?selected.position.clone():new Vector3();
    target.y=.72;
    this.camera.position.set(single?22:6,single?56:98,single?64:45).add(target);
    this.camera.lookAt(target);
    this.camera.updateMatrixWorld();
    // Size the view in camera space so even the front edge and high roofs
    // remain visible after rotating the device or changing the activity count.
    const corner=new Vector3();
    let half=1;
    for(const pad of this.pads){
      if(!pad.visible)continue;
      for(const x of [-2.3,2.3])for(const y of [-.5,2.1])for(const z of [-3.5,3.5]){
        corner.set(x,y,z).add(pad.position).applyMatrix4(this.camera.matrixWorldInverse);
        half=Math.max(half,Math.abs(corner.x)/aspect,Math.abs(corner.y));
      }
    }
    half=half*1.045/this.zoom;
    this.camera.left=-half*aspect;this.camera.right=half*aspect;this.camera.top=half;this.camera.bottom=-half;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width,height,false);
    canvasViewport(this.renderer);
  }
  render(rows:StationPose[]){
    this.teams.forEach((team,i)=>{
      const row=rows[i];
      if(!row)return;
      const ratio=row.progress;
      team.bar.scale.x=3.5*ratio;
      team.bar.position.x=-1.75+team.bar.scale.x/2;
      team.bar.material=this.paint(row.finished?0x66e3cc:0x86bdff);
      // A preview has progress only. In a projection, honour delayed and
      // incomplete states even when there is a partial interval to display.
      const active=row.state===undefined?ratio>0&&ratio<1:row.state==='In progress';
      team.work.seek(ratio,active,row.finished,this.reduced);
    });
    this.renderer.render(this.scene,this.camera);
  }
  dispose(){
    this.resize.disconnect();this.scene.clear();
    for(const team of this.teams)discard(team.work.root);
    this.palette.dispose();
    for(const shape of [this.slab,this.head,this.tube])shape.dispose();
    for(const material of this.paints.values())material.dispose();
    this.renderer.dispose();
  }
}
