import * as T from 'three';
import { randomSource, type Battle } from './battles';

// Tileable slopes at several scales. The CPU bakes this once per sea scene.
// Mipmapping keeps fine ripples from turning into stripes at grazing angles.
export function rippleField() {
  const size=128, sample=randomSource(62831), heights=new Float32Array(size*size);
  for(const count of [4,8,16,32,64]){
    const cells=Float32Array.from({length:count*count},()=>sample()-.5);
    const at=(x:number,z:number)=>cells[(z%count)*count+x%count]!;
    const smooth=(x:number)=>x*x*(3-2*x);
    for(let i=0;i<heights.length;i++){
      const u=i%size*count/size,v=Math.floor(i/size)*count/size;
      const x=Math.floor(u),z=Math.floor(v),a=smooth(u-x),b=smooth(v-z);
      const lo=at(x,z)*(1-a)+at(x+1,z)*a,hi=at(x,z+1)*(1-a)+at(x+1,z+1)*a;
      heights[i]=heights[i]!+((1-b)*lo+b*hi)*Math.pow(8/count,.72);
    }
  }
  const texels=new Uint8ClampedArray(size*size*4);
  for(let i=0;i<heights.length;i++){
    const x=i%size,z=Math.floor(i/size);
    const at=(dx:number,dz:number)=>heights[((z+dz+size)%size)*size+(x+dx+size)%size]!;
    texels[i*4]=128+190*(at(1,0)-at(-1,0));
    texels[i*4+1]=128+190*(at(0,1)-at(0,-1));
    texels[i*4+2]=128+70*heights[i]!;
    texels[i*4+3]=255;
  }
  const map=new T.DataTexture(new Uint8Array(texels.buffer),size,size);
  map.wrapS=map.wrapT=T.RepeatWrapping;
  map.magFilter=T.LinearFilter;map.minFilter=T.LinearMipmapLinearFilter;
  map.generateMipmaps=true;map.needsUpdate=true;
  return map;
}

// Match the buoyancy equation in battles.water for both the sea and the wake.
const swell=`
  uniform float clock, storm;
  float level(vec2 p) {
    return storm*(sin(dot(p,vec2(.24,.1))+clock*1.3)*.17+
      sin(dot(p,vec2(.05,.43))-clock*.83)*.11+sin(dot(p,vec2(.9,.38))+clock*2.)*.055);
  }`;

export function oceanSurface(b:Battle,clock:{value:number},haze:string,ripples:T.Texture){
  const night=b.light==='Night',dusk=b.light==='Dusk';
  const uniforms={clock,storm:{value:b.id==='storm'?2.8:1},ripples:{value:ripples}};
  const surface=new T.ShaderMaterial({
    uniforms:{...uniforms,
      deep:{value:new T.Color(night?'#041626':dusk?'#0d3547':'#053d52')},
      sky:{value:new T.Color(haze)},sun:{value:new T.Color(night?'#9eb9d7':dusk?'#ffb071':'#fff1d8')},
      sunward:{value:new T.Vector3(-65,dusk?34:75,-54).normalize()},
    },
    vertexShader:swell+`
      varying vec3 wp;
      void main(){
        // Concentrate the mesh near the fleet, extend the outer ring past
        // the camera far plane. A square edge must never bisect the sky.
        vec2 p=position.xz, edge=max(abs(p)-185.,0.);
        p=p*.49+sign(p)*edge*edge*.060;
        wp=vec3(p.x,level(p),p.y);
        gl_Position=projectionMatrix*viewMatrix*vec4(wp,1.);
      }`,
    fragmentShader:`
      varying vec3 wp;
      uniform sampler2D ripples;
      uniform vec3 deep,sky,sun,sunward;
      uniform float clock,storm;
      void main(){
        vec3 eye=cameraPosition-wp;
        float d=length(eye);
        vec3 v=normalize(eye);
        vec2 p=wp.xz;
        vec3 low=texture2D(ripples,p*vec2(.021,.035)+clock*vec2(.007,-.004)).rgb-.5;
        vec2 fine=texture2D(ripples,mat2(.061,-.088,.116,.042)*p+
          low.xy*.031+clock*vec2(-.017,.009)).rg-.5;
        vec2 tilt=cos(dot(p,vec2(.24,.1))+clock*1.3)*vec2(.0408,.017)
          +cos(dot(p,vec2(.05,.43))-clock*.83)*vec2(.0055,.0473)
          +cos(dot(p,vec2(.9,.38))+clock*2.)*vec2(.0495,.0209);
        tilt=tilt*storm+(low.xy*.34+fine*.24)*sqrt(storm);
        vec3 n=normalize(vec3(-tilt.x,1.,-tilt.y));
        float fresnel=pow(1.-clamp(dot(v,n),0.,1.),4.);
        float sparkle=max(0.,dot(reflect(-v,n),sunward));
        float spec=pow(sparkle,130.)*1.6+pow(sparkle,18.)*.11;
        vec3 reflected=mix(sky*.50,sky,clamp(.37+low.z*.35+fresnel,0.,1.));
        vec3 rgb=mix(deep*(1.+low.z*.47+wp.y*.23),reflected,.044+.80*fresnel);
        rgb+=sun*spec;
        float foam=smoothstep(.42,.81,wp.y+low.z*.23)*smoothstep(-.15,.29,fine.x);
        rgb=mix(rgb,sky,foam*.74);
        rgb=mix(rgb,sky,smoothstep(95.,445.,d));
        gl_FragColor=vec4(rgb,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const wake=new T.ShaderMaterial({
    uniforms:{...uniforms,foam:{value:new T.Color(night?'#5c8396':dusk?'#b3b9ba':'#d5f1ed')}},
    transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-1,
    vertexShader:swell+`
      varying vec2 local;
      void main(){
        local=position.xz;
        vec4 p=modelMatrix*vec4(position,1.);
        p.y=level(p.xz)+.07;
        gl_Position=projectionMatrix*viewMatrix*p;
      }`,
    fragmentShader:`
      varying vec2 local;
      uniform float clock;
      uniform sampler2D ripples;
      uniform vec3 foam;
      void main(){
        float aft=7.7-local.x,side=abs(local.y);
        vec3 noise=texture2D(ripples,(local+vec2(clock*1.9,0.))*vec2(.077,.23)).rgb;
        float edge=side-(.30+1.18*smoothstep(0.,4.,aft)+.18*aft+.29*(noise.b-.5));
        float bow=(1.-smoothstep(.06,.46+.03*aft,abs(edge)))*.84;
        float stern=smoothstep(13.,16.,aft)*(1.-smoothstep(.16,2.3+max(0.,aft-15.)*.22,side))*.77;
        float fade=smoothstep(0.,1.6,aft)*(1.-smoothstep(12.,33.,aft));
        float alpha=max(bow,stern)*fade*smoothstep(.18,.75,noise.g*.56+noise.b*.44);
        gl_FragColor=vec4(foam,alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  return {surface,wake};
}
