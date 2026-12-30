import { placeInPatrol, rig } from './patrol-rig';
import { bakeSkyOcclusion } from './sky-occlusion';
import * as T from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { airborne, naval, type Unit } from './battles';

const glass='#203d4c';

// All models use a local +X nose and +Y vertical. Bake static details into one
// vertex-coloured mesh per vehicle so formations share a small draw budget.
export class Parts {
  private readonly pieces:T.BufferGeometry[]=[];
  get empty(){return this.pieces.length===0;}
  get vertexCount(){return this.pieces.reduce((n,piece)=>n+piece.getAttribute('position').count,0);}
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
    // Small fittings are also rasterised triangle by triangle in the CPU view.
    this.put(new RoundedBoxGeometry(w,h,d,1,r),c,x,y,z);
  }
  tube(c:string,x:number,y:number,z:number,r:number,h:number,axis:'x'|'y'|'z'='y',r2=r){
    this.put(new T.CylinderGeometry(r2,r,h,10),c,x,y,z,axis==='z'?Math.PI/2:0,0,axis==='x'?-Math.PI/2:0);
  }
  plate(c:string,outline:[number,number][],depth:number,y:number,z:number,tilt:number){
    const path=new T.Shape(outline.map(([u,v])=>new T.Vector2(u,v)));
    const panel=new T.ExtrudeGeometry(path,{depth,bevelEnabled:false});
    this.put(panel.translate(0,0,-depth*.5),c,0,y,z,tilt);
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
    if(finish==='metal'||finish==='armour')bakeSkyOcclusion(merged,new T.Color(glass));
    const mesh=new T.Mesh(merged,new T.MeshStandardMaterial({vertexColors:true,roughness:.64,metalness:.23,side:T.DoubleSide}));
    if(finish!=='plain'){
      const material=mesh.material;
      const cloth=finish==='fabric',camouflage=finish!=='metal';
      const pane=new T.Color(glass).toArray().join(',');
      material.metalness=cloth?.03:.28;material.roughness=cloth?.93:.68;
      material.customProgramCacheKey=()=>finish;
      material.onBeforeCompile=shader=>{
        // Identify the glass from the unlit vertex palette. The merged model
        // keeps its single draw call, including windows and recessed details.
        shader.vertexShader='varying vec3 modelPoint; varying float windowPane;\n'+shader.vertexShader.replace('#include <begin_vertex>',
          `#include <begin_vertex>\n modelPoint=position;
           windowPane=1.-step(.0001,distance(color.rgb,vec3(${pane})));`);
        shader.fragmentShader=`
          varying vec3 modelPoint;
          varying float windowPane;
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
          // Fade fine speckle before it becomes smaller than a pixel, keeping
          // the surface stable while the follow camera travels.
          float detail=1.-smoothstep(.009,.056,length(fwidth(modelPoint)));
          float grain=(fleck(floor(modelPoint*76.))-.5)*detail;
          diffuseColor.rgb*=.98+.16*grain;
          ${camouflage?`
            // Keep the coloured identification stripes and lights readable.
            float chroma=max(max(diffuseColor.r,diffuseColor.g),diffuseColor.b)-min(min(diffuseColor.r,diffuseColor.g),diffuseColor.b);
            float paint=smoothstep(.105,.14,diffuseColor.r+diffuseColor.g+diffuseColor.b)*(1.-smoothstep(.23,.36,chroma));
            vec3 pattern=mix(vec3(.42,.45,.38),vec3(.95),smoothstep(.408,.424,chip));
            pattern=mix(pattern,vec3(1.4,1.32,1.08),smoothstep(.579,.60,chip));
            diffuseColor.rgb*=mix(vec3(1.),pattern,paint);
          `:`
            // Sheet metal in local coordinates. Suppress the axis normal to
            // each panel and fade the joints when they approach a pixel.
            vec3 sheets=modelPoint*vec3(.86,1.43,1.28)+vec3(.12,.23,.36);
            vec3 span=fwidth(sheets);
            vec3 joint=abs(fract(sheets+.5)-.5);
            vec3 coverage=(1.-smoothstep(vec3(.004),vec3(.012)+span,joint))
              *smoothstep(vec3(.001),vec3(.014),span)
              *(1.-smoothstep(vec3(.03),vec3(.125),span));
            float seam=max(coverage.x,max(coverage.y,coverage.z));
            float alloy=.81+chip*.38+(fleck(floor(sheets))-.5)*.06*detail;
            diffuseColor.rgb*=mix(alloy*(1.-.21*seam),1.,windowPane);
          `}
          ${finish==='armour'?`
            float dust=(1.-smoothstep(.12,1.19,modelPoint.y+chip*.48))*.28;
            diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.22,.156,.083),dust);
          `:''}
          diffuseColor.rgb=mix(diffuseColor.rgb,diffuseColor.rgb*vec3(1.24,1.44,1.56),windowPane);
        `).replace('#include <roughnessmap_fragment>',`
          #include <roughnessmap_fragment>
          roughnessFactor=mix(clamp(roughnessFactor+(chip-.5)*.19,.3,1.),.18,windowPane);
        `);
      };
    }
    mesh.castShadow=mesh.receiveShadow=true;
    return mesh;
  }
}

// Keep one draw per vehicle. Both renderers read the same moving vertices.
// Always transform the neutral pose so a rewind never accumulates rotation.
function movingMount(geometry:T.BufferGeometry,first:number){
  const position=geometry.getAttribute('position') as T.BufferAttribute;
  const normal=geometry.getAttribute('normal') as T.BufferAttribute;
  const start=first*3,rest=position.array.slice(start),normals=normal.array.slice(start);
  let lastAngle=0,lastRecoil=0;
  return (angle:number,recoil:number)=>{
    if(lastAngle===angle&&lastRecoil===recoil)return;
    lastAngle=angle;lastRecoil=recoil;
    const cos=Math.cos(angle),sin=Math.sin(angle);
    for(let i=0;i<rest.length;i+=3){
      const x=rest[i]!-recoil,z=rest[i+2]!,nx=normals[i]!,nz=normals[i+2]!;
      position.array[start+i]=x*cos+z*sin;
      position.array[start+i+2]=z*cos-x*sin;
      normal.array[start+i]=nx*cos+nz*sin;
      normal.array[start+i+2]=nz*cos-nx*sin;
    }
    for(const buffer of [position,normal]){
      buffer.clearUpdateRanges();
      buffer.addUpdateRange(start,rest.length);
      buffer.needsUpdate=true;
    }
  };
}

// A common airframe for the moving practice aircraft and the parked
// helicopter in the yard. Keep the rotor separate from the static mesh.
function rotorcraft(p:Parts,trim:string,body:string){
  const frame='#343c39',dark='#1c2324',alloy='#737970';
  p.hull(body,[[-5.05,.14,.38,.72],[-3.14,.23,.23,.61],[-1.86,.52,-.31,.68],
    [-1.09,.89,-.65,.91],[.6,.96,-.7,.92],[1.66,.77,-.62,.62],[2.46,.48,-.49,.26],[2.83,.17,-.28,.05]]);
  p.hull(frame,[[-1.54,.48,.71,.85],[-.9,.57,.71,1.25],[.53,.48,.73,1.15],[.94,.43,.73,.9]]);
  // Two stepped cockpit windows, with a narrow centre pillar and brow.
  p.hull(glass,[[.63,.88,.32,.96],[1.14,.88,.17,.93],[1.88,.76,.035,.55],[2.43,.46,-.04,.29]]);
  p.box(frame,1.74,.623,0,1.58,.066,.065,0,0,-.46);
  p.box(body,.77,.947,0,.8,.072,1.36);
  p.plate(body,[[-5.28,.06],[-4.64,.04],[-4.38,.64],[-4.9,1.94],[-5.38,1.95],[-5.06,.65]],.165,0,0,0);
  p.plate(trim,[[-5.24,1.4],[-4.7,1.4],[-4.79,1.64],[-5.31,1.64]],.175,0,0,0);
  p.tube(alloy,-4.84,1.19,0,.105,.61,'z');
  for(const angle of [.39,1.96])p.box(dark,-4.84,1.19,.31,.077,1.47,.054,0,0,angle);
  p.box(frame,-4.07,.53,0,.48,.089,2.38);
  p.box(trim,-3.52,.47,0,.23,.38,.46,0,0,-.11);
  p.tube(dark,0,1.35,0,.107,.66);
  p.tube(alloy,0,1.57,0,.27,.12);
  p.tube(frame,0,1.72,0,.17,.17);
  p.put(new T.SphereGeometry(.29,8,5),frame,2.36,-.49,0);
  p.tube(glass,2.61,-.52,0,.145,.088,'x');
  for(const s of [-1,1]){
    // Turbine housings, intakes, exhausts and inspection grilles.
    p.tube(body,-.49,.79,.66*s,.345,1.99,'x',.29);
    p.tube(dark,.514,.79,.66*s,.246,.04,'x');
    p.tube(frame,-1.48,.81,.66*s,.254,.58,'x',.31);
    p.tube(dark,-1.78,.81,.66*s,.21,.06,'x');
    for(let j=0;j<4;j++)p.box(frame,-1.08+.118*j,.85,.98*s,.055,.19,.038);
    p.box(glass,-.11,.37,s*.899,1.01,.613,.069);
    for(const x of [-.61,.12,.44])p.box(frame,x,.37,s*.949,.062,.71,.044);
    p.box(frame,1.31,.48,.818*s,.084,.96,.07,0,.09*s,-.08);
    p.box(trim,-.17,-.055,s*.94,1.18,.112,.061);
    p.plate(body,[[.33,.64],[-.13,2.27],[-.64,2.27],[-.86,.64]],.093,.04,0,s*Math.PI/2);
    p.tube(frame,-.18,-.14,s*1.83,.20,1.44,'x',.18);
    p.tube(alloy,.55,-.14,s*1.83,.171,.04,'x',.122);
    p.tube(dark,-.745,-1.046,.78*s,.061,2.49,'x');
    p.tube(dark,1,-1.046,.78*s,.061,1.056,'x');
    p.box(dark,1.75,-.957,s*.78,.53,.113,.113,0,0,.36);
    for(const x of [-1.02,1.12])p.box(frame,x,-.796,s*.718,.109,.51,.109,-s*.29,0,x*.29);
    p.box(s<0?'#ef6654':'#7cd8b0',-.4,.1,s*2.25,.095,.063,.08);
  }
  const rotor=new T.Group(),blades=new Parts();
  for(let j=0;j<4;j++){
    const a=j*Math.PI/2;
    blades.box(alloy,.385*Math.cos(a),0,-.385*Math.sin(a),.66,.065,.078,0,a);
    blades.box(dark,2.88*Math.cos(a),0,-2.88*Math.sin(a),4.62,.046,.205,0,a);
    blades.box('#c29f58',5.08*Math.cos(a),0,-5.08*Math.sin(a),.197,.052,.211,0,a);
  }
  rotor.add(blades.mesh());rotor.position.y=1.68;
  return rotor;
}

export function parkedHelicopter(){
  const group=new T.Group(),p=new Parts();
  const blades=rotorcraft(p,'#bd9b55','#565e43');
  blades.rotation.y=.31;
  group.add(p.mesh('metal'),blades);
  group.position.y=-new T.Box3().setFromObject(group,true).min.y;
  return group;
}

export function wingTip(kind:Unit['kind']){
  if(kind==='helicopter')return {x:-.4,z:2.25};
  if(kind==='bomber')return {x:-2.81,z:5.45};
  if(kind==='interceptor')return {x:-2.36,z:3.08};
  return {x:-1.01,z:3.66};
}

export function craft(unit:Unit,teamSize:3|4|5|7|8=3) {
  const p=new Parts(), blue=unit.side==='Blue',kind=unit.kind;
  let mountStart:number|undefined;
  const trim=blue?'#318bca':'#d0503a', dark='#242a2a',pale='#dbe2dc';
  const body=blue?'#6b7c87':'#968476',deck=blue?'#455968':'#635c56';
  const group=new T.Group();
  let rotor:T.Group|undefined;
  const walkers:{root:T.Group;chest:T.Group;legs:T.Group[];knees:T.Group[];boots:T.Group[];arms:T.Group[]}[]=[];
  if(kind==='patrol'){
    const practice=teamSize>3;
    const uniforms=blue?['#586244','#606746','#4a553f']:['#837357','#78684e','#917c57'];
    const packs=blue?['#353e30','#424936','#313931']:['#544a3c','#5c523d','#4a4436'];
    for(let index=0;index<teamSize;index++) {
      const kit=teamSize>5?(unit.id+index*5)%3:0;
      const cloth=uniforms[kit]!,gear=packs[kit]!;
      const root=new T.Group(),chest=new T.Group(),suit=new Parts(),legs:T.Group[]=[],knees:T.Group[]=[],boots:T.Group[]=[],arms:T.Group[]=[];
      if(practice){
        // Staggered ranks within the width of the front row.
        const {x,z,scale}=placeInPatrol(unit.id,index);
        root.position.set(x,0,z);
        root.scale.setScalar(scale);
      }else root.position.set(index===0?0:-1.68,0,index===0?0:index===1?-1.57:1.57);
      // The chest rotates at the hip. The feet stay on the ground as the
      // knees bend. Saved activity models retain their original three figures.
      chest.position.y=rig.hip;root.add(chest);
      suit.put(new T.CapsuleGeometry(.225,.31,2,7).scale(.8,1,1.1),cloth,0,1.16,0);
      suit.soft(gear,.018,1.19,0,.365,.49,.462,.076);
      suit.soft('#424634',-.216,1.219,0,.21,.436,.386,.074);
      suit.soft(cloth,-.278,1.226,0,.156,.272,.303,.036);
      suit.soft(gear,-.233,1.411,0,.226,.123,.386,.044);
      suit.box(trim,-.361,1.324,0,.014,.052,.265);
      suit.soft(gear,-.175,1.007,0,.273,.118,.424,.047);
      for(const sign of [-1,1]){
        suit.box(gear,-.349,1.238,sign*.086,.019,.305,.027);
        suit.box('#24261f',-.362,1.176,sign*.086,.019,.044,.041);
        suit.box(cloth,-.169,1.244,sign*.192,.139,.245,.068);
        suit.box(gear,-.031,1.409,sign*.16,.265,.078,.058);
        suit.tube('#33352a',.019,1.645,sign*.134,.057,.054,'z');
      }
      if(kit===1){
        suit.tube(cloth,-.238,1.445,0,.076,.48,'z');
        for(const side of [-1,1])suit.tube('#303226',-.238,1.445,side*.15,.08,.042,'z');
      }else if(kit===2){
        for(const side of [-1,1])suit.box(gear,-.214,1.14,side*.236,.17,.23,.095);
      }else suit.tube('#393f2e',-.227,1.577,.145,.008,.294);
      suit.tube('#c19876',.028,1.51,0,.092,.18);
      suit.put(new T.SphereGeometry(.149,8,6).scale(.94,1.12,.88),'#9b7659',.057,1.66,0);
      suit.put(new T.SphereGeometry(.182,10,5,0,Math.PI*2,0,1.71).scale(1,.82,.96),gear,.036,1.69,0);
      suit.box(glass,.183,1.674,0,.06,.074,.235);
      suit.box('#77929a',.214,1.698,0,.008,.013,.204);
      suit.box(gear,.186,1.727,0,.136,.028,.247);
      suit.soft(cloth,.1,1.54,0,.19,.118,.25,.04);
      suit.box('#554c35',.149,1.702,0,.15,.026,.282);
      for(let i=0;i<4;i++)suit.box(cloth,.246,1.15,-.177+i*.117,.076,.19,.098);
      for(const sign of [-1,1]){
        const arm=new T.Group(),leg=new T.Group(),a=new Parts(),l=new Parts();
        arm.position.set(0,rig.shoulder,.267*sign);
        if(practice){
          // Both hands meet the same prop. Bake its fittings into the
          // right sleeve so recoil and lowering it cost no extra draw calls.
          const detailed=teamSize>5;
          const elbow=sign===1?new T.Vector3(.066,-.265,-.025):new T.Vector3(.214,-.182,.134);
          // Build gloves and prop in the same raised frame, then bake each
          // into its sleeve. Both shoulders rotate around the same axis.
          const c=Math.cos(rig.raise),s=Math.sin(rig.raise);
          const wrist=sign===1?.205:.393,level=sign===1?.015:.046;
          const at=(x:number,y:number,z=0)=>new T.Vector3(c*x+s*y,c*y-s*x,rig.offset+z-arm.position.z);
          const hand=at(wrist,level,sign*.018);
          const fitting=(colour:string,x:number,y:number,length:number,h:number,w:number,z=0,angle=0)=>{
            const p=at(x,y,z);
            a.box(colour,p.x,p.y,p.z,length,h,w,0,0,angle-rig.raise);
          };
          const sleeve=(start:T.Vector3,end:T.Vector3,r:number)=>{
            const mid=start.clone().lerp(end,.5),axis=end.clone().sub(start);
            const part=new T.CapsuleGeometry(r,axis.length()-.06,2,6);
            part.applyQuaternion(new T.Quaternion().setFromUnitVectors(new T.Vector3(0,1,0),axis.normalize()));
            a.put(part,cloth,mid.x,mid.y,mid.z);
          };
          sleeve(new T.Vector3(),elbow,.079);sleeve(elbow,hand,.064);
          if(detailed){
            const glove=kit===1?'#594f3d':'#343931';
            const pad=kit===1?'#35362f':'#1c2323';
            const cuff=hand.clone().lerp(elbow,.33);
            a.put(new T.IcosahedronGeometry(.074,0),pad,cuff.x,cuff.y,cuff.z);
            a.soft(glove,hand.x,hand.y,hand.z,.124,.106,.106,.028);
            fitting(pad,wrist-.01,level,.081,.069,.017,sign*.069);
            // Fold the fingers around the opposite side of the grip.
            for(let j=0;j<4;j++){
              const dx=sign===1?.04:(j-1.5)*.024;
              const dy=sign===1?(1.5-j)*.021:.028;
              fitting(glove,wrist+dx,level+dy,sign===1?.039:.02,sign===1?.018:.074,.049,-sign*.038);
            }
            fitting(glove,wrist-.012,level+.048,.078,.033,.035,sign*.04,.39);
            fitting(pad,wrist-.053,level-.011,.024,.112,.104,sign*.018);
          }else a.box(gear,hand.x,hand.y,hand.z,.119,.111,.109);
          a.box(trim,elbow.x*.42,elbow.y*.42,elbow.z*.42+sign*.072,.119,.067,.018);
          if(sign===1){
            const graphite='#20292c',edge='#596062',black='#101719';
            const panel=kit===1?'#74684d':'#404a3f';
            fitting(panel,.079,.087,.209,.084,.068);
            fitting(graphite,.247,.099,.206,.093,.077);
            fitting(panel,.414,.101,.171,.068,.076);
            fitting(black,.292,.005,.066,.14,.051,0,.14);
            fitting(graphite,.214,.014,.044,.096,.049,0,.22);
            if(detailed){
              // Low facets and narrow highlights preserve the silhouette
              // in a tracking shot without another mesh per accessory.
              const round=(colour:string,x:number,y:number,r:number,width:number)=>{
                const p=at(x,y);
                a.put(new T.CylinderGeometry(r,r,width,8),colour,p.x,p.y,p.z,0,0,-rig.raise-Math.PI/2);
              };
              fitting(black,-.021,.073,.022,.127,.078);
              fitting(edge,.088,.113,.123,.014,.073);
              fitting(black,.318,.15,.346,.014,.062);
              fitting(graphite,.26,.17,.095,.035,.04);
              round(black,.262,.201,.039,.123);
              round(edge,.209,.201,.043,.014);
              round('#4a8b9a',.323,.201,.029,.006);
              fitting(edge,.305,-.058,.075,.018,.058,0,.14);
              for(const side of [-1,1]){
                fitting(edge,.257,.129,.148,.009,.006,side*.039);
                fitting(black,.255,.101,.074,.021,.006,side*.04);
                for(let j=0;j<5;j++)fitting(black,.348+j*.032,.117,.019,.014,.006,side*.039);
              }
              round(black,.54,rig.lift,.017,.093);
              round(edge,.501,rig.lift,.024,.024);
              round(graphite,rig.reach-.027,rig.lift,.023,.054);
              round(black,rig.reach-.003,rig.lift,.018,.006);
            }else{
              fitting(black,.545,rig.lift,.094,.031,.034);
              fitting(graphite,rig.reach-.023,rig.lift,.046,.043,.042);
              fitting(black,.26,.157,.094,.035,.042);
            }
          }
        }else{
          a.put(new T.CapsuleGeometry(.081,.182,2,6),cloth,.044,-.156,0,0,0,.25);
          a.put(new T.CapsuleGeometry(.063,.209,2,6),cloth,.209,-.264,-sign*.069,sign*.5,0,1.38);
          a.box(gear,.36,-.22,-sign*.134,.115,.103,.118);
          a.box(trim,.043,-.087,sign*.078,.122,.078,.015);
        }
        arm.add(a.mesh('fabric'));chest.add(arm);arms.push(arm);
        leg.position.set(0,.91,sign*.117);
        l.put(new T.CapsuleGeometry(.099,.269,2,6),cloth,.029,-.213,0,0,0,.13);
        const shin=practice?new Parts():l;
        shin.put(new T.CapsuleGeometry(.079,.265,2,6),gear,.015,-.633,0,0,0,-.18);
        const shoe=practice?new Parts():l;
        shoe.box('#302c26',.057,-.84,0,.28,.136,.165);
        shoe.box('#1d1b17',.052,-.901,0,.279,.034,.169);
        if(practice){
          const knee=new T.Group(),lower=shin.mesh('fabric');
          knee.position.y=-.423;lower.position.y=.423;
          knee.add(lower);leg.add(knee);knees.push(knee);
          const boot=new T.Group(),sole=shoe.mesh('fabric');
          boot.position.y=-.423;sole.position.y=.846;
          boot.add(sole);knee.add(boot);boots.push(boot);
        }
        l.box(cloth,-.026,-.207,.068*sign,.156,.17,.086);
        l.box(gear,.118,-.42,0,.093,.142,.16);
        leg.add(l.mesh('fabric'));root.add(leg);legs.push(leg);
      }
      const torso=suit.mesh('fabric');torso.position.y=-.91;chest.add(torso);
      group.add(root);walkers.push({root,chest,legs,knees,boots,arms});
    }
    // Keep the neutral root mesh inside the outfit, even at a deep crouch.
    p.box(packs[0]!,0,.005,0,.005,.005,.005);
  }else if(naval(kind)){
    const carrier=kind==='carrier', boat=kind==='cutter';
    p.hull(deck,carrier?
      [[-8.41,1.15,-.86,1.19],[-6.37,1.92,-1,1.24],[4.11,1.96,-1,1.24],[6.5,1.46,-.72,1.25],[7.84,.11,-.16,1.25]]:
      [[-8,1.12,-.86,.98],[-5,1.56,-1,1],[3,1.57,-1,1.02],[6.2,1.26,-.68,1.24],[8,.05,.16,1.5]]);
    p.box(body,-.6,1,0,13.8,.19,2.63);
    if(carrier) {
      p.plate('#485661',[[-8.95,-1.55],[-7.91,-2.34],[5.28,-2.34],[7.95,-1.31],
        [7.95,1.33],[5.22,2.34],[-7.64,2.34],[-8.95,1.77]],.34,1.27,0,Math.PI/2);
      p.box('#374551',-.4,1.444,.14,15.65,.008,1.55);
      p.box(pale,-.4,1.46,.94,15.6,.035,.06);
      p.box('#e7c378',-.4,1.46,-.66,15.6,.035,.06);
      for(let i=0;i<10;i++)p.box(pale,i*1.47-6.9,1.46,.15,.76,.04,.08);
      for(const x of [-7.78,6.97])for(const z of [-.4,-.22,-.04,.14,.32,.50,.68]){
        p.box(pale,x,1.463,z,.49,.028,.075);
      }
      for(const x of [-6.39,-1.17,3.58]){
        p.box(body,x,1.06,2,1.946,.16,.635);
        p.box(deck,x,1.452,1.805,1.844,.024,.771);
        p.box('#c8b488',x,1.47,1.471,1.844,.016,.053);
      }
      // Parked silhouettes on the clear deck behind and ahead of the island.
      for(const x of [-7.52,-5.85,-4.18,.86,2.53,4.2]){
        p.box(pale,x,1.55,-1.56,1.18,.19,.21);
        for(const sign of [-1,1])p.box(body,x-.084,1.55,-1.56+sign*.296,.32,.075,.68,0,-sign*.48);
        p.box(trim,x-.48,1.714,-1.56,.21,.24,.056,0,0,.4);
        p.box(glass,x+.24,1.663,-1.56,.24,.089,.144);
      }
    }
    const sx=carrier?-2:.2,sz=carrier?-1.55:0;
    for(const side of [-1,1]){
      const z=side*(carrier?2.3:1.25),y=carrier?1.46:1.12;
      for(let i=0;i<=26;i++)p.box(deck,-7.3+i*.48,y+.14,z,.028,.29,.028);
      for(const level of [.15,.29])p.box(body,-1.06,y+level,z,12.52,.025,.025);
      for(let i=0;i<8;i++)p.box(dark,-4.75+i*1.1,.85,side*(carrier?1.65:1.237),.22,.125,.086,-side*.49);
      p.box(trim,-.96,.52,side*(carrier?1.82:1.393),7.84,.114,.08,-side*.49);
      p.box(side<0?'#e46a50':'#5fcdb7',sx+.72,2.79,sz+side*(carrier?.61:1.08),.18,.134,.079);
      p.tube(body,sx-.76,3.37,sz+side*.29,.025,2.3);
      p.tube(deck,sx+.62,3.14,sz+side*.38,.035,1.34);
      p.put(new T.SphereGeometry(.167,10,8),pale,sx+.62,3.82,sz+side*.38);
      for(let i=-2;i<=2;i++)p.box(body,sx+.34+i*.4,2.51,sz+side*(carrier?.59:1.058),.048,.41,.064);
    }
    p.box(body,sx,1.76,sz,carrier?3:4,1.42,carrier?1:1.94);
    p.box(glass,sx+.34,2.51,sz,2.17,.36,carrier?1.17:2.1);
    p.box(pale,sx+.34,2.76,sz,2.26,.15,carrier?1.27:2.2);
    p.tube(body,sx-.4,3.55,sz,.22,2.4,'y',.08);
    p.box(deck,sx-.4,4.22,sz,.22,.15,1.37);
    p.tube(pale,sx-.4,4.85,sz,.29,.32);
    p.box(trim,sx+.32,2.18,sz,2.33,.19,carrier?1.05:2.02);
    p.box(body,sx+.36,2.264,sz,2.54,.09,carrier?1.26:2.22);
    for(const y of [3.35,3.89])p.box(body,sx-.41,y,sz,.11,.075,1.07);
    for(const side of [-1,1])p.box(deck,sx-1.17,1.759,sz+side*(carrier?.51:.979),.36,.57,.056);
    if(!carrier) {
      p.tube(deck,4.5,1.4,0,.67,.6,'y',.44);p.tube(dark,5.34,1.73,0,.09,1.97,'x');
      p.box(deck,-2.7,1.86,0,1.3,1.7,1.38);p.box(dark,-2.7,2.79,0,1.37,.23,1.46);
      for(const z of [-.317,.317])p.tube('#3d4548',-2.72,2.97,z,.234,.24);
      p.put(new T.RingGeometry(.708,.778,20),pale,-5.5,1.11,0,-Math.PI/2);
      for(const z of [-.247,.247])p.box(pale,-5.5,1.116,z,.785,.03,.101);
      p.box(pale,-5.5,1.116,0,.1,.03,.49);
      for(const z of [-.95,.95])p.box(trim,-5.5,1.17,z,2.5,.1,.13);
    }
    group.scale.setScalar(carrier?1.67:boat?.55:.96);
  } else if(kind==='helicopter'){
    rotor=rotorcraft(p,trim,blue?'#505946':'#756447');
    group.add(rotor);
  } else if(airborne(kind)) {
    const heavy=kind==='bomber',fast=kind==='interceptor';
    const paint=heavy?(blue?'#46505c':'#5c5554'):fast?(blue?'#788a97':'#9a8a79'):body;
    const spine=blue?'#3d4a58':'#534e4a',alloy='#8b9497';
    p.hull(paint,[[-4.66,.51,-.36,.29],[-2.6,.91,-.54,.53],[-.6,.879,-.52,.685],
      [1.09,.72,-.48,.67],[2.82,.622,-.401,.482],[3.58,.475,-.327,.358]]);
    p.hull(spine,[[3.58,.475,-.327,.358],[4.35,.345,-.17,.271],[5.42,.026,.05,.09]]);
    p.tube(alloy,5.419,.07,0,.026,.35,'x',.009);
    const cockpit=fast?1.97:heavy?2.14:1.58;
    p.put(new T.SphereGeometry(1,14,8).scale(heavy?.93:1.21,heavy?.39:.516,.479),glass,cockpit,.56,0,0,0,-.12);
    p.put(new T.TorusGeometry(.47,.036,4,14).scale(1,heavy?.84:1.09,1),spine,cockpit-.07,.55,0,0,Math.PI/2);
    p.box('#94b3bb',cockpit+.28,heavy?.894:1.018,-.09,.41,.022,.052,0,0,-.19);
    p.hull(paint,[[-3.965,.183,.278,.503],[-.01,.376,.553,.827],[1.25,.31,.529,.692]]);
    if(fast){
      // The interceptor has a single tall swept fin and forward planes.
      p.plate(paint,[[-4.69,.23],[-4.78,2.18],[-3.94,2.18],[-1.75,.47]],.141,0,0,0);
      p.plate(trim,[[-4.76,1.66],[-4.76,1.86],[-3.56,1.86],[-3.31,1.66]],.16,0,0,0);
    }
    for(const side of [-1,1]) {
      // Three distinct planforms. The wide airframe uses a cranked wing,
      // the interceptor a delta, and the fighter a swept trapezoid.
      const wing=wingTip(kind).z;
      const tip=wingTip(kind).x-.31;
      const root=fast?2.45:heavy?2.95:1.48;
      const rear=fast?-3.68:heavy?-4.2:-2.53;
      const shape:[number,number][]=heavy?
        [[root,.4],[1.64,1.77],[tip+.52,wing],[tip-.66,wing],[-2.4,3.35],[-3.64,3.04],[-2.94,1.77],[rear,.45]]:
        [[root,.45],[tip+.52,wing],[tip-.57,wing],[rear,.45]];
      const flat=side*Math.PI/2;
      p.plate(paint,shape,.135,0,0,flat);
      const edge=heavy?1.64:root,inner=heavy?1.77:.45;
      p.plate(spine,[[edge,inner],[tip+.52,wing],[tip+.422,wing],[edge-.14,inner]],.148,0,0,flat);
      p.plate(trim,[[tip+.591,wing-.12],[tip+.52,wing],[tip-.57,wing],[tip-.52,wing-.12]],.165,0,0,flat);
      p.box(side===1?'#7ce5c4':'#f85e52',tip+.31,.021,side*wing,.14,.08,.066);
      // Root fillets, dark intake openings and joined engine fairings.
      p.plate(deck,[[3.06,.44],[1.86,.94],[-.16,1.43],[-2.44,.51]],.18,.024,0,flat);
      p.tube(deck,-.81,-.228,side*.786,.351,3.74,'x',.307);
      p.tube(dark,1.074,-.229,side*.786,.269,.044,'x');
      p.tube(spine,1.107,-.229,side*.786,.101,.061,'x',.063);
      p.tube(paint,-2.38,.071,side*.623,.286,3.57,'x',.36);
      for(let j=0;j<5;j++)p.box(spine,-1.03+j*.128,.322,side*.88,.049,.045,.21,side*.31);
      if(!fast){
        const h=heavy?1.26:1.94,lean=side*(heavy?.68:.39);
        p.plate(paint,[[-2.11,.18],[-3.77,h],[-4.74,h],[-4.33,.18]],.106,0,side*.68,lean);
        p.plate(trim,[[-3.55,h-.29],[-3.69,h-.145],[-4.635,h-.145],[-4.59,h-.29]],.12,0,side*.68,lean);
      }else{
        p.plate(paint,[[2.7,.51],[1.32,1.89],[.77,1.79],[1.06,.59]],.076,.22,0,flat);
      }
      if(!heavy){
        p.plate(deck,[[-2.59,.367],[-3.93,2.128],[-4.78,2.12],[-4.32,.367]],.12,.12,0,flat);
        p.plate(spine,[[rear+.39,.91],[tip-.4,wing-.3],[tip-.467,wing-.3],[rear+.29,.91]],.145,0,0,flat);
        // Streamlined under-wing training pods with a pair of visible bands.
        const station=fast?-1.17:-.62;
        p.box(spine,station,-.16,side*1.82,1.02,.31,.107);
        p.tube('#a3aaab',station,-.366,side*1.82,.151,1.64,'x',.138);
        p.tube('#666e76',station+1.03,-.366,side*1.82,.139,.42,'x',.015);
        p.tube('#5f6d72',station-.93,-.366,side*1.82,.072,.23,'x',.149);
        for(const x of [-.52,.55])p.tube(trim,station+x,-.366,side*1.82,.154,.07,'x');
      }
      const stripe=heavy?2.76:1.47;
      p.tube(deck,-1.64,.082,side*stripe,.249,.016);
      p.tube(trim,-1.64,.096,side*stripe,.174,.015);
      p.tube(pale,-1.64,.106,side*stripe,.074,.012);
      p.tube(deck,-1.973,-.22,side*.59,.42,5.046,'x',.33);
      p.tube(dark,-4.601,-.22,side*.59,.358,.396,'x',.415);
      p.tube('#6e7375',-4.813,-.22,side*.59,.38,.118,'x',.35);
      p.tube('#322d2b',-4.881,-.22,side*.59,.316,.049,'x');
      p.tube('#c96736',-4.91,-.22,side*.59,.222,.036,'x');
      p.tube('#ffca81',-4.947,-.22,side*.59,.161,.064,'x');
      if(heavy){
        const pod=side*2.86;
        p.tube(deck,-.65,-.38,pod,.43,2.8,'x');
        p.tube('#868d8a',.79,-.38,pod,.429,.11,'x',.398);
        p.tube(dark,.844,-.38,pod,.35,.012,'x');
        p.tube(spine,.909,-.38,pod,.113,.13,'x',.023);
        p.tube(spine,-2.23,-.38,pod,.341,.38,'x',.424);
        p.tube('#25272a',-2.419,-.38,pod,.306,.016,'x');
      }
    }
    group.scale.setScalar(heavy?1.34:fast?.83:.96);
  } else {
    const tracked=kind==='tank', truck=kind==='transport', paint=blue?'#596d54':'#977352';
    p.hull(paint,[[-3.18,1.4,.59,1.78],[2,1.5,.65,1.76],[3.53,1.25,.64,1.14]]);
    const wheels=tracked?[-3.06,-2.04,-1.02,0,1.02,2.04,3.06]:truck?[-2.38,-1.04,2.07]:[-2.04,2.04];
    // Recess the chassis and link both wheels at each axle. These details
    // stay inside the original wheelbase and the existing single hull draw.
    p.box('#333830',-.1,.66,0,5.74,.48,1.96);
    if(!tracked)for(const x of wheels){
      p.box('#252a28',x,.58,0,.29,.24,2.38);
      p.box('#303731',x,.59,0,.54,.43,.59);
    }
    for(const side of [-1,1]) {
      const z=side*1.39;
      if(tracked){
        p.box('#191a16',0,.63,z,6.18,.99,.71);
        for(let j=-14;j<=14;j++){
          for(const level of [.058,1.141])p.box('#383932',j*.217,level,z,.181,.115,.791);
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
        for(const z of [.396,1.234])p.tube('#62674e',-2.82,1.89,side*z,.252,.087,'z');
        for(const x of [-2.287,-2.083])p.box('#62674e',x,2.433,side*.735,.056,.045,.608);
        p.tube('#2c3020',-3.236,1.265,side*.834,.19,.34,'x');
        p.tube('#151917',-3.419,1.265,side*.834,.147,.036,'x');
        for(let i=0;i<6;i++)p.box('#2a2c21',-3.187,1.03+i*.111,side*.41,.068,.043,.72);
      }
      for(const x of wheels) {
        p.tube(dark,x,.6,z,.59,.71,'z');
        p.tube('#596055',x,.6,z+side*.38,.39,.09,'z');
        p.tube('#30352d',x,.6,z+side*.431,.279,.049,'z');
        p.tube(paint,x,.6,z+side*.47,.141,.047,'z');
        if(!tracked)p.box(paint,x,1.261,z,1.38,.125,.75);
      }
      p.box(trim,-1.6,1.41,side*(tracked?1.807:1.45),.62,.25,tracked?.058:.17);
      p.box('#c64e36',-3.182,1.004,side*.837,.081,.171,.31);
      p.box('#f6e4b5',3.494,1.027,side*.814,.115,.19,.3);
    }
    if(truck){
      // Distinct cab, chassis, arched canvas canopy and tailgate. The glass
      // sits outside the frame so the windscreen stays visible in close-up.
      const canvas=blue?'#76795a':'#957959',strap=blue?'#454c3e':'#5e4839';
      p.box(paint,-1.23,1.624,0,3.98,.7,2.89);
      p.hull(canvas,[[-3.18,1.43,1.865,3.064],[-2.96,1.48,1.865,3.147],[.41,1.48,1.865,3.147],[.65,1.43,1.865,3.064]]);
      p.box(strap,-3.197,2.4,0,.038,.914,2.1);
      p.box(canvas,-3.221,2.4,0,.028,.824,1.98);
      p.box(paint,1.91,1.777,0,1.985,1.33,2.625);
      p.box(glass,1.91,2.573,0,1.991,.745,2.651);
      p.box(paint,1.91,2.98,0,2.112,.147,2.798);
      p.box(paint,2.913,2.566,0,.056,.735,.088);
      p.box(dark,3.07,1.665,0,.4,.739,1.78);
      for(let j=0;j<4;j++)p.box('#56605a',3.276,1.43+j*.147,0,.044,.043,1.64);
      for(const side of [-1,1]){
        for(const x of [.954,1.41,2.855])p.box(paint,x,2.565,side*1.32,.105,.75,.067);
        p.box(dark,1.535,2.068,side*1.332,.27,.063,.062);
        p.box(dark,2.614,2.481,side*1.481,.069,.063,.384);
        p.box(dark,2.614,2.416,side*1.649,.129,.376,.195);
        for(const x of [-2.832,-1.22,.234]){
          p.box(strap,x,2.271,side*1.25,.092,.842,.044,side*.622);
          p.box(strap,x,2.878,side*1.292,.092,.684,.045,-side*.639);
          p.box(strap,x,3.151,side*.539,.092,.036,1.078);
        }
        p.box(trim,-1.228,1.728,side*1.465,3.767,.147,.052);
      }
    }else{
      mountStart=p.vertexCount;
      p.hull(paint,[[-1.94,1.07,1.63,2.57],[.48,1.3,1.69,2.68],[1.85,.78,1.85,2.23]]);
      p.tube(deck,3.54,2.16,0,.12,tracked?5.2:2.72,'x');
      p.tube(dark,-.46,2.73,-.2,.48,.17);
      p.tube(paint,-.46,2.838,-.2,.422,.091);
      p.tube(paint,1.88,2.16,0,.254,.86,'x',.181);
      if(tracked){
        p.tube('#393c32',6.065,2.16,0,.158,.204,'x');
        p.tube('#171b19',6.175,2.16,0,.111,.022,'x');
        p.tube('#343927',-.47,2.909,-.2,.288,.058);
        for(const z of [-.41,.014])p.box(dark,-.48,2.961,z,.234,.055,.062);
        p.box('#303831',-.57,3.004,-.2,.071,.054,.468);
      }
      for(const x of tracked?[2.52,4.15,5.88]:[2.52,3.57,4.76])p.tube('#35372e',x,2.16,0,.144,.174,'x');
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
  const mount=mountStart===undefined?undefined:movingMount(hull.geometry,mountStart);
  return {group,rotor,hull,walkers,mount};
}
