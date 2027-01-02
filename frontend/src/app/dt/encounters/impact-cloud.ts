import * as T from 'three';
import { rippleField } from './sea-surface';

// A bounded pool shared by all impacts. Each frame is reconstructed from
// event age, including the return to an earlier point on the timeline.
export function impactCloud(light:boolean){
  const noise=rippleField();
  const geometry=new T.PlaneGeometry();
  const material=new T.ShaderMaterial({
    transparent:true,depthWrite:false,
    uniforms:{noiseTile:{value:noise}},
    vertexShader:`
      varying vec2 st;
      varying vec3 layer;
      varying float seed;
      varying float aboveGround;
      void main(){
        vec4 centre=modelViewMatrix*vec4(instanceMatrix[3].xyz,1.);
        seed=instanceMatrix[2].z;
        st=uv-.5;
        layer=instanceColor;
        vec2 offset=position.xy*vec2(instanceMatrix[0].x,instanceMatrix[1].y);
        aboveGround=instanceMatrix[3].y+dot(viewMatrix[1].xy,offset)-instanceMatrix[0].y;
        centre.xy+=offset;
        gl_Position=projectionMatrix*centre;
      }`,
    fragmentShader:`
      uniform sampler2D noiseTile;
      varying vec2 st;
      varying vec3 layer;
      varying float seed;
      varying float aboveGround;
      void main(){
        float d=length(st);
        if(d>.5)discard;
        float density=texture2D(noiseTile,st*.69+seed).b;
        float wisps=texture2D(noiseTile,st*1.94+density*.24-seed).b;
        float cloud=density*.63+wisps*.37;
        float alpha=(1.-smoothstep(.11,.49,d+.37*(.55-cloud)))*(1.-smoothstep(.41,.5,d));
        alpha*=smoothstep(-.06,.63,aboveGround);
        float heat=layer.r+.98*(cloud-.53)-d*.69-st.y*.48;
        vec3 ash=mix(vec3(.018,.015,.014),vec3(.21,.194,.18),cloud*.78+st.y*.36);
        vec3 flame=mix(ash,vec3(1.62,.115,.006),smoothstep(.1,.38,heat));
        flame=mix(flame,vec3(3.8,.96,.084),smoothstep(.38,.76,heat));
        flame=mix(flame,vec3(5.6,3.9,1.43),smoothstep(.69,1.06,heat));
        vec3 dust=mix(vec3(.14,.089,.048),vec3(.67,.47,.24),cloud);
        vec3 spray=mix(vec3(.089,.19,.27),vec3(.95,1.1,1.2),cloud+.13);
        gl_FragColor=vec4(layer.b>.75?spray:layer.b>.25?dust:flame,alpha*layer.g);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const mesh=new T.InstancedMesh(geometry,material,light?152:288);
  const matrix=new T.Matrix4(),colour=new T.Color();
  mesh.count=0;mesh.frustumCulled=false;mesh.renderOrder=1;
  const emit=(x:number,y:number,z:number,w:number,h:number,heat:number,opacity:number,type:number,seed:number,floor=-10000)=>{
    if(mesh.count>=mesh.instanceMatrix.count||opacity<=0)return;
    matrix.makeScale(w,h,seed).setPosition(x,y,z);
    // The billboard shader uses only the diagonal for size. Store local
    // ground height off the diagonal to soften terrain intersections.
    matrix.elements[1]=floor;
    mesh.setMatrixAt(mesh.count,matrix);
    mesh.setColorAt(mesh.count++,colour.setRGB(heat,opacity,type));
  };
  // Use the last channel for the material family. Values are linear
  // shader parameters, not display colours.
  function hit(at:T.Vector3,age:number,seed:number,scale:number,kind:'fire'|'spray'|'earth'|'air'|'ship'){
    if(age<0||age>2.12)return;
    const wet=kind==='spray',sea=wet||kind==='ship',ground=kind!=='air';
    const spread=1-Math.exp(-age*5.1),fade=1-T.MathUtils.smoothstep(age,.46,2.12);
    if(ground)for(let i=0;i<(light?7:13);i++){
      const angle=seed+i*2.4,r=scale*spread*(4.6+1.42*Math.sin(21*i));
      const width=scale*(1.4+spread*4.15);
      const lift=sea?Math.max(-1,age*(12+i%5-10*age)):.18+age*(.63+.35*Math.sin(i));
      emit(at.x+r*Math.cos(angle),at.y+scale*lift,at.z+r*Math.sin(angle),
        width*(sea?.49:1.5),width*(sea?1.5:.56),0,fade*.62,sea?1:.5,seed+i*.27+age*.055,sea?-10000:at.y-.24);
    }
    const count=light?9:15;
    for(let i=0;i<count;i++){
      const angle=seed+2.4*i;
      const t=age-(i%4)*.042;
      if(t<0)continue;
      const spread=1-Math.exp(-t*6.3);
      const r=spread*scale*(.38+2.92*(1-i/count));
      const lift=t*(1.65+i%6*.77)+spread*(i%4*.62);
      const size=scale*(1.25+spread*(3+.47*(i%5))+1.35*t);
      const land=kind==='fire';
      const burn=kind==='earth'?0:land?.87-1.09*t-.18*(1-i/count)+.24*Math.sin(angle):
        1.16-.92*t-.28*(1-i/count)+.16*Math.sin(angle);
      emit(at.x+r*Math.cos(angle)+t*t*.72,at.y+scale*lift,at.z+r*Math.sin(angle),
        size,size*1.12,burn,fade*(wet?.64:land?.79:.88),wet?1:kind==='earth'?.5:0,angle*.61+t*.094,
        land||kind==='earth'?at.y-.24:-10000);
    }
    // A short hot core and scattering embers sit in front of the cooling
    // column. Keep water, air and hull impacts distinct from a land burst.
    if(kind==='fire'&&age<.79){
      const flash=Math.exp(-age*9);
      emit(at.x,at.y+scale,at.z,scale*6,scale*5,1.62,flash,0,seed,at.y-.24);
      for(let i=0;i<(light?6:10);i++){
        const angle=seed*3.5+i*2.4;
        const h=age*(7.4+i%5+Math.cos(angle*7)*4-12*age);
        if(h<=0)continue;
        const r=scale*(5.5+i%6)*age;
        const w=scale*(.18+.05*Math.sin(17*angle));
        emit(at.x+r*Math.cos(angle),at.y+scale*h,at.z+r*Math.sin(angle),
          w,w*1.4,1.47-age*.76,1-age/.79,0,angle);
      }
    }
  }
  // Low, interrupted wakes on both track lines. The same time and speed
  // always produce the same rolling dust, including when reversing.
  function treads(at:T.Vector3,yaw:number,pace:number,time:number,seed:number,snow:boolean){
    const speed=Math.min(1,Math.abs(pace));
    if(speed<.025)return;
    const c=Math.cos(yaw),s=Math.sin(yaw),count=light?2:3;
    for(const side of [-1,1])for(let i=0;i<count;i++){
      const t=(time*1.24+i/count+seed*.319+side*.12+1)%1;
      const along=-Math.sign(pace)*(2.83+t*3.9*speed);
      const across=side*(1.34+.44*t)+.15*Math.sin(seed+t*5);
      const w=.9+t*2.95;
      emit(at.x+along*c+across*s,at.y+.24+t*.72,at.z-along*s+across*c,w,w*.72,
        0,.36*speed*Math.sin(t*Math.PI),snow?1:.5,seed+side*.47+i*.32+t*.12,at.y-.18);
    }
  }
  // A pressure front splits at the muzzle, followed by much cooler gases
  // and a low rolling dust cloud on either side of the hull.
  function cannon(at:T.Vector3,axis:T.Vector3,age:number,seed:number,snow:boolean){
    if(age<0||age>1.34)return;
    const out=1-Math.exp(-age*9),fade=1-T.MathUtils.smoothstep(age,.12,1.34);
    for(let i=0;i<7;i++){
      const along=.32+i*.47*out;
      const spread=(i%2?1:-1)*out*(i%3+.2)*.44;
      const x=at.x+axis.x*along-axis.z*spread,z=at.z+axis.z*along+axis.x*spread;
      const r=(1.26+i*.23)*(.52+out);
      emit(x,at.y+age*(i%3+.55)*.52,z,r,r*.87,1.46-age*5.6,.79*fade,0,seed+i*.36+age*.12);
    }
    for(let i=0;i<8;i++){
      const along=-(i%4)*1.37,outside=(i<4?1:-1)*(1.4+out*3.37);
      emit(at.x+axis.x*along-axis.z*outside,at.y-1.94+out*.54,at.z+axis.z*along+axis.x*outside,
        2.2+out*3,1.2+out*1.8,0,.55*out*fade,snow?1:.5,seed+i*.49+age*.085,at.y-2.32);
    }
  }
  // Keep the glow and the base of the smoke on the disabled model, even
  // when the camera moves around it or the hull settles into the waves.
  function wreck(at:T.Vector3,age:number,seed:number,scale:number){
    const heat=1-T.MathUtils.smoothstep(age,1.4,7);
    const count=light?5:9;
    for(let i=count-1;i>=0;i--){
      const t=(age*.29+i/count)%1;
      if(t>age*.29)continue;
      const width=scale*(2.15+5*t);
      emit(at.x+scale*(t*t*4+.53*Math.sin(i*1.86+seed)),at.y+scale*(1.55+8*t),at.z+scale*.69*Math.cos(seed+i),
        width,width*1.27,-.22,.82*(1-t),0,seed+i*.53+t*.51);
    }
    if(heat>0)for(let i=0;i<4;i++){
      const cycle=age*6.6+seed+i*2.47;
      const size=scale*heat*(2+.43*Math.cos(cycle));
      emit(at.x+.81*scale*Math.cos(i*2.4),at.y+scale*1.35+.22*size,at.z+.7*scale*Math.sin(i*2.4),
        size,size*1.75,.58+.22*Math.cos(cycle*1.8),.96*heat,0,seed+i*.33+age*.39);
    }
  }
  function bow(at:T.Vector3,yaw:number,scale:number,pace:number,time:number){
    for(const side of [-1,1])for(let i=0;i<3;i++){
      const t=(time*1.44+i/3+side*.17+1)%1;
      const along=(7.36-2.8*t)*scale,across=side*(.48+1.55*t)*scale;
      const width=scale*(.89+1.6*t);
      emit(at.x+along*Math.cos(yaw)+across*Math.sin(yaw),at.y+scale*(.15+1.62*t*(1-t)),
        at.z-along*Math.sin(yaw)+across*Math.cos(yaw),width,width*.86,0,
        .71*pace*Math.sin(Math.PI*t),1,side*.32+i+t*.37);
    }
  }
  return {mesh,hit,cannon,treads,bow,wreck,begin(){mesh.count=0;},finish(){
    mesh.visible=mesh.count>0;
    if(mesh.visible){
      mesh.instanceMatrix.needsUpdate=true;
      mesh.instanceColor!.needsUpdate=true;
    }
  },dispose(){noise.dispose();}};
}
