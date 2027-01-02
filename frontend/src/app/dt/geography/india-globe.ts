import * as T from 'three';
import { EarthRelief, indiaTexture, readPlaces, type Place } from './earth-data';
import { camps, type Camp } from './camps';
import { exerciseLabel } from './exercise-location';

// These are view coordinates, never a conversion of an exercise's local grid.
export const india={latitude:21,longitude:78};
export type Centre=typeof india;
export const earthLimit=22;
export interface EarthFrame {
  centre:Centre;
  exercise?:ReturnType<typeof exerciseLabel>;
  tags:(Place&{x:number;y:number;left:boolean})[];
  pins:{site:Camp|null;x:number;y:number;angle:number}[];
  places:readonly Place[];
  height:number;
  place?:string;
  scale:{km:number;pixels:number};
}
const rad=Math.PI/180;
const halfFov=Math.tan(20*rad);
const distance=(zoom:number)=>2.25/zoom;

// Local scale at the centre of a perspective view, at mean sea level.
// The apparent scale changes toward the limb, so this is a reference only.
export function centreScale(width:number,height:number,zoom:number){
  const kmPerPixel=2*6371*distance(zoom)*halfFov/Math.min(width,height);
  const span=112*kmPerPixel;
  const power=10**Math.floor(Math.log10(span));
  const km=power*(span>=5*power?5:span>=2*power?2:1);
  return {km,pixels:km/kmPerPixel};
}

// SphereGeometry has the texture seam at -X. Longitude zero is +X and
// positive longitude faces -Z on the equirectangular NASA composite.
export function globeDirection({latitude,longitude}:Centre){
  const lat=latitude*rad,lon=longitude*rad;
  return new T.Vector3(Math.cos(lat)*Math.cos(lon),Math.sin(lat),-Math.cos(lat)*Math.sin(lon));
}

export function turnGlobe(view:Centre,dx:number,dy:number):Centre{
  return {
    latitude:Math.min(88,Math.max(-88,view.latitude+dy)),
    longitude:((view.longitude+dx+180)%360+360)%360-180,
  };
}

export function coordinates(point:Centre){
  const degree=(v:number)=>Math.abs(v).toFixed(2)+'°';
  return degree(point.latitude)+(point.latitude<0?' S':' N')+' · '+degree(point.longitude)+(point.longitude<0?' W':' E');
}

/** Fictional camp pins are independent of the recorded exercise grid. */
export class IndiaGlobe {
  private readonly world=new T.Scene();
  // At 22×, high ground is closer than 0.1 Earth radii. Clipping that
  // ground exposed the back of the atmosphere over the Tibetan Plateau.
  private readonly camera=new T.PerspectiveCamera(40,1,.008,12);
  private readonly sphere=new T.SphereGeometry(1,112,64);
  private readonly surface=new T.MeshLambertMaterial();
  private readonly sunlight=new T.DirectionalLight(0xfff6ec,2.2);
  private readonly cancel=new AbortController();
  private relief?:EarthRelief;
  private ground?:T.Mesh;
  private detail?:T.Texture;
  private depth?:T.DataTexture;
  private readonly sky=new T.Mesh(new T.PlaneGeometry(2,2),new T.ShaderMaterial({
    depthWrite:false,
    vertexShader:`
      varying vec2 plane;
      void main(){plane=position.xy;gl_Position=vec4(plane,0.999,1.0);}`,
    fragmentShader:`
      varying vec2 plane;
      void main(){
        float glow=1.0-smoothstep(0.0,1.45,length(plane-vec2(-0.09,0.23)));
        gl_FragColor=vec4(mix(vec3(.018,.054,.105),vec3(.084,.224,.325),glow),1.);
        #include <colorspace_fragment>
      }`,
  }));
  private places:Place[]=[];
  private directory:Place[]=[];
  private readonly ray=new T.Raycaster();
  private readonly haze=new T.ShaderMaterial({
    transparent:true,depthWrite:false,side:T.BackSide,
    vertexShader:`
      varying vec3 facing;
      varying vec3 eye;
      void main(){
        vec4 p=modelViewMatrix*vec4(position,1.0);
        facing=normalMatrix*normal;
        eye=-p.xyz;
        gl_Position=projectionMatrix*p;
      }`,
    fragmentShader:`
      varying vec3 facing;
      varying vec3 eye;
      void main(){
        float edge=abs(dot(normalize(facing),normalize(eye)));
        gl_FragColor=vec4(0.08,0.47,1.0,0.78*smoothstep(0.0,0.24,edge));
        #include <colorspace_fragment>
      }`,
  });
  private disposed=false;
  constructor(){
    this.sky.frustumCulled=false;this.sky.renderOrder=-1;this.world.add(this.sky);
    const atmosphere=new T.Mesh(this.sphere,this.haze);
    atmosphere.scale.setScalar(1.035);
    this.world.add(atmosphere,new T.AmbientLight(0xdef0ff,1.58),this.sunlight);
  }
  async load(){
    const signal=this.cancel.signal;
    const local=async(path:string)=>{
      const result=await fetch(path,{signal,credentials:'omit',mode:'same-origin'});
      if(!result.ok)throw Error('Missing globe data');
      return result;
    };
    const [grid,places,tiles,texture]=await Promise.all([
      local('/earth-relief-15m.bin').then(r=>r.arrayBuffer()),
      local('/india-places.json').then(r=>r.json()),
      local('/india-relief-z6.bin').then(r=>r.arrayBuffer()),
      new T.TextureLoader().loadAsync('/earth-july-2004.jpg'),
    ]);
    if(this.disposed){texture.dispose();return;}
    texture.colorSpace=T.SRGBColorSpace;this.surface.map=texture;
    this.relief=new EarthRelief(grid);
    this.depth=this.relief.bathymetry();
    this.places=readPlaces(places);
    this.directory=[...this.places].sort((a,b)=>a.name.localeCompare(b.name,'en'));
    const detail=await indiaTexture(tiles,signal);
    if(this.disposed){detail.dispose();return;}
    this.detail=detail;
    detail.colorSpace=T.SRGBColorSpace;
    // Blend only the tile perimeter, so orbiting across the edge always
    // returns to the global composite without seams or empty rectangles.
    this.surface.onBeforeCompile=shader=>{
      shader.uniforms['district']={value:detail};
      shader.uniforms['seabed']={value:this.depth};
      shader.fragmentShader='uniform sampler2D district, seabed;\n'+shader.fragmentShader.replace('#include <map_fragment>',`
        vec2 uvIndia = (vMapUv * vec2(360.0,180.0) - vec2(243.0,94.5)) / 36.0;
        vec2 margin = min(uvIndia,1.0-uvIndia);
        float weight = smoothstep(0.0,0.045,min(margin.x,margin.y));
        vec3 rgb=mix(texture2D(map,vMapUv),texture2D(district,uvIndia),weight).rgb;
        vec2 gridUV=(vMapUv*vec2(1440.,720.)+.5)/vec2(1441.,721.);
        float depth=texture2D(seabed,gridUV).r;
        vec2 stepUV=1./vec2(1441.,721.);
        float slope=texture2D(seabed,gridUV+stepUV).r-texture2D(seabed,gridUV-stepUV).r;
        float blue=smoothstep(0.,.006,rgb.b-min(rgb.r,rgb.g));
        float offshore=max(blue,1.-smoothstep(.004,.023,max(rgb.r,rgb.g)));
        float water=max(offshore*smoothstep(.0,.011,depth),blue*(1.-smoothstep(.004,.018,rgb.r+rgb.g))*.66);
        vec3 ocean=mix(vec3(.022,.295,.425),vec3(.006,.065,.22),sqrt(depth));
        ocean*=1.+clamp(slope*.72,-.25,.25);
        diffuseColor.rgb=rgb+ocean*water;
      `);
    };
    this.surface.needsUpdate=true;
    this.ground=new T.Mesh(this.relief.geometry(),this.surface);
    this.world.add(this.ground);
  }
  draw(gl:T.WebGLRenderer,width:number,height:number,view:Centre,zoom:number,exercisePoint?:Centre){
    const camera=this.camera;
    camera.aspect=width/height;
    camera.fov=2*Math.atan(halfFov/Math.min(1,camera.aspect))/rad;
    camera.updateProjectionMatrix();
    const direction=globeDirection(view);
    camera.position.copy(direction).multiplyScalar(1+distance(zoom));
    camera.lookAt(0,0,0);
    this.sunlight.position.copy(direction).add(new T.Vector3(-.35,.55,.28).applyQuaternion(camera.quaternion));
    gl.render(this.world,camera);
    const pins:EarthFrame['pins']=[];
    const project=(place:Centre)=>{
      const p=globeDirection(place);
      if(p.dot(camera.position)<1.015)return;
      p.multiplyScalar(1+Math.max(0,this.relief!.metres(place))*8/6371000).project(camera);
      return {x:(p.x+1)*width/2,y:(1-p.y)*height/2};
    };
    const cluster=zoom<=2;
    const chosen=this.places.find(place=>place.latitude===view.latitude&&place.longitude===view.longitude);
    for(const site of cluster?[null]:camps){
      const point=project(site??india);
      if(!point)continue;
      const {x,y}=point;
      if(x<4||x>width-4||y<3||y>height-30)continue;
      // Swing the pointer around the geographic point when two buttons would
      // touch. Keep the 28 px targets clear of the footer and label toggle.
      const reach=chosen?40:32,half=cluster?55:16;
      for(const angle of cluster?[0]:[0,-32,32,-90,90,180,145,-145]){
        const px=x+reach*Math.sin(angle*rad),py=y-reach*Math.cos(angle*rad);
        if(px<half||px>width-half||py<16||py>height-(chosen?75:53))continue;
        if(py<65&&px+half>width-101)continue;
        if(Math.abs(px-width/2)<21&&Math.abs(py-height/2)<21)continue;
        if(pins.some(pin=>Math.abs(pin.x-px)<31&&Math.abs(pin.y-py)<31))continue;
        pins.push({site,x:px,y:py,angle});
        break;
      }
    }
    const tags:EarthFrame['tags']=[];
    const boxes:{a:number;b:number;y:number}[]=[];
    const targets=this.places.filter(p=>camps.some(site=>site.city===p.name||site.key==='shimla'&&p.name==='Simla'));
    const candidates=zoom<=2?[{...india,name:'India'}]:[...(chosen?[chosen]:[]),...targets,...this.places];
    for(const place of candidates){
      const point=project(place);
      if(!point)continue;
      const {x,y}=point;
      if(y<21||y>height-53)continue;
      // A pin at a neighbouring city can occupy the normal label slot.
      // Try both sides and keep the marker on its true projected point.
      const reach=33+place.name.length*8;
      for(const left of [false,true]){
        const a=left?x-reach:x+10,b=left?x-10:x+reach;
        if(a<4||b>width-4||x<9||x>width-9)continue;
        if(y<61&&b>width-120||chosen&&a<291&&y>height-72)continue;
        if(pins.some(pin=>Math.abs(pin.y-y)<30&&pin.x>a-16&&pin.x<b+16))continue;
        if(Math.abs(y-height/2)<23&&a<width/2+12&&b>width/2-12&&
          Math.hypot(x-width/2,y-height/2)>5)continue;
        if(boxes.some(t=>Math.abs(t.y-y)<36&&a<t.b+6&&b>t.a-6))continue;
        boxes.push({a:Math.min(x-7,a),b:Math.max(x+7,b),y});
        tags.push({...place,x,y,left});
        break;
      }
      if(tags.length>=Math.min(zoom<6?9:15,Math.ceil(width*height/20500)))break;
    }
    // Existing cities and camps remain accessible. Fit the exercise badge
    // around their final screen positions, without evicting any place.
    const exercise=exercisePoint&&exerciseLabel(project(exercisePoint),width,height,pins,!!chosen,boxes);
    return {centre:view,tags,pins,exercise,height:Math.round(this.relief!.metres(view)),places:this.directory,
      place:chosen?.name,scale:centreScale(width,height,zoom)};
  }
  pick(canvas:HTMLCanvasElement,x:number,y:number):Centre|undefined{
    if(!this.ground)return;
    const rect=canvas.getBoundingClientRect();
    this.ray.setFromCamera(new T.Vector2(2*(x-rect.left)/rect.width-1,1-2*(y-rect.top)/rect.height),this.camera);
    const point=this.ray.intersectObject(this.ground)[0]?.point.normalize();
    if(!point)return;
    return {latitude:Math.asin(point.y)/rad,longitude:Math.atan2(-point.z,point.x)/rad};
  }
  dispose(){
    this.disposed=true;
    this.cancel.abort();this.ground?.geometry.dispose();this.detail?.dispose();
    this.surface.map?.dispose();this.surface.dispose();
    this.sky.geometry.dispose();this.sky.material.dispose();this.depth?.dispose();
    this.sphere.dispose();this.haze.dispose();this.world.clear();
  }
}
