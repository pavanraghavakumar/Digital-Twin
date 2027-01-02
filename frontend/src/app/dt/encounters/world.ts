import * as T from 'three';
import { broadleafCrown, broadleafMaterial } from './broadleaf';
import { pineCrown, pineMaterial } from './conifers';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { randomSource, sea, terrain, town, type Battle } from './battles';
import { addInstallations } from './installations';
import { Parts } from './models';
import { Scenery } from './scenery';
import { oceanSurface, rippleField } from './sea-surface';
import { fallbackSurface, prepareTexture } from './surface-textures';
import { riverHalfWidth, settlementLots, streetCentres, streetEnd, streetHalfWidth } from './street-layout';

export function horizon(b:Battle,world:T.Scene,seed:number,redraw:()=>void,light=false) {
  const night=b.light==='Night',dusk=b.light==='Dusk',marine=sea(b);
  const snow=b.id==='snow'||b.id==='glacier', dry=['ridge','mesa','canyon','outpost'].includes(b.id);
  const textures:T.Texture[]=[],loading:Promise<void>[]=[];
  let disposed=false;
  const rng=randomSource(seed);
  const scenery=new Scenery();
  const sky=night?'#101f36':dusk?(snow?'#454f72':dry?'#536da3':'#526586'):dry?'#407bc1':'#416f9c';
  const haze=night?'#46556e':dusk?(snow?'#bbadad':dry?'#f1a46b':'#dbac89'):
    b.id==='fog'?'#c4cdd0':b.id==='storm'?'#7b91a2':marine?'#a6c1d4':dry?'#bddae5':'#a7c0cc';
  world.background=new T.Color(haze);
  world.fog=new T.FogExp2(haze,b.id==='fog'?.014:b.id==='storm'?.009:night?.0064:.0042);
  const sun=new T.DirectionalLight(night?'#b7c9e2':dusk?'#ffcf9e':marine?'#fff6e6':'#ffefd5',
    night?1.44:dusk?2.55:b.id==='fog'||b.id==='storm'?1.89:3.14);
  sun.position.set(-65,dusk?34:75,-54);
  sun.castShadow=true;
  Object.assign(sun.shadow.camera,{left:-84,right:84,bottom:-84,top:84,far:240,near:1});
  sun.shadow.normalBias=.05;sun.shadow.bias=-.00045;sun.shadow.mapSize.set(1024,1024);
  sun.shadow.camera.updateProjectionMatrix();
  // A cool fill separates shaded silhouettes from the terrain when the
  // camera turns into the key light, including on the lightweight renderer.
  const fill=new T.DirectionalLight(night?'#9fbbe1':snow?'#abc3df':'#c3d6e8',night?.42:dusk?.65:light?.67:.36);
  fill.position.set(56,28,64);
  const bounce=night?'#434758':marine?'#506678':snow?'#b1bdcc':dry?'#b19675':'#777653';
  world.add(sun,fill,new T.HemisphereLight(night?'#a0b7de':'#dae9fa',bounce,night?1.13:.92));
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
  orb.position.copy(sun.position).setLength(286);world.add(orb);
  const skyFile=dusk?'industrial_sunset_02_puresky':'kloofendal_48d_partly_cloudy_puresky';
  // The procedural sky and hemisphere lighting are already in the scene.
  // Avoid the expensive environment-map convolution on software WebGL.
  if(!light)loading.push(prepareTexture(()=>new HDRLoader().loadAsync('/battles/'+skyFile+'_1k.hdr'),texture=>{
    textures.push(texture);texture.mapping=T.EquirectangularReflectionMapping;
    world.background=world.environment=texture;
    world.backgroundIntensity=night?.016:dusk?(snow?.36:dry?.62:.49):b.id==='storm'?.25:dry?.52:.46;
    world.environmentIntensity=night?.08:dusk?.35:marine?.36:.28;
    {
      // Blend the lower half of the sky into the horizon. This also keeps
      // the edge of an open valley out of high flight camera shots.
      const veil=new T.ShaderMaterial({
        uniforms:{haze:{value:new T.Color(haze)},lower:{value:marine?-.035:-.13}},
        side:T.BackSide,transparent:true,depthWrite:false,
        vertexShader:`varying float rise;
          void main(){
            rise=normalize(position-cameraPosition).y;
            gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
          }`,
        fragmentShader:`varying float rise; uniform vec3 haze; uniform float lower;
          void main(){
            gl_FragColor=vec4(haze,1.-smoothstep(lower,.125,rise));
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }`,
      });
      const belt=new T.Mesh(dome,veil);belt.renderOrder=-1;world.add(belt);
    }
    skydome.visible=false;orb.visible=night;
    redraw();
  },()=>disposed));
  const lots=settlementLots(b);
  const padLevel=(x:number,z:number)=>town(b)&&Math.abs(z)<42?.25:terrain(b,x,z);
  const pads=lots.map(site=>({...site,y:padLevel(site.x,site.z)}));
  const cells=186;
  const ground=new T.PlaneGeometry(600,600,cells,cells).rotateX(-Math.PI/2);
  const pos=ground.getAttribute('position'),paint:number[]=[];
  const stone=new T.Color(snow?'#e3e6ea':dry?'#bfa78b':'#627756');
  for(let i=0;i<pos.count;i++) {
    const x=pos.getX(i),z=pos.getZ(i),h=terrain(b,x,z);
    // Continue the river beyond the bridge without ridges cutting through
    // the water. This affects scenery only, never the recorded actor poses.
    const channel=b.id==='town'&&Math.abs(x)<riverHalfWidth+3;
    // Grade the ground just under the foundations. Include one terrain
    // cell around the slab so an uphill corner cannot break through it.
    let level=channel?Math.min(.04,h):h;
    if(Math.abs(x)>65||Math.abs(z)>48)for(const pad of pads){
      if(Math.abs(x-pad.x)<6.6&&Math.abs(z-pad.z)<6.6)level=Math.min(level,pad.y+.05);
    }
    pos.setY(i,level);
    const c=stone.clone().lerp(new T.Color(snow?'#a4b0c4':dry?'#958676':'#36503b'),Math.max(0,Math.sin(x*.11+z*.07)*.32+Math.cos(z*.16)*.18))
      .multiplyScalar(.76+.32*rng());
    if(h>35)c.lerp(new T.Color('#e2d7c7'),Math.min(.8,(h-35)/30));
    paint.push(c.r,c.g,c.b);
  }
  ground.setAttribute('color',new T.Float32BufferAttribute(paint,3));ground.computeVertexNormals();
  // Match the two triangles in each rendered cell, including the coarser
  // terrain near the edge of a contact shadow.
  const groundHeight=(x:number,z:number)=>{
    const u=T.MathUtils.clamp((x+300)*cells/600,0,cells),v=T.MathUtils.clamp((z+300)*cells/600,0,cells);
    const i=Math.min(cells-1,Math.floor(u)),j=Math.min(cells-1,Math.floor(v));
    const k=j*(cells+1)+i,a=u-i,c=v-j;
    const east=pos.getY(k+1),south=pos.getY(k+cells+1);
    return a+c<=1?pos.getY(k)*(1-a-c)+east*a+south*c:
      pos.getY(k+cells+2)*(a+c-1)+east*(1-c)+south*(1-a);
  };
  const clock={value:0};
  const ripples=marine?rippleField():null;
  const ocean=ripples?oceanSurface(b,clock,haze,ripples):null;
  if(ripples)textures.push(ripples);
  const stoneMaterial=new T.MeshStandardMaterial({roughness:1,color:marine?'#98a38a':'#c2ac95'});
  const colourRocks=(map:T.Texture)=>{
    textures.push(map);map.wrapS=map.wrapT=T.RepeatWrapping;
    map.colorSpace=T.SRGBColorSpace;map.repeat.set(marine?5:2,marine?3:1);map.anisotropy=4;
    stoneMaterial.map=map;stoneMaterial.color.setScalar(marine?.86:1.13);
    stoneMaterial.needsUpdate=true;
  };
  if(ocean)world.add(new T.Mesh(ground,ocean.surface));
  else {
    const land=new T.Mesh(ground,new T.MeshStandardMaterial({vertexColors:true,roughness:.97}));
    land.receiveShadow=true;world.add(land);
    const surface=dry||snow?'aerial_rocks_02':'aerial_grass_rock';
    for(const type of light?['diff']:['diff','nor_gl']){
      const read=()=>new T.TextureLoader().loadAsync('/battles/'+surface+'_'+type+'_1k.jpg');
      loading.push(prepareTexture(read,texture=>{
        textures.push(texture);texture.wrapS=texture.wrapT=T.RepeatWrapping;
        texture.repeat.setScalar(b.domain==='Air'?10:17);texture.anisotropy=4;
        if(type==='diff'){
          texture.colorSpace=T.SRGBColorSpace;
          // Share the photograph and its recovery path. Only the UV scales differ.
          if(dry)colourRocks(texture.clone());
          land.material.map=texture;
          land.material.color.setScalar(snow?2.25:dry?2.08:3.75);
          land.material.onBeforeCompile=shader=>{
            // A second rotated texture scale breaks up the repeated rows
            // visible from the high camera. Both samples use the offline map.
            const snowTint=snow?[
              // Snow settles on the floor and shelves. Expose cool rock
              // on steep faces rather than washing the ridges out to white.
              'float bank=smoothstep(.46,.98,abs(terrainNormal.y)+.11*(top.r-.34));',
              'float drift=.48+.19*weight+.13*top.g;',
              'vec3 ice=mix(vec3(.38,.50,.70),vec3(.86,.91,.98),drift);',
              'diffuseColor.rgb=mix(diffuseColor.rgb*vec3(.53,.70,.93),ice,.12+.62*bank);',
            ].join('\n'):'';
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
      },()=>disposed,type==='diff'?()=>fallbackSurface(dry||snow):undefined));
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
      const channel=b.id==='harbour'?67:Math.abs(Math.abs(x)-73)<s*1.3+6?64:44;
      const shore=marine?side*Math.max(Math.abs(z),channel+s*.99):b.id==='outpost'?side*(70+(Math.abs(z)-44)*.74+s):z;
      const y=marine?-2:groundHeight(x,shore)-s*.19;
      item.position.set(x,y,shore);item.scale.set(s,s*(marine?.32:.53),s*.53);
      item.rotation.set(0,rng()*(marine?.4:3),rng()*.21);
      item.updateMatrix();rocks.setMatrixAt(i,item.matrix);
      scenery.cluster(x,y,shore,s*1.35,s*(marine?.61:.91),s*(marine?.96:1.35))(rocks,i,item.matrix.clone());
    }
    rocks.castShadow=rocks.receiveShadow=true;world.add(rocks);
    if(marine)loading.push(prepareTexture(
      ()=>new T.TextureLoader().loadAsync('/battles/aerial_rocks_02_diff_1k.jpg'),
      texture=>{colourRocks(texture);redraw();},()=>disposed,()=>fallbackSurface(true)));
  }else stoneMaterial.dispose();
  if(marine){
    for(const side of [-1,1]){
      if(b.id==='harbour')continue;
      // Mark the training water with floating beacons outside the wakes.
      const x=side*73,z=side*58;
      p.tube('#303b40',x,.08,z,2.1,1.3,'y',1.9);
      p.tube('#e9ab42',x,.92,z,1.92,.44,'y',1.85);
      p.tube('#576255',x,2.06,z,1,1.96,'y',.58);
      p.tube('#302f29',x,3.1,z,.8,.22);
      p.tube('#ffe8b1',x,3.51,z,.4,.64);
    }
    if(b.id==='harbour'){
      addInstallations(world,scenery,[
        {x:84,z:59,facing:Math.PI,facility:'tower'},
        {x:-84,z:-59,facing:0,facility:'tower'},
      ],()=>1.25,night);
      for(const side of [-1,1]){
        p.box('#645e51',0,.3,side*59,180,2.2,12);
        for(let i=-19;i<=19;i++)p.box(i%2?'#e6ac47':'#363d3b',i*4.5,1.18,side*53,4.48,.52,.36);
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
      // Instance each species across its seeded locations on the hillside.
      const count=snow?510:light?510:930,tree=new T.Object3D(),colour=new T.Color();
      const surface={roughness:.97,metalness:0,side:T.DoubleSide} as const;
      const trunks=new T.InstancedMesh(new T.CylinderGeometry(.18,.18,1,10),
        new T.MeshStandardMaterial({...surface,color:'#503e30'}),count);
      const crowns=snow?undefined:new T.InstancedMesh(broadleafCrown(light),
        broadleafMaterial(),Math.ceil(count/4));
      const pines=new T.InstancedMesh(pineCrown(light?28:48,snow),pineMaterial(),count);
      if(crowns){
        crowns.count=0;crowns.castShadow=crowns.receiveShadow=true;
        world.add(crowns);
      }
      trunks.count=pines.count=0;
      for(let i=0;i<count;i++){
        const x=(rng()-.5)*290,z=(rng()-.5)*260;
        if(town(b)){
          if((Math.abs(x)<108&&Math.abs(z)<82)||(b.id==='town'&&Math.abs(x)<16))continue;
        }else if((Math.abs(x)<70&&Math.abs(z)<(b.id==='runway'?70:59))||
          (b.id==='runway'&&Math.abs(x)<123&&Math.abs(z)<16)||
          lots.some(site=>Math.abs(site.x-x)<8&&Math.abs(site.z-z)<8))continue;
        const y=groundHeight(x,z),s=snow?3+rng()*7:3+rng()*8.4;
        if(snow&&(y>19||Math.abs(groundHeight(x+1,z)-groundHeight(x-1,z))>1.8||
          Math.abs(groundHeight(x,z+1)-groundHeight(x,z-1))>1.8))continue;
        const cluster=scenery.cluster(x,y+s*.59,z,s*.61,s*.76,s*.61);
        tree.position.set(x,y+s*.23,z);tree.scale.set(1,s*.64,1);tree.rotation.y=0;
        tree.updateMatrix();cluster(trunks,trunks.count,tree.matrix.clone());trunks.setMatrixAt(trunks.count++,tree.matrix);
        if(!crowns||i%4!==0){
          const r=s*(.21+.058*Math.sin(i*43));
          tree.position.set(x,y-.16,z);
          tree.scale.set(r,s,r);tree.rotation.y=i*2.4;tree.updateMatrix();
          cluster(pines,pines.count,tree.matrix.clone());
          pines.setMatrixAt(pines.count,tree.matrix);
          const tint=snow?(i%3===0?'#9dabb6':'#cfdee6'):
            i%3===0?'#576d41':i%3===1?'#355845':'#456240';
          pines.setColorAt(pines.count++,colour.set(tint));
          continue;
        }
        tree.position.set(x,y,z);
        tree.scale.set(s*.39,s,s*.35);tree.rotation.y=i*2.4;
        tree.updateMatrix();cluster(crowns,crowns.count,tree.matrix.clone());crowns.setMatrixAt(crowns.count,tree.matrix);
        crowns.setColorAt(crowns.count++,colour.set(i%3===0?'#7e8947':i%3===1?'#617a39':'#536b39'));
      }
      trunks.castShadow=trunks.receiveShadow=pines.castShadow=pines.receiveShadow=true;
      world.add(trunks,pines);
    }
    if(b.id==='snow'){
      // Reflective snow poles along the training perimeter, clear of the
      // outermost saved activity lane. Site them on the rendered triangles.
      for(const side of [-1,1])for(let x=-54;x<=54;x+=9){
        const z=side*48,y=groundHeight(x,z);
        p.box('#394659',x,y+.74,z,.12,1.68,.12);
        p.box('#fff4dc',x,y+1.33,z,.14,.22,.14);
        p.box('#dc5026',x,y+1.74,z,.16,.6,.16);
      }
    }
    if(b.id==='runway'){
      p.box('#4f4e4b',0,.48,0,235,.12,19);
      for(const side of [-1,1]){
        p.box('#d8d2bf',0,.56,side*8.48,222,.025,.15);
        for(const z of [-7,-5,-3,-1,1,3,5,7])p.box('#e0d8c6',side*108,.56,z,8,.024,1.12);
      }
      for(let i=-20;i<=20;i++){
        p.box('#d4d1c4',i*5,.56,0,3,.05,.34);
        for(const side of [-1,1])p.box('#ffdd94',i*5,.66,side*9,.36,.28,.35);
      }
    }
    if(town(b)) {
      const bridge=b.id==='town';
      const paving=new Parts();
      if(bridge){
        const waves=rippleField();
        waves.repeat.set(1.5,45);
        textures.push(waves);
        const river=new T.Mesh(new T.PlaneGeometry(2*riverHalfWidth,600).rotateX(-Math.PI/2),
          new T.MeshStandardMaterial({color:'#316879',metalness:.22,roughness:.27,
            normalMap:waves,normalScale:new T.Vector2(.28,.28)}));
        river.position.y=.15;
        river.receiveShadow=true;
        world.add(river);
        for(const side of [-1,1]){
          paving.box('#85857c',side*(riverHalfWidth+.3),.12,0,.6,.39,600);
        }
      }else{
        paving.box('#797e77',0,.14,0,streetEnd*2,.35,80);
      }
      for(const side of [-1,1]){
        paving.box('#585c5e',side*(streetEnd-5),.18,0,10,.37,80);
        paving.box('#7b7b73',side*(streetEnd+2),.18,0,4,.37,81);
      }
      for(const z of streetCentres){
        if(bridge)paving.box('#51565a',0,.24,z,streetEnd*2,.32,2*streetHalfWidth);
        else for(const side of [-1,1]){
          paving.box('#51565a',side*(streetEnd+riverHalfWidth)*.5,.24,z,streetEnd-riverHalfWidth,.32,2*streetHalfWidth);
        }
        for(const side of [-1,1]){
          // Low concrete shoulders leave sightlines clear across the apron.
          const length=streetEnd-10-riverHalfWidth;
          for(const bank of [-1,1]){
            const x=bank*(riverHalfWidth+length/2);
            paving.box('#777e77',x,.33,z+side*(streetHalfWidth+1.1),length,.25,2.2);
            paving.box('#adb0a2',x,.41,z+side*(streetHalfWidth+.12),length,.14,.24);
            paving.box('#d6bd72',x,.415,z+side*5.04,length,.018,.14);
          }
          if(bridge){
            paving.box('#707776',0,.24,z+side*(streetHalfWidth+.45),riverHalfWidth*2,.42,.9);
            paving.box('#a1adb0',0,.48,z+side*(streetHalfWidth+.8),riverHalfWidth*2,.18,.2);
          }
        }
        for(let k=-13;k<14;k++)if(bridge||Math.abs(k)>2)paving.box('#d9bf7b',k*5,.415,z,2.75,.02,.13);
        for(const side of [-1,1]){
          paving.box('#d9b46e',side*71.3,.415,z,.23,.018,9.6);
          for(let k=-3;k<=3;k++)paving.box('#cc9d45',side*69.4,.415,z+k*1.23,2.37,.018,.42,0,side*.47);
        }
      }
      if(!bridge){
        // Painted landing circles stay flush with the five training lanes.
        paving.box('#555e5b',0,.31,0,riverHalfWidth*2,.18,80);
        for(const side of [-1,1]){
          paving.put(new T.RingGeometry(6.53,6.92,48),'#e2bb72',0,.43,side*22,-Math.PI/2);
          for(const x of [-1.7,1.7])paving.box('#deded0',x,.42,side*22,.71,.022,6);
          paving.box('#deded0',0,.42,side*22,2.7,.022,.84);
          paving.box('#b8a995',side*9.2,.415,0,.22,.018,80);
          paving.box('#b8a995',0,.415,side*39.8,18.6,.018,.22);
        }
      }
      // Flat, co-planar road markings receive the vehicle shadows without
      // also casting an aliasing pattern across the deck at dusk.
      const roads=paving.mesh();
      roads.castShadow=false;
      world.add(roads);
    }
    addInstallations(world,scenery,lots,padLevel,night,snow);
  }
  if(!p.empty)world.add(p.mesh());
  const canvas=document.createElement('canvas');canvas.width=canvas.height=96;
  const ctx=canvas.getContext('2d')!;
  const gradient=ctx.createRadialGradient(48,48,0,48,48,48);
  gradient.addColorStop(0,'#ffffff');gradient.addColorStop(.4,'#ffffffa0');gradient.addColorStop(1,'#ffffff00');
  ctx.fillStyle=gradient;ctx.fillRect(0,0,96,96);
  const mist=new T.CanvasTexture(canvas);
  const cloud=new T.SpriteMaterial({map:mist,color:night?'#788597':dusk?'#ffe1c0':'#ffffff',opacity:snow?.28:.44,depthWrite:false});
  for(let i=0;i<85;i++){
    const s=new T.Sprite(cloud), a=rng()*Math.PI*2;
    s.position.set(Math.cos(a)*(120+rng()*70),35+rng()*38,Math.sin(a)*(120+rng()*70));
    s.scale.set(44+rng()*52,8+rng()*16,1);world.add(s);
  }
  return {clock,mist,scenery,groundHeight,wake:ocean?.wake,loaded:Promise.all(loading),dispose:()=>{
    ocean?.wake.dispose();
    disposed=true;mist.dispose();textures.forEach(texture=>texture.dispose());
    world.environment=world.background=null;
  }};
}
