import * as T from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { airborne, naval, type Unit } from './battles';

// All models use a local +X nose and +Y vertical. Bake static details into one
// vertex-coloured mesh per vehicle so formations share a small draw budget.
export class Parts {
  private readonly pieces:T.BufferGeometry[]=[];
  get empty(){return this.pieces.length===0;}
  put(source:T.BufferGeometry,colour:string,x:number,y:number,z:number,rx=0,ry=0,rz=0) {
    const geo=source.index?source.toNonIndexed():source;
    if(geo!==source)source.dispose();
    geo.deleteAttribute('uv');
    geo.rotateX(rx).rotateZ(rz).rotateY(ry).translate(x,y,z);
    const paint=new T.Color(colour), colours=new Float32Array(geo.getAttribute('position').count*3);
    for(let i=0;i<colours.length;i+=3)paint.toArray(colours,i);
    geo.setAttribute('color',new T.BufferAttribute(colours,3));
    this.pieces.push(geo);
  }
  box(c:string,x:number,y:number,z:number,w:number,h:number,d:number,rx=0,ry=0,rz=0){
    this.put(new T.BoxGeometry(w,h,d),c,x,y,z,rx,ry,rz);
  }
  soft(c:string,x:number,y:number,z:number,w:number,h:number,d:number,r:number){
    this.put(new RoundedBoxGeometry(w,h,d,2,r),c,x,y,z);
  }
  tube(c:string,x:number,y:number,z:number,r:number,h:number,axis:'x'|'y'|'z'='y',r2=r){
    this.put(new T.CylinderGeometry(r2,r,h,10),c,x,y,z,axis==='z'?Math.PI/2:0,0,axis==='x'?-Math.PI/2:0);
  }
  // Bevelled hull cross sections [longitudinal station, half beam, keel, roof].
  hull(c:string,sections:number[][]) {
    const points:number[]=[];
    const rings=sections.map(([x=0,w=0,b=0,t=0])=>[
      [x,b,-w*.64],[x,b,w*.64],[x,b+(t-b)*.58,w],[x,t,w*.73],[x,t,-w*.73],[x,b+(t-b)*.58,-w]
    ]);
    for(let i=1;i<rings.length;i++) for(let j=0;j<6;j++){
      const a=rings[i-1]!,b=rings[i]!,k=(j+1)%6;
      points.push(...a[j]!,...b[j]!,...b[k]!,...a[j]!,...b[k]!,...a[k]!);
    }
    for(const ring of [rings[0]!,rings[rings.length-1]!])for(let j=1;j<5;j++)points.push(...ring[0]!,...ring[j]!,...ring[j+1]!);
    const geometry=new T.BufferGeometry();
    geometry.setAttribute('position',new T.Float32BufferAttribute(points,3));
    geometry.computeVertexNormals();
    this.put(geometry,c,0,0,0);
  }
  mesh(finish:'fabric'|'armour'|'metal'|'plain'='plain') {
    const merged=mergeGeometries(this.pieces)!;
    this.pieces.forEach(piece=>piece.dispose());
    const mesh=new T.Mesh(merged,new T.MeshStandardMaterial({vertexColors:true,roughness:.64,metalness:.23,side:T.DoubleSide}));
    if(finish!=='plain'){
      const material=mesh.material;
      const cloth=finish==='fabric',camouflage=finish!=='metal';
      material.metalness=cloth?.03:.28;material.roughness=cloth?.93:.68;
      material.customProgramCacheKey=()=>finish;
      material.onBeforeCompile=shader=>{
        shader.vertexShader='varying vec3 modelPoint;\n'+shader.vertexShader.replace('#include <begin_vertex>',
          '#include <begin_vertex>\n modelPoint=position;');
        shader.fragmentShader=`
          varying vec3 modelPoint;
          float fleck(vec3 p){
            p=fract(p*.1031);p+=dot(p,p.zyx+31.32);return fract((p.x+p.y)*p.z);
          }
          float field(vec3 p){
            vec3 cell=floor(p),u=fract(p);u=u*u*(3.-2.*u);
            return mix(mix(mix(fleck(cell),fleck(cell+vec3(1,0,0)),u.x),
              mix(fleck(cell+vec3(0,1,0)),fleck(cell+vec3(1,1,0)),u.x),u.y),
              mix(mix(fleck(cell+vec3(0,0,1)),fleck(cell+vec3(1,0,1)),u.x),
              mix(fleck(cell+vec3(0,1,1)),fleck(cell+vec3(1,1,1)),u.x),u.y),u.z);
          }
        `+shader.fragmentShader.replace('#include <color_fragment>',`
          #include <color_fragment>
          vec3 q=modelPoint*${cloth?'9.0':'1.45'};
          float chip=field(q)*.58+field(q*2.7)*.29+field(q*7.)*.13;
          float grain=fleck(floor(modelPoint*92.));
          diffuseColor.rgb*=.83+.29*grain;
          ${camouflage?`
            float paint=smoothstep(.105,.14,diffuseColor.r+diffuseColor.g+diffuseColor.b);
            vec3 pattern=mix(vec3(.42,.45,.38),vec3(.95),smoothstep(.408,.424,chip));
            pattern=mix(pattern,vec3(1.4,1.32,1.08),smoothstep(.579,.60,chip));
            diffuseColor.rgb*=mix(vec3(1.),pattern,paint);
          `:`diffuseColor.rgb*=.74+chip*.51;`}
        `);
      };
    }
    mesh.castShadow=mesh.receiveShadow=true;
    return mesh;
  }
}

export function craft(unit:Unit) {
  const p=new Parts(), blue=unit.side==='Blue',kind=unit.kind;
  const trim=blue?'#487fa2':'#a64a3b', dark='#242a2a',glass='#253a40',pale='#dbe2dc';
  const body=blue?'#6b7c87':'#968476',deck=blue?'#455968':'#635c56';
  const group=new T.Group();
  let rotor:T.Group|undefined;
  const walkers:{root:T.Group;legs:T.Group[];arms:T.Group[]}[]=[];
  if(kind==='patrol'){
    const cloth=blue?'#586244':'#837357',gear=blue?'#353e30':'#544a3c';
    for(let index=0;index<3;index++) {
      const root=new T.Group(),suit=new Parts(),legs:T.Group[]=[],arms:T.Group[]=[];
      root.position.set(index===0?0:-1.68,0,index===0?0:index===1?-1.57:1.57);
      suit.put(new T.CapsuleGeometry(.225,.31,6,10).scale(.8,1,1.1),cloth,0,1.16,0);
      suit.soft(gear,.018,1.19,0,.365,.49,.462,.076);
      suit.soft('#424634',-.216,1.219,0,.21,.436,.386,.074);
      suit.soft(cloth,-.278,1.226,0,.156,.272,.303,.036);
      suit.soft(gear,-.233,1.411,0,.226,.123,.386,.044);
      suit.soft(gear,-.175,1.007,0,.273,.118,.424,.047);
      for(const sign of [-1,1]){
        suit.box(gear,-.349,1.238,sign*.086,.019,.305,.027);
        suit.box('#24261f',-.362,1.176,sign*.086,.019,.044,.041);
        suit.box(cloth,-.169,1.244,sign*.192,.139,.245,.068);
        suit.box(gear,-.031,1.409,sign*.16,.265,.078,.058);
        suit.tube('#33352a',.019,1.645,sign*.134,.057,.054,'z');
      }
      suit.tube('#393f2e',-.227,1.577,.145,.008,.294);
      suit.tube('#c19876',.028,1.51,0,.092,.18);
      suit.put(new T.SphereGeometry(.149,13,10).scale(.94,1.12,.88),'#9b7659',.057,1.66,0);
      suit.put(new T.SphereGeometry(.182,14,9,0,Math.PI*2,0,1.71).scale(1,.82,.96),gear,.036,1.69,0);
      suit.box('#293237',.18,1.674,0,.058,.068,.235);
      suit.soft(cloth,.1,1.54,0,.19,.118,.25,.04);
      suit.box('#554c35',.149,1.702,0,.15,.026,.282);
      for(let i=0;i<4;i++)suit.box(cloth,.246,1.15,-.177+i*.117,.076,.19,.098);
      for(const sign of [-1,1]){
        const arm=new T.Group(),leg=new T.Group(),a=new Parts(),l=new Parts();
        arm.position.set(0,1.399,.267*sign);
        a.put(new T.CapsuleGeometry(.081,.182,4,8),cloth,.044,-.156,0,0,0,.25);
        a.put(new T.CapsuleGeometry(.063,.209,4,8),cloth,.209,-.264,-sign*.069,sign*.5,0,1.38);
        a.box(gear,.36,-.22,-sign*.134,.115,.103,.118);
        a.box(trim,.043,-.087,sign*.078,.115,.054,.015);
        arm.add(a.mesh('fabric'));root.add(arm);arms.push(arm);
        leg.position.set(0,.91,sign*.117);
        l.put(new T.CapsuleGeometry(.099,.269,4,8),cloth,.029,-.213,0,0,0,.13);
        l.put(new T.CapsuleGeometry(.079,.265,4,8),gear,.015,-.633,0,0,0,-.18);
        l.soft('#302c26',.057,-.84,0,.28,.136,.165,.035);
        l.box('#1d1b17',.052,-.901,0,.279,.034,.169);
        l.soft(cloth,-.026,-.207,.068*sign,.156,.17,.086,.022);
        l.box(gear,.118,-.42,0,.093,.142,.16);
        leg.add(l.mesh('fabric'));root.add(leg);legs.push(leg);
      }
      root.add(suit.mesh('fabric'));group.add(root);walkers.push({root,legs,arms});
    }
    p.box(gear,-.04,1.12,0,.13,.13,.13);
  }else if(naval(kind)){
    const carrier=kind==='carrier', boat=kind==='cutter';
    p.hull(deck,[[-8,1.12,-.86,.98],[-5,1.56,-1,1],[3,1.57,-1,1.02],[6.2,1.26,-.68,1.24],[8,.05,.16,1.5]]);
    p.box(body,-.6,1,0,13.8,.19,2.63);
    if(carrier) {
      p.box('#455465',-.5,1.27,0,16.9,.34,4.68);
      p.box(pale,-.4,1.46,.94,15.6,.035,.06);
      p.box('#e7c378',-.4,1.46,-.66,15.6,.035,.06);
      for(let i=0;i<10;i++)p.box(pale,i*1.47-6.9,1.46,.15,.76,.04,.08);
      for(let i=0;i<4;i++){
        p.box(pale,-7+i*1.8,1.58,-1.56,1.22,.1,.22);
        p.box(pale,-7.12+i*1.8,1.58,-1.56,.32,.09,1.02);
      }
    }
    const sx=carrier?-2:.2,sz=carrier?-1.55:0;
    for(const side of [-1,1]){
      const z=side*(carrier?2.3:1.25),y=carrier?1.46:1.12;
      for(let i=0;i<=26;i++)p.box(deck,-7.3+i*.48,y+.14,z,.028,.29,.028);
      for(const level of [.15,.29])p.box(body,-1.06,y+level,z,12.52,.025,.025);
      for(let i=0;i<9;i++)p.box(dark,-5.9+i*1.1,.85,side*1.44,.22,.125,.053);
      p.tube(body,sx-.76,3.37,sz+side*.29,.025,2.3);
      p.tube(deck,sx+.62,3.14,sz+side*.38,.035,1.34);
      p.put(new T.SphereGeometry(.167,10,8),pale,sx+.62,3.82,sz+side*.38);
      for(let i=-2;i<=2;i++)p.box(body,sx+.34+i*.4,2.51,sz+side*(carrier?.59:1.058),.048,.41,.064);
    }
    p.box(body,sx,1.76,sz,carrier?3:4,1.42,carrier?1:1.94);
    p.box(dark,sx+.34,2.51,sz,2.17,.36,carrier?1.17:2.1);
    p.box(pale,sx+.34,2.76,sz,2.26,.15,carrier?1.27:2.2);
    p.tube(body,sx-.4,3.55,sz,.22,2.4,'y',.08);
    p.box(deck,sx-.4,4.22,sz,.22,.15,1.37);
    p.tube(pale,sx-.4,4.85,sz,.29,.32);
    p.box(trim,sx+.32,2.18,sz,2.33,.19,carrier?1.05:2.02);
    if(!carrier) {
      p.tube(deck,4.5,1.4,0,.67,.6,'y',.44);p.tube(dark,5.34,1.73,0,.09,1.97,'x');
      p.box(deck,-2.7,1.86,0,1.3,1.7,1.38);p.box(dark,-2.7,2.79,0,1.37,.23,1.46);
      for(const z of [-.95,.95])p.box(trim,-5.5,1.17,z,2.5,.1,.13);
    }
    group.scale.setScalar(carrier?1.67:boat?.55:.96);
  } else if(kind==='helicopter'){
    p.hull(body,[[-5,.15,.42,.78],[-1.65,.46,-.52,.84],[-1,.89,-.8,.99],[1.25,.95,-.73,.88],[2.3,.58,-.45,.52],[2.64,.1,-.23,.16]]);
    p.box(glass,1.53,.36,0,1.22,.8,1.65,0,0,-.32);
    p.box(trim,-3.8,.56,0,.32,.5,.56);p.box(deck,-4.87,1.08,0,.66,1.74,.16,0,0,.28);
    p.tube(dark,0,1.23,0,.12,.95);
    for(const side of [-1,1]){
      p.box(dark,0,-1.05,side*.75,3.3,.12,.16);
      p.box(deck,.3,-.82,side*.75,.15,.58,.12);
      p.box(glass,.06,.28,side*.87,1,.76,.06);
    }
    rotor=new T.Group();
    const blades=new Parts();
    for(let j=0;j<2;j++)blades.box(dark,0,0,0,10.5,.05,.19,0,j*Math.PI/2);
    rotor.add(blades.mesh());rotor.position.y=1.68;group.add(rotor);
  } else if(airborne(kind)) {
    const heavy=kind==='bomber',fast=kind==='interceptor';
    p.hull(body,[[-4.8,.52,-.36,.43],[-2.6,.86,-.54,.59],[1.09,.72,-.48,.67],[3.4,.51,-.36,.38],[5.6,.012,.05,.09]]);
    p.put(new T.SphereGeometry(1,12,7).scale(1.21,.56,.46),glass,1.58,.57,0);
    p.box(pale,1.4,1,0,.11,.18,.7);
    for(const side of [-1,1]) {
      const wing=heavy?4.9:fast?2.56:3.15;
      const shape=new T.Shape();
      const tip=fast?-2.86:-2.1;
      shape.moveTo(2.34,.45);shape.lineTo(tip+.52,wing+.56);
      shape.lineTo(tip-.57,wing+.56);shape.lineTo(-2.48,.45);shape.closePath();
      p.put(new T.ExtrudeGeometry(shape,{depth:.09,bevelEnabled:true,bevelSegments:1,bevelThickness:.04,bevelSize:.04}),
        body,0,side*.04,0,side*Math.PI/2);
      p.box(trim,tip,.03,side*(wing+.47),1.03,.135,.13);
      p.box(deck,-1.85,.07,side*(wing*.52+.55),.8,.125,.11,0,side*.48);
      p.box(deck,-3.84,.12,side*1.23,1.42,.12,1.83,0,side*-.38);
      p.box(body,-3.85,1.03,side*.63,1.36,1.86,.13,.21*side,0,.38);
      p.box(trim,-4.12,1.63,side*.76,1.25,.25,.16,.21*side,0,.38);
      p.tube(deck,-2.08,-.22,side*.59,.42,5.27,'x',.33);
      p.tube(dark,-4.75,-.22,side*.59,.34,.32,'x');
      p.tube('#ffad4d',-4.95,-.22,side*.59,.23,.14,'x');
      if(heavy)p.tube(deck,-.65,-.38,side*2.86,.43,2.8,'x');
    }
    group.scale.setScalar(heavy?1.34:fast?.83:.96);
  } else {
    const tracked=kind==='tank', truck=kind==='transport', paint=blue?'#596d54':'#977352';
    p.hull(paint,[[-3.18,1.4,.59,1.78],[2,1.5,.65,1.76],[3.53,1.25,.64,1.14]]);
    for(const side of [-1,1]) {
      const z=side*1.39;
      if(tracked){
        p.box('#191a16',0,.63,z,6.18,.99,.71);
        for(let j=-14;j<=14;j++){
          for(const level of [.08,1.141])p.box('#383932',j*.217,level,z,.181,.115,.791);
        }
        for(const end of [-1,1])for(let i=-5;i<=5;i++){
          const angle=i*Math.PI/11;
          p.box('#3a3a35',end*(3.02+.54*Math.cos(angle)),.61+.54*Math.sin(angle),z,.11,.137,.8,0,0,angle*end);
        }
        for(let j=-3;j<=3;j++){
          p.box(paint,j*.896,1.31,side*1.687,.854,.54,.23);
          p.box('#353d2d',j*.896,1.493,side*1.81,.336,.064,.05);
          p.box('#414734',j*.896,1.576,side*1.498,.852,.095,.548);
        }
        for(let i=-2;i<=2;i++)p.box(paint,-.65+i*.473,2.166,side*1.087,.422,.56,.28,.22*side);
        p.box('#394232',-2.18,2.08,side*.73,.47,.69,.61);
        p.tube('#34372b',-2.82,1.89,side*.84,.24,1.33,'z');
        p.tube('#2c3020',-3.236,1.265,side*.834,.19,.34,'x');
        for(let i=0;i<6;i++)p.box('#2a2c21',-3.187,1.03+i*.111,side*.41,.068,.043,.72);
      }
      for(let i=-3;i<=3;i++) {
        if(!tracked&&i!==-2&&i!==2)continue;
        p.tube(dark,i*1.02,.6,z,.59,.71,'z');
        p.tube('#596055',i*1.02,.6,z+side*.38,.39,.09,'z');
        p.tube('#30352d',i*1.02,.6,z+side*.431,.279,.049,'z');
        p.tube(paint,i*1.02,.6,z+side*.47,.141,.047,'z');
      }
      p.box(trim,-1.6,1.41,side*1.45,.62,.42,.17);
    }
    if(truck){
      p.box('#726d4c',-1.22,2.14,0,4,1.98,2.88);
      p.box(paint,1.96,2.09,0,1.92,1.67,2.6);
      p.box(glass,2.15,2.38,0,1.69,.67,2.68);
      for(let i=0;i<5;i++)p.box('#4a503b',-2.93+.81*i,2.16,0,.09,2.05,2.93);
    }else{
      p.hull(paint,[[-1.94,1.07,1.63,2.57],[.48,1.3,1.69,2.68],[1.85,.78,1.85,2.23]]);
      p.tube(deck,3.54,2.16,0,.12,tracked?5.2:2.72,'x');
      p.tube(dark,-.46,2.73,-.2,.48,.17);
      p.tube(paint,-.46,2.838,-.2,.422,.091);
      p.tube(paint,1.88,2.16,0,.254,.86,'x',.181);
      for(const x of [2.52,4.15,5.88])p.tube('#35372e',x,2.16,0,.144,.174,'x');
      p.soft(paint,.26,2.735,.59,.63,.27,.44,.051);
      p.box(glass,.58,2.78,.59,.048,.12,.29);
      for(let i=-1;i<=1;i++)p.box('#343824',-1.18,2.63,i*.28,.61,.069,.15);
      p.tube(dark,-1.52,3.19,.69,.032,2.3);
      p.box(trim,-1.1,2.68,0,.36,.07,1.74);
    }
    if(!tracked)group.scale.setScalar(truck?.96:.79);
  }
  const hull=p.mesh(airborne(kind)||naval(kind)?'metal':'armour');
  group.add(hull);
  return {group,rotor,hull,walkers};
}
