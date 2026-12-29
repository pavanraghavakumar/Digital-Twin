import * as T from 'three';
import { EarthRelief, indiaTexture, readPlaces, type Place } from './earth-data';

// These are view coordinates, never a conversion of an exercise's local grid.
export const india={latitude:21,longitude:78};
export type Centre=typeof india;
export const earthLimit=22;
export interface EarthFrame {
  tags:(Place&{x:number;y:number})[];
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

/** Earth is a separate reference scene. There is no local-to-Earth transform
 * and no exercise pin until a package actually supplies geographic data. */
export class IndiaGlobe {
  private readonly world=new T.Scene();
  private readonly camera=new T.PerspectiveCamera(40,1,.1,12);
  private readonly sphere=new T.SphereGeometry(1,112,64);
  private readonly surface=new T.MeshLambertMaterial();
  private readonly sunlight=new T.DirectionalLight(0xfff6ec,2.2);
  private readonly cancel=new AbortController();
  private relief?:EarthRelief;
  private ground?:T.Mesh;
  private detail?:T.Texture;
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
    this.world.background=new T.Color(0x030f1e);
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
      shader.fragmentShader='uniform sampler2D district;\n'+shader.fragmentShader.replace('#include <map_fragment>',`
        vec2 uvIndia = (vMapUv * vec2(360.0,180.0) - vec2(243.0,94.5)) / 36.0;
        vec2 margin = min(uvIndia,1.0-uvIndia);
        float weight = smoothstep(0.0,0.045,min(margin.x,margin.y));
        diffuseColor *= mix(texture2D(map,vMapUv),texture2D(district,uvIndia),weight);
      `);
    };
    this.surface.needsUpdate=true;
    this.ground=new T.Mesh(this.relief.geometry(),this.surface);
    this.world.add(this.ground);
  }
  draw(gl:T.WebGLRenderer,width:number,height:number,view:Centre,zoom:number){
    const camera=this.camera;
    camera.aspect=width/height;
    camera.fov=2*Math.atan(halfFov/Math.min(1,camera.aspect))/rad;
    camera.updateProjectionMatrix();
    const direction=globeDirection(view);
    camera.position.copy(direction).multiplyScalar(1+distance(zoom));
    camera.lookAt(0,0,0);
    this.sunlight.position.copy(direction).add(new T.Vector3(-.35,.55,.28).applyQuaternion(camera.quaternion));
    gl.render(this.world,camera);
    const tags:EarthFrame['tags']=[];
    const chosen=this.places.find(place=>place.latitude===view.latitude&&place.longitude===view.longitude);
    const candidates=zoom<=2?[{...india,name:'India'}]:chosen?[chosen,...this.places]:this.places;
    for(const place of candidates){
      const p=globeDirection(place);
      if(p.dot(camera.position)<1.015)continue;
      p.multiplyScalar(1+Math.max(0,this.relief!.metres(place))*8/6371000).project(camera);
      const x=(p.x+1)*width/2,y=(1-p.y)*height/2;
      const right=x+42+place.name.length*8;
      if(x<14||right>width||y<21||y>height-53)continue;
      if(y<61&&right>width-120)continue;
      if(chosen&&x<291&&y>height-72)continue;
      if(Math.abs(y-height/2)<23&&x<width/2+15&&x+34+place.name.length*8>width/2&&
        Math.hypot(x-width/2,y-height/2)>5)continue;
      if(tags.some(t=>Math.abs(t.y-y)<36&&Math.abs(t.x-x)<46+8*(x>t.x?t.name:place.name).length))continue;
      tags.push({...place,x,y});
      if(tags.length>=Math.min(zoom<6?9:15,Math.ceil(width*height/20500)))break;
    }
    return {tags,height:Math.round(this.relief!.metres(view)),places:this.directory,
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
    this.sphere.dispose();this.haze.dispose();this.world.clear();
  }
}
