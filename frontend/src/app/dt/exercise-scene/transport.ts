import { amber, charcoal, Kit, light, navy, orange, steel, white } from './kit';
import { landscapes, type Landscape, type Site } from './locations';

const olive=0x566344,sage=0x8b936b,canvas=0xa6a171,forest=0x374638;
const rubber=0x172126,glass=0x193748,haze=0x8da0a2,deck=0x566c73;
const crosswise=Math.PI/2;

/** The roster shares just the box and drum batches, including the rotor blades,
 * helmets and wheels. Keep every silhouette inside its small selection ring. */
export function rosterModel(k:Kit,area:Landscape,p:Site,s:number) {
  const box=(x:number,z:number,w:number,d:number,h:number,y:number,color:number,yaw=0)=>
    k.box(x*s,z*s,w*s,d*s,h*s,y*s,color,yaw);
  const post=(x:number,z:number,w:number,h:number,y:number,color:number)=>
    k.post(x*s,z*s,w*s,h*s,y*s,color);
  const sea=area==='REEF'||area==='ISLAND'||area==='DOCK';
  if(p.resource==='team'){
    const uniform=sea?navy:olive,vest=sea?orange:canvas;
    for(const [x,z,skin] of [[-.31,.18,0x986343],[.31,.16,0xd89969],[0,-.32,0xc38457]] as const){
      k.at(x*s,z*s,0,-x,()=>{
        for(const side of [-1,1]){
          box(side*.08,.02,.12,.18,.12,0,rubber);
          box(side*.08,0,.11,.13,.31,.11,uniform);
          box(side*.17,.01,.09,.14,.31,.41,uniform);
          box(side*.17,.04,.08,.09,.09,.33,skin);
        }
        box(0,0,.26,.19,.35,.37,uniform);
        box(0,.02,.27,.18,.21,.48,vest);
        box(0,-.12,.23,.1,.25,.42,sea?deck:forest);
        post(0,.02,.17,.18,.71,skin);
        post(0,0,.25,.06,.84,sea?light:sage);
        post(0,0,.21,.07,.9,sea?white:olive);
      });
    }
    return .97*s;
  }
  if(p.resource==='waypoint'){
    post(0,0,.61,.12,0,charcoal);
    post(0,0,.08,1.31,.1,steel);
    box(.25,0,.5,.06,.36,1.05,amber);
    box(.13,0,.09,.07,.36,1.05,white);
    return 1.41*s;
  }
  if(sea){
    box(0,.12,.55,1.12,.37,-.18,deck);
    k.part('drum',0,-.43*s,.55*s,.65*s,.37*s,-.18*s,deck);
    box(0,.06,.48,1.17,.05,.19,light);
    box(0,-.13,.36,.44,.19,.23,glass);
    box(0,-.12,.42,.51,.07,.41,haze);
    for(const side of [-1,1])box(side*.25,.15,.07,.97,.08,.23,rubber);
    box(0,.41,.31,.22,.12,.24,canvas);
    return .49*s;
  }
  if(area==='LIFT'){
    box(0,-.2,.36,.81,.29,.11,olive);
    box(0,-.5,.37,.24,.2,.19,glass);
    box(0,.39,.09,.71,.1,.23,forest);
    box(0,.61,.36,.11,.04,.28,sage);
    box(0,.67,.05,.14,.19,.27,olive);
    for(const side of [-1,1])box(side*.15,-.14,.05,.7,.11,0,charcoal);
    post(0,-.06,.1,.18,.38,charcoal);
    for(const yaw of [.47,.47+crosswise])box(0,-.06,1.47,.07,.05,.56,rubber,yaw);
    return .61*s;
  }
  const cover=area==='DEPOT'?light:area==='FLOOD'?sage:canvas;
  box(0,0,.59,1.29,.16,.11,forest);
  box(0,-.42,.62,.42,.15,.26,olive);
  box(0,-.41,.6,.38,.13,.41,glass);
  box(0,-.41,.62,.41,.06,.54,sage);
  box(0,.25,.61,.82,.38,.26,cover);
  for(const z of [-.43,.14,.46]){
    k.part('drum',0,z*s,.28*s,.28*s,.74*s,-.23*s,rubber,0,crosswise);
    if(z>0)box(0,z,.63,.07,.38,.27,olive);
  }
  return .65*s;
}

// Kit.part places an unrotated shape by its bottom. Place turned cylinders by
// their axle centre instead, so a longer wheel hub cannot lift its tyre.
function wheel(k:Kit,x:number,z:number,diameter:number,width:number,hub:number){
  const y=diameter/2;
  k.part('drum',x,z,diameter,diameter,width,y-width/2,rubber,0,crosswise);
  k.part('drum',x+(x<0?-1:1)*width/2,z,diameter*.53,diameter*.53,.08,y-.04,hub,0,crosswise);
}

function barrel(k:Kit,x:number,z:number,y:number,w:number,h:number,length:number,color:number){
  k.part('drum',x,z,h,w,length,y-length/2,color,crosswise,crosswise);
}

function waterTank(k:Kit,field:boolean){
  const straps=field?forest:orange;
  barrel(k,0,1.01,1.76,2.28,1.85,3.91,field?sage:light);
  for(const z of [-.65,1.01,2.67])barrel(k,0,z,1.76,2.35,1.92,.14,straps);
  k.post(0,1.01,.7,.15,2.69,charcoal);
  for(const side of [-1,1]){
    k.box(side*1.14,1.02,.26,3.96,.43,1.06,straps);
    k.box(side*1.26,1.02,.06,3.81,.14,1.21,white);
    barrel(k,side*1.14,1.02,1.61,.17,.17,3.85,charcoal);
  }
  for(const x of [-.83,-.31])k.post(x,3.03,.09,1.69,.87,steel);
  for(let i=0;i<5;i++)k.box(-.57,3.03,.54,.08,.08,1.08+i*.32,steel);
}

function workshopBody(k:Kit){
  k.box(0,1.02,2.51,3.93,.61,.87,olive);
  k.box(0,1.02,2.44,3.88,1.06,1.46,canvas);
  k.box(0,1.02,1.17,3.88,.1,2.52,canvas);
  for(const side of [-1,1]){
    k.part('block',side*.61,1.02,1.29,3.95,.19,2.46,canvas,0,-side*.19);
    for(const z of [-.68,.46,1.63,2.77]){
      k.box(side*1.22,z,.11,.12,1.46,1.02,forest);
      k.part('block',side*.61,z,1.34,.12,.07,2.65,forest,0,-side*.19);
    }
  }
  k.box(0,2.98,1.83,.1,1.04,1.44,olive);
  barrel(k,.35,3.08,1.72,1.07,1.07,.3,rubber);
  barrel(k,.35,3.24,1.72,.56,.56,.08,sage);
}

function storesBody(k:Kit){
  k.box(0,1.01,2.55,3.91,1.69,.9,light);
  k.box(0,1.01,2.63,3.96,.19,1.53,olive);
  for(const side of [-1,1]){
    k.box(side*.63,2.98,1.19,.07,1.49,1.01,haze);
    k.box(side*.25,3.05,.1,.1,1.38,1.06,charcoal);
  }
  k.box(0,-.27,1.74,1.13,.29,2.59,haze);
  for(const x of [-.4,.4])k.post(x,-.27,.59,.07,2.88,charcoal);
}

function utilityBed(k:Kit){
  k.box(0,.99,2.11,2.1,.23,.83,forest);
  for(const x of [-.99,.99]){
    k.box(x,.99,.14,2.15,.56,1.05,olive);
    k.box(x,.99,.16,2.16,.11,1.33,amber);
  }
  k.box(0,1.99,2.08,.14,.54,1.05,olive);
  k.box(0,.97,1.36,1.39,.74,1.05,steel);
  for(const x of [-.76,.76])barrel(k,x,.93,1.52,.31,.31,1.42,orange);
  for(const z of [.21,1.68]){
    for(const x of [-.81,.81])k.post(x,z,.11,.93,1.02,forest);
    k.box(0,z,1.72,.13,.13,1.91,forest);
  }
}

export function vehicle(k:Kit,type:'shuttle'|'rescue'|'tanker'|'fieldTanker'|'van'|'truck'){
  const short=type==='shuttle'||type==='rescue',service=type==='tanker';
  const width=short?2.07:2.51,length=short?4.16:6.12;
  const front=-length/2,cab=front+1.06,body=service?0xb8482c:olive;
  const tyre=short ? .82 : 1.02;
  k.box(0,0,width*.85,length,.43,.49,charcoal);
  k.box(0,cab,width,1.98,.79,.87,body);
  k.box(0,cab+.1,width-.12,1.57,.65,1.63,glass);
  k.box(0,cab+.07,width+.05,1.76,.14,2.27,body);
  k.box(0,cab-.68,.1,.11,.67,1.62,body);
  k.box(0,front+.07,1.14,.11,.47,1.04,rubber);
  for(const h of [1.12,1.27,1.43])k.box(0,front,.98,.08,.06,h,steel);
  k.box(0,front,width+.09,.25,.27,.63,forest);
  k.box(0,-front,width,.15,.2,.7,charcoal);
  for(const side of [-1,1]){
    const edge=side*width/2;
    k.box(edge*.76,front,.38,.14,.24,1.06,white);
    k.box(edge*.76,-front,.29,.18,.14,.78,orange);
    k.box(edge*.93,cab-.64,.11,.16,.65,1.63,body);
    k.box(edge*.93,cab+.81,.11,.18,.65,1.63,body);
    k.box(edge*1.04,cab-.5,.24,.16,.33,1.86,charcoal);
    k.box(edge*.92,cab+.57,.36,.44,.13,.64,steel);
    for(const z of short?[cab,1.27]:[cab,.87,2.28])wheel(k,edge*.92,z,tyre,.39,body);
  }
  if(service||type==='rescue'){
    k.box(0,cab,1.26,.27,.09,2.41,charcoal);
    for(const x of [-.46,.46])k.box(x,cab,.31,.24,.17,2.48,amber);
  }else k.post(0,cab,.73,.11,2.4,forest);
  switch(type){
    case 'rescue':utilityBed(k);return 2.66;
    case 'tanker':case 'fieldTanker':waterTank(k,type==='fieldTanker');return 2.85;
    case 'van':storesBody(k);return 2.95;
    case 'shuttle':
      k.box(0,.97,2.06,2.19,.86,.86,olive);
      k.box(0,1.02,1.98,2.07,.59,1.71,glass);
      k.box(0,1.02,2.1,2.15,.17,2.28,sage);
      for(const z of [.07,.73,1.39,2.02])k.box(0,z,2.04,.12,.66,1.68,olive);
      for(const x of [-.82,.82])k.box(x,.99,.11,1.95,.13,2.45,forest);
      return 2.59;
    case 'truck':workshopBody(k);return 2.86;
  }
}

function rotorcraft(k:Kit){
  // A broad transport cabin, stepped cockpit, twin roof fairings and a tapered boom.
  barrel(k,0,-.84,1.38,2.12,1.89,3.41,olive);
  k.part('rock',0,-2.3,2.36,2.64,1.84,.36,olive);
  k.part('rock',0,-2.44,2.33,2.39,1.26,.95,glass);
  k.part('block',0,-3.09,.11,.1,1.01,1.23,olive,crosswise,.73);
  k.part('canopy',0,2.5,1.67,1.86,3.71,-.41,olive,crosswise,crosswise);
  barrel(k,0,2.51,1.56,.42,.44,3.64,forest);
  barrel(k,0,3.85,1.56,.46,.48,.16,amber);
  k.part('block',0,4.05,.64,.16,1.69,1.25,olive,crosswise,.41);
  k.box(0,3.37,2.29,.55,.13,1.68,sage);
  for(const side of [-1,1]){
    k.box(side*.97,-.83,.12,2.46,1.04,.86,forest);
    for(const z of [-1.65,-.84,-.03])k.box(side*1.03,z,.1,.6,.5,1.42,glass);
    k.box(side*1.06,-.81,.14,1.46,.11,.8,sage);
    barrel(k,side*.51,-.47,2.18,.75,.72,2.18,sage);
    barrel(k,side*.51,-1.56,2.16,.53,.49,.14,rubber);
    barrel(k,side*.51,.73,2.21,.5,.44,.47,charcoal);
    k.part('block',side*1.01,.1,.14,.17,.95,.18,steel,0,side*.42);
    wheel(k,side*1.18,.1,.6,.22,steel);
    wheel(k,side*.17,-2.22,.47,.18,steel);
    k.box(side*1.09,3.37,.14,.59,.14,1.68,amber);
  }
  k.post(0,-2.22,.19,.57,.19,steel);
  k.part('drum',.13,4.08,.25,.25,.45,2.09,charcoal,0,crosswise);
  for(const angle of [.41,.41+crosswise])
    k.part('block',.34,4.08,1.45,.07,.12,2.25,rubber,crosswise,angle);
  k.post(0,-.54,.48,.54,2.25,forest);
  k.post(0,-.54,.19,.64,2.74,steel);
  k.post(0,-.54,.55,.16,3.28,charcoal);
  for(let blade=0;blade<4;blade++)k.at(0,-.54,3.29,.38+blade*crosswise,()=>{
    k.box(.41,0,.62,.13,.13,0,steel);
    k.box(2.34,0,3.5,.22,.09,.03,rubber);
    k.box(4.12,0,.3,.23,.09,.02,amber);
  });
  return 3.44;
}

function aeroplane(k:Kit){
  barrel(k,0,-.51,1.36,1.91,1.79,5.98,haze);
  k.part('rock',0,-3.25,2.13,2.92,1.84,.41,haze);
  k.part('rock',0,-3.37,1.94,2.31,1.16,1.1,glass);
  k.part('canopy',0,3.45,1.66,1.9,2.29,.3,haze,crosswise,crosswise);
  k.part('block',0,3.8,1.07,.22,1.99,1.38,deck,crosswise,.43);
  k.box(0,3.8,4.45,.82,.16,2.38,haze);
  k.box(0,-.6,5.88,1.93,.28,2,deck);
  for(const side of [-1,1]){
    k.box(side*4.08,-.4,2.88,1.49,.21,2.03,haze,-side*.12);
    k.box(side*5.44,-.23,.26,1.45,.24,2.02,deck,-side*.12);
    k.box(side*5.13,-.27,.15,1.45,.03,2.23,amber,-side*.12);
    for(let j=0;j<5;j++)k.box(side*.94,-2.7+j*.67,.07,.29,.29,1.44,glass);
    k.box(side*.91,1.37,.06,.75,.9,.91,deck);
    barrel(k,side*2.14,-.97,1.72,.87,.84,2.47,haze);
    barrel(k,side*2.14,-2.25,1.72,.76,.74,.19,deck);
    barrel(k,side*2.14,-2.4,1.72,.4,.4,.35,light);
    for(const a of [.28,.28+crosswise])
      k.part('block',side*2.14,-2.4,2.53,.13,.13,1.65,rubber,0,a);
    k.post(side*.74,.52,.16,.74,.25,charcoal);
    wheel(k,side*.77,.52,.64,.24,steel);
  }
  k.post(0,-2.97,.18,.65,.21,steel);
  wheel(k,0,-2.97,.47,.24,steel);
  return 3.52;
}

function vessel(k:Kit,type:'ferry'|'launch'|'skiff'){
  const ferry=type==='ferry',skiff=type==='skiff';
  const w=ferry?4.05:skiff?2.51:2.76,d=ferry?9.4:6.74;
  const top=ferry ? .97 : skiff ? .53 : .76;
  // The forward oval meets the full-width transom along its centreline.
  const hull=(width:number,y:number,h:number,color:number)=>{
    k.box(0,d/8,width,d*.75,h,y,color);
    k.part('drum',0,-d/4,width,d/2,h,y,color);
  };
  hull(w*.87,-.35,.51,rubber);
  hull(w,.1,top-.23,skiff?forest:deck);
  hull(w+.07,top-.15,.14,rubber);
  hull(w*.95,top-.02,.1,skiff?sage:light);
  const cabinZ=-d*.13,cabinW=w*(skiff ? .56 : .74),cabinD=d*(skiff ? .23 : .32);
  const windows=top+(skiff ? .39 : .71),roof=windows+(skiff ? .37 : .59);
  k.box(0,cabinZ,cabinW,cabinD,windows-top,top,ferry?light:haze);
  k.box(0,cabinZ,cabinW*.97,cabinD*.95,roof-windows,windows,glass);
  k.box(0,cabinZ,cabinW+.2,cabinD+.2,.15,roof,skiff?olive:deck);
  for(const side of [-1,1]){
    for(const f of [-.46,0,.46])k.box(side*cabinW*.48,cabinZ+cabinD*f,.11,.13,roof-windows,windows,haze);
    k.box(side*cabinW*.17,cabinZ-cabinD*.48,.08,.08,roof-windows,windows,light);
    if(skiff){
      barrel(k,side*w*.47,d*.12,top,.37,.38,d*.74,rubber);
      k.box(side*.53,1.75,.73,1.41,.44,top+.06,canvas);
    }else{
      for(const f of [-.25,-.08,.11,.3,.47])k.post(side*w*.44,d*f,.09,.45,top+.05,steel);
      k.box(side*w*.44,d*.11,.09,d*.74,.09,top+.47,light);
      for(const f of [-.2,.05,.33])k.post(side*w*.5,d*f,.23,.6,top-.47,rubber);
      if(ferry){
        k.box(side*.85,2.32,1.52,3.47,.99,top+.07,side<0?steel:canvas);
        for(const offset of [-1.26,1.26])k.box(side*.85,2.32+offset,1.55,.13,1.01,top+.07,deck);
      }else{
        for(const f of [.16,.31,.46])k.box(side*.57,d*f,.96,.32,.37,top+.07,haze);
      }
    }
  }
  k.post(0,-d*.38,.24,.24,top+.06,charcoal);
  const mast=skiff ? .74 : 1.44;
  k.post(0,cabinZ,.12,mast,roof+.14,steel);
  k.box(.27,cabinZ,.54,.09,.25,roof+mast-.17,amber);
  return roof+mast+.15;
}

export function transportModel(k:Kit,area:Landscape){
  const type=landscapes[area].asset;
  switch(type){
    case 'helicopter':return rotorcraft(k);
    case 'aircraft':return aeroplane(k);
    case 'ferry':case 'launch':case 'skiff':return vessel(k,type);
    default:return vehicle(k,type);
  }
}
