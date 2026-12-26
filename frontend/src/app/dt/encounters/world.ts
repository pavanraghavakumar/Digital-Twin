import * as T from 'three';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { randomSource, sea, terrain, town, type Battle } from './battles';
import { Parts } from './models';

export function horizon(b:Battle,world:T.Scene,seed:number,redraw:()=>void,light=false) {
  const night=b.light==='Night',dusk=b.light==='Dusk',marine=sea(b);
  const snow=b.id==='snow'||b.id==='glacier', dry=['ridge','mesa','canyon','outpost'].includes(b.id);
  const textures:T.Texture[]=[],loading:Promise<void>[]=[];
  let disposed=false;
  const rng=randomSource(seed);
  const sky=night?'#0c203b':dusk?'#536da3':'#407bc1';
  const haze=night?'#56637c':dusk?'#f1a46b':'#bddae5';
  world.background=new T.Color(haze);
  world.fog=new T.FogExp2(haze,b.id==='fog'?.014:b.id==='storm'?.009:night?.0064:.0042);
  const sun=new T.DirectionalLight(night?'#aecaff':dusk?'#ffbe7c':'#ffe8c6',night?1.6:dusk?2.6:3.26);
  sun.position.set(-65,dusk?34:75,-54);
  sun.castShadow=true;
  Object.assign(sun.shadow.camera,{left:-84,right:84,bottom:-84,top:84,far:240,near:1});
  sun.shadow.normalBias=.05;sun.shadow.bias=-.00045;sun.shadow.mapSize.set(1024,1024);
  sun.shadow.camera.updateProjectionMatrix();
  world.add(sun,new T.HemisphereLight(night?'#a0b7de':'#e2efff',night?'#3c4762':'#998773',night?.95:.9));
  const dome=new T.SphereGeometry(430,48,32);
  const colours:number[]=[],verts=dome.getAttribute('position');
  for(let i=0;i<verts.count;i++){
    const y=Math.max(0,verts.getY(i)/430);
    const c=new T.Color(haze).lerp(new T.Color(sky),Math.min(1,Math.sqrt(y)*1.62));
    colours.push(c.r,c.g,c.b);
  }
  dome.setAttribute('color',new T.Float32BufferAttribute(colours,3));
  const skydome=new T.Mesh(dome,new T.MeshBasicMaterial({vertexColors:true,side:T.BackSide,fog:false}));
  world.add(skydome);
  const orb=new T.Mesh(new T.SphereGeometry(night?7:11,20,12),
    new T.MeshBasicMaterial({color:night?'#d0e7ff':'#fff5c7',fog:false}));
  orb.position.set(-104,dusk?32:95,-262);world.add(orb);
  const skyFile=dusk?'industrial_sunset_02_puresky':'kloofendal_48d_partly_cloudy_puresky';
  // The procedural sky and hemisphere lighting are already in the scene.
  // Avoid the expensive environment-map convolution on software WebGL.
  if(!light)loading.push(new HDRLoader().loadAsync('/battles/'+skyFile+'_1k.hdr').then(texture=>{
    if(disposed){texture.dispose();return;}
    textures.push(texture);texture.mapping=T.EquirectangularReflectionMapping;
    world.background=world.environment=texture;
    world.backgroundIntensity=night?.018:dusk?.62:.52;
    world.environmentIntensity=night?.08:dusk?.42:.31;
    skydome.visible=false;orb.visible=night;
    redraw();
  }).catch(()=>{}));
  const ground=new T.PlaneGeometry(600,600,186,186).rotateX(-Math.PI/2);
  const pos=ground.getAttribute('position'),paint:number[]=[];
  const stone=new T.Color(snow?'#efefed':dry?'#bd8a60':'#66775e');
  for(let i=0;i<pos.count;i++) {
    const x=pos.getX(i),z=pos.getZ(i),h=terrain(b,x,z);
    pos.setY(i,h);
    const c=stone.clone().lerp(new T.Color(snow?'#a4b0c4':dry?'#a47759':'#36503b'),Math.max(0,Math.sin(x*.11+z*.07)*.32+Math.cos(z*.16)*.18))
      .multiplyScalar(.76+.32*rng());
    if(h>35)c.lerp(new T.Color('#e2d7c7'),Math.min(.8,(h-35)/30));
    paint.push(c.r,c.g,c.b);
  }
  ground.setAttribute('color',new T.Float32BufferAttribute(paint,3));ground.computeVertexNormals();
  const clock={value:0};
  const ocean=new T.ShaderMaterial({
    uniforms:{clock,storm:{value:b.id==='storm'?2.8:1},deep:{value:new T.Color(night?'#07172a':dusk?'#124456':'#06435c')},
      sky:{value:new T.Color(haze)},light:{value:new T.Color(night?'#c0dcff':dusk?'#ffac63':'#ffedd1')}},
    vertexShader:`
      uniform float clock,storm;
      varying vec3 wp;
      void main(){
        vec3 p=position; float x=p.x,z=p.z;
        p.y=storm*(sin(x*.24+clock*1.3+z*.1)*.17+sin(z*.43-clock*.83+x*.05)*.11+sin(x*.9+z*.38+clock*2.)*.055);
        wp=p; gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
      }`,
    fragmentShader:`
      varying vec3 wp; uniform vec3 deep,sky,light; uniform float clock,storm;
      void main(){
        vec2 p=wp.xz;
        p+=vec2(sin(p.y*.17+clock*.2)+cos(p.x*.26),cos(p.x*.12+clock*.29)+sin(p.y*.24))*.44;
        float t=clock;
        float a=sin(dot(p,vec2(.24,.1))+t*1.3)+.52*sin(p.y*.57+p.x*.3-t);
        float b=sin(p.y*.48-p.x*.21-t*.86)+.36*sin(p.x*1.7+p.y*1.3+t*2.);
        vec3 n=normalize(vec3((a+.26*cos(p.x*3.2+p.y*3.7+t))*.09*storm,1.,b*.1*storm));
        vec3 v=normalize(cameraPosition-wp);
        float rim=pow(1.-max(0.,dot(v,n)),3.);
        float spec=pow(max(0.,dot(reflect(-v,n),normalize(vec3(-.38,.43,-1.)))),64.);
        float streak=pow(max(0.,sin(p.y*2.7+sin(p.x*1.2+5.*a)+t*.91)),9.);
        float chop=sin(4.3*p.x+3.6*p.y+a*3.+t)*cos(6.7*p.y-1.3*p.x+b*2.-t);
        float shimmer=pow(max(0.,chop),5.)*.29;
        vec3 rgb=mix(deep,sky,clamp(.035+rim*.65+.033*a+.024*streak+chop*.027,.0,.92))+light*spec*(.91+shimmer*7.);
        float glint=pow(max(0.,.5+.5*sin(p.x*4.4+2.1*a+cos(p.y*10.3+b)+t)),10.);
        rgb+=glint*vec3(.021,.042,.047)*(.3+abs(b));
        rgb=mix(rgb,sky,smoothstep(95.,355.,distance(cameraPosition,wp)));
        gl_FragColor=vec4(rgb,1.);
        #include <colorspace_fragment>
      }`,
  });
  const stoneMaterial=new T.MeshStandardMaterial({roughness:1,color:marine?'#98a38a':'#c2ac95'});
  if(marine)world.add(new T.Mesh(ground,ocean));
  else {
    ocean.dispose();
    const land=new T.Mesh(ground,new T.MeshStandardMaterial({vertexColors:true,roughness:.97}));
    land.receiveShadow=true;world.add(land);
    const surface=dry||snow?'aerial_rocks_02':'aerial_grass_rock';
    for(const type of light?['diff']:['diff','nor_gl']){
      loading.push(new T.TextureLoader().loadAsync('/battles/'+surface+'_'+type+'_1k.jpg').then(texture=>{
        if(disposed){texture.dispose();return;}
        textures.push(texture);texture.wrapS=texture.wrapT=T.RepeatWrapping;
        texture.repeat.setScalar(b.domain==='Air'?10:17);texture.anisotropy=4;
        if(type==='diff'){
          texture.colorSpace=T.SRGBColorSpace;
          land.material.map=texture;
          land.material.color.setScalar(snow?2.25:dry?2.6:3.75);
          land.material.onBeforeCompile=shader=>{
            // A second rotated texture scale breaks up the repeated rows
            // visible from the high camera. Both samples use the offline map.
            const snowTint=snow?'diffuseColor.rgb=mix(diffuseColor.rgb,vec3(0.74,0.81,0.92),0.68);':'';
            shader.fragmentShader=shader.fragmentShader.replace('#include <map_fragment>',[
              'vec2 offsetUV=mat2(.57,-.32,.32,.57)*vMapUv;',
              'float weight=.36+.21*sin(vMapUv.x*2.1+sin(vMapUv.y*3.3))+.13*cos(vMapUv.y*4.5);',
              'diffuseColor*=mix(texture2D(map,vMapUv),texture2D(map,offsetUV),weight);',
              snowTint,
            ].join('\n'));
          };
        }else{land.material.normalMap=texture;land.material.normalScale.setScalar(snow?.33:.89);}
        land.material.needsUpdate=true;redraw();
      }).catch(()=>{}));
    }
  }
  const p=new Parts();
  // A continuous, craggy shoreline with the same photographic rock surface as the valley.
  if(marine||dry){
    const rock=new T.SphereGeometry(1,18,12);
    const vertices=rock.getAttribute('position');
    for(let i=0;i<vertices.count;i++){
      const x=vertices.getX(i),y=vertices.getY(i),z=vertices.getZ(i);
      const j=1+.135*Math.cos(x*7+z*4)+.091*Math.sin(14*z+y*5)+.076*Math.cos(18*x-7*y);
      vertices.setXYZ(i,x*j,y*j*(1+.223*Math.cos(z*4)),z*j);
    }
    rock.computeVertexNormals();
    const count=marine?28:180,rocks=new T.InstancedMesh(rock,stoneMaterial,count);
    const item=new T.Object3D();
    for(let i=0;i<count;i++){
      const side=i%2?1:-1;
      const x=(rng()-.5)*325;
      const z=side*(marine?(['isles','narrows','coast','reef'].includes(b.id)?80:104)+rng()*65:44+rng()*95);
      const s=marine?17+rng()*40:.42+Math.pow(rng(),2)*6;
      // Keep the nearest silhouette beyond the last navigation lane,
      // including large rotated outcrops in the narrow channels.
      const shore=marine?side*Math.max(Math.abs(z),44+s*.99):z;
      const y=marine?-2:terrain(b,x,z)-s*.19;
      item.position.set(x,y,shore);item.scale.set(s,s*(marine?.32:.53),s*.53);
      item.rotation.set(0,rng()*(marine?.4:3),rng()*.21);
      item.updateMatrix();rocks.setMatrixAt(i,item.matrix);
    }
    rocks.castShadow=rocks.receiveShadow=true;world.add(rocks);
    loading.push(new T.TextureLoader().loadAsync('/battles/aerial_rocks_02_diff_1k.jpg').then(texture=>{
      if(disposed){texture.dispose();return;}
      textures.push(texture);texture.wrapS=texture.wrapT=T.RepeatWrapping;
      texture.colorSpace=T.SRGBColorSpace;texture.repeat.set(marine?5:2,marine?3:1);texture.anisotropy=4;
      stoneMaterial.map=texture;stoneMaterial.color.setScalar(marine?.86:1.13);
      stoneMaterial.needsUpdate=true;redraw();
    }).catch(()=>{}));
  }else stoneMaterial.dispose();
  if(marine){
    for(const side of [-1,1]){
      const x=side*73,z=side*58;
      p.tube('#6d6d67',x,-.22,z,3.6,2.15,'y',2.55);
      p.tube('#eee8d8',x,4.05,z,1.45,7,'y',.85);
      p.tube('#a4473c',x,7.55,z,1.12,1.7);
      p.tube('#ffe6a5',x,8.85,z,.78,1);
      p.tube('#54423b',x,9.59,z,1.03,.65,'y',.13);
    }
    if(b.id==='harbour'){
      for(const side of [-1,1]){
        p.box('#645e51',0,.3,side*59,180,2.2,12);
        for(let i=-3;i<=3;i++){
          const x=i*22,z=side*57;
          for(const d of [-2,2])p.box('#bd7838',x+d,8,z,.68,14,.75);
          p.box('#d69643',x,15,z-3*side,1.65,.9,18);
          p.box('#fdf1b6',x,14,z-7*side,1.86,.96,1.25);
          p.box(i%2?'#6c4841':'#37535a',x+6,3,z,6,3.5,3.4);
        }
      }
    }
  }else{
    for(let i=0;i<(dry?0:320);i++){
      const x=(rng()-.5)*290,z=(rng()-.5)*260;
      if(Math.abs(x)<70&&Math.abs(z)<37)continue;
      const y=terrain(b,x,z),s=1.8+rng()*6;
      {
        p.tube('#503e30',x,y+s*.25,z,.18,s*.55);
        for(let j=0;j<4;j++) {
          const crown=new T.IcosahedronGeometry(1,1).scale(s*(.34-j*.034),s*.258,s*(.3-j*.037));
          p.put(crown,snow&&j>1?'#d7e3e6':j%2?'#3f5131':'#34452d',x+Math.sin(i+j*3.9)*s*.197,y+s*(.58+j*.133),z+Math.cos(i+j)*s*.145,0,j*2);
        }
      }
    }
    if(b.id==='runway'){
      p.box('#4f4e4b',0,.48,0,235,.12,19);
      for(let i=-20;i<=20;i++){
        p.box('#d4d1c4',i*5,.56,0,3,.05,.34);
        for(const side of [-1,1])p.box('#ffdd94',i*5,.66,side*9,.36,.28,.35);
      }
    }
    if(town(b)) {
      p.box('#286880',0,.17,0,10,.17,97);
      for(let j=-2;j<=2;j++){
        const z=j*16;
        p.box('#55595a',0,.23,z,157,.3,10.7);
        for(const side of [-1,1]){
          p.box('#acada6',0,.245,z+side*5.58,156,.38,.48);
          p.box('#e1dcba',0,.395,z+side*4.98,156,.018,.075);
        }
        for(let k=-13;k<14;k++)p.box('#cfbc91',k*5,.39,z,2.75,.02,.12);
        for(const side of [-1,1])p.box('#848581',0,.79,z+side*5.56,13,.96,.34);
      }
    }
    for(let i=0;i<(town(b)?64:b.id==='outpost'||b.id==='runway'?10:0);i++){
      const x=(i%2?1:-1)*(10+Math.floor(i/2)%8*8.6),z=town(b)?-24+Math.floor(i/16)*16:(i%2?1:-1)*(38+rng()*12);
      const h=town(b)?4+rng()*9:3+rng()*4;
      const y=terrain(b,x,z),depth=town(b)?1.98:3.3;
      p.box(i%3===0?'#ac9076':'#b6ac91',x,y+h*.5,z,6.4,h,2*depth);
      p.box('#604f47',x,y+h,z,6.76,.57,2*depth+.24);
      p.box('#776d61',x+1.4,y+h+.63,z-1,.88,.82,1.4);
      for(let level=2;level<h;level+=3)for(const side of [-1,1]){
        for(const dx of [-2,0,2]){
          p.box(night&&i%3===0?'#ffdca0':'#354454',x+dx,y+level,z+side*(depth+.03),1.14,1.32,.06);
          p.box('#796f60',x+dx,y+level-.69,z+side*(depth+.1),1.32,.1,.28);
          p.box('#988c7f',x+dx,y+level,z+side*(depth+.08),.049,1.35,.036);
        }
      }
    }
  }
  if(!p.empty)world.add(p.mesh());
  const canvas=document.createElement('canvas');canvas.width=canvas.height=96;
  const ctx=canvas.getContext('2d')!;
  const gradient=ctx.createRadialGradient(48,48,0,48,48,48);
  gradient.addColorStop(0,'#ffffff');gradient.addColorStop(.4,'#ffffffa0');gradient.addColorStop(1,'#ffffff00');
  ctx.fillStyle=gradient;ctx.fillRect(0,0,96,96);
  const mist=new T.CanvasTexture(canvas);
  const cloud=new T.SpriteMaterial({map:mist,color:night?'#788597':dusk?'#ffe1c0':'#ffffff',opacity:.44,depthWrite:false});
  for(let i=0;i<85;i++){
    const s=new T.Sprite(cloud), a=rng()*Math.PI*2;
    s.position.set(Math.cos(a)*(120+rng()*70),35+rng()*38,Math.sin(a)*(120+rng()*70));
    s.scale.set(44+rng()*52,8+rng()*16,1);world.add(s);
  }
  return {clock,mist,loaded:Promise.all(loading),dispose:()=>{
    disposed=true;mist.dispose();textures.forEach(texture=>texture.dispose());
    world.environment=world.background=null;
  }};
}
