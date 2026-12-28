import * as T from 'three';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { randomSource, sea, terrain, town, type Battle } from './battles';
import { Parts } from './models';
import { oceanSurface, rippleField } from './sea-surface';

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
    if(marine){
      // Fade the lower, much darker half of the HDR into the distant water.
      const veil=new T.ShaderMaterial({
        uniforms:{haze:{value:new T.Color(haze)}},side:T.BackSide,transparent:true,depthWrite:false,
        vertexShader:`varying float rise;
          void main(){
            rise=normalize(position-cameraPosition).y;
            gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
          }`,
        fragmentShader:`varying float rise; uniform vec3 haze;
          void main(){
            gl_FragColor=vec4(haze,1.-smoothstep(-.035,.125,rise));
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }`,
      });
      const belt=new T.Mesh(dome,veil);belt.renderOrder=-1;world.add(belt);
    }
    skydome.visible=false;orb.visible=night;
    redraw();
  }).catch(()=>{}));
  const ground=new T.PlaneGeometry(600,600,186,186).rotateX(-Math.PI/2);
  const pos=ground.getAttribute('position'),paint:number[]=[];
  const stone=new T.Color(snow?'#efefed':dry?'#bfa78b':'#66775e');
  for(let i=0;i<pos.count;i++) {
    const x=pos.getX(i),z=pos.getZ(i),h=terrain(b,x,z);
    pos.setY(i,h);
    const c=stone.clone().lerp(new T.Color(snow?'#a4b0c4':dry?'#958676':'#36503b'),Math.max(0,Math.sin(x*.11+z*.07)*.32+Math.cos(z*.16)*.18))
      .multiplyScalar(.76+.32*rng());
    if(h>35)c.lerp(new T.Color('#e2d7c7'),Math.min(.8,(h-35)/30));
    paint.push(c.r,c.g,c.b);
  }
  ground.setAttribute('color',new T.Float32BufferAttribute(paint,3));ground.computeVertexNormals();
  const clock={value:0};
  const ripples=marine?rippleField():null;
  const ocean=ripples?oceanSurface(b,clock,haze,ripples):null;
  if(ripples)textures.push(ripples);
  const stoneMaterial=new T.MeshStandardMaterial({roughness:1,color:marine?'#98a38a':'#c2ac95'});
  if(ocean)world.add(new T.Mesh(ground,ocean.surface));
  else {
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
          land.material.color.setScalar(snow?2.25:dry?2.08:3.75);
          land.material.onBeforeCompile=shader=>{
            // A second rotated texture scale breaks up the repeated rows
            // visible from the high camera. Both samples use the offline map.
            const snowTint=snow?'diffuseColor.rgb=mix(diffuseColor.rgb,vec3(0.74,0.81,0.92),0.68);':'';
            const vary='varying vec3 terrainVertex; varying vec3 terrainNormal;\n';
            shader.vertexShader=vary+shader.vertexShader.replace('#include <begin_vertex>',
              '#include <begin_vertex>\nterrainVertex=position;terrainNormal=normal;');
            shader.fragmentShader=vary+shader.fragmentShader.replace('#include <map_fragment>',[
              'vec2 offsetUV=mat2(.57,-.32,.32,.57)*vMapUv;',
              'float weight=.36+.21*sin(vMapUv.x*2.1+sin(vMapUv.y*3.3))+.13*cos(vMapUv.y*4.5);',
              'vec4 top=mix(texture2D(map,vMapUv),texture2D(map,offsetUV),weight);',
              // Fine wind-blown sediment softens the valley floor. Preserve
              // the sharp local stone detail on slopes and outcrops.
              dry?'top.rgb=mix(top.rgb,vec3(.28,.235,.18),.36*smoothstep(.82,.99,abs(terrainNormal.y)));':'',
              // Project steep faces vertically so cliff details retain their scale.
              'float cliff=1.-smoothstep(.38,.80,abs(terrainNormal.y));',
              'vec2 wall=vec2(terrainVertex.x+.23*terrainVertex.z,terrainVertex.y)/31.;',
              'diffuseColor*=mix(top,texture2D(map,wall),cliff*.83);',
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
    if(!dry){
      // Reuse the same two geometries across the forest. Keep the seeded
      // placement, crown colours and silhouette identical for each replay.
      const count=320,tree=new T.Object3D(),colour=new T.Color();
      const surface={roughness:.64,metalness:.23,side:T.DoubleSide} as const;
      const trunks=new T.InstancedMesh(new T.CylinderGeometry(.18,.18,1,10),
        new T.MeshStandardMaterial({...surface,color:'#503e30'}),count);
      const crowns=new T.InstancedMesh(new T.IcosahedronGeometry(1,1),
        new T.MeshStandardMaterial(surface),count*4);
      trunks.count=crowns.count=0;
      for(let i=0;i<count;i++){
        const x=(rng()-.5)*290,z=(rng()-.5)*260;
        if(Math.abs(x)<70&&Math.abs(z)<37)continue;
        const y=terrain(b,x,z),s=1.8+rng()*6;
        tree.position.set(x,y+s*.25,z);tree.scale.set(1,s*.55,1);tree.rotation.y=0;
        tree.updateMatrix();trunks.setMatrixAt(trunks.count++,tree.matrix);
        for(let j=0;j<4;j++) {
          tree.position.set(x+Math.sin(i+j*3.9)*s*.197,y+s*(.58+j*.133),z+Math.cos(i+j)*s*.145);
          tree.scale.set(s*(.34-j*.034),s*.258,s*(.3-j*.037));tree.rotation.y=j*2;
          tree.updateMatrix();crowns.setMatrixAt(crowns.count,tree.matrix);
          crowns.setColorAt(crowns.count++,colour.set(snow&&j>1?'#d7e3e6':j%2?'#3f5131':'#34452d'));
        }
      }
      trunks.castShadow=trunks.receiveShadow=crowns.castShadow=crowns.receiveShadow=true;
      world.add(trunks,crowns);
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
  return {clock,mist,wake:ocean?.wake,loaded:Promise.all(loading),dispose:()=>{
    ocean?.wake.dispose();
    disposed=true;mist.dispose();textures.forEach(texture=>texture.dispose());
    world.environment=world.background=null;
  }};
}
