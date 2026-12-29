import { camp, cargo } from './grounds';
import { amber, charcoal, Kit, light, steel, white } from './kit';
import { vehicle } from './transport';

// These are unnumbered background props. They share the landscape batches,
// never the site registry or the transport's report and playback clock.
const olive=0x576043,canvas=0x8a845e,deep=0x3a4635,concrete=0x929388,glass=0x263b42;
const sides=[-1,1];

function stand(k:Kit,w:number,d:number){
  k.box(0,0,w,d,.13,-.13,concrete);
  for(const s of sides){
    k.box(s*(w/2-.26),0,.11,d-.42,.018,0,light);
    k.box(0,s*(d/2-.25),w-.45,.1,.018,0,light);
  }
}

export function motorPool(k:Kit){
  stand(k,14.4,9.6);
  for(const x of [-5.03,-1.67,1.67,5.03]){
    k.box(x,-3.75,2.43,.25,.18,0,charcoal);
    k.box(x,-3.75,1.1,.26,.19,0,amber);
    k.shadow(x,-.48,3.85,7.7,.026);
    k.at(x,-.38,.03,Math.PI,()=>vehicle(k,x< -3?'shuttle':x>3?'van':'truck'));
  }
  for(const x of [-3.36,0,3.36])k.box(x,0,.11,7.74,.018,0,white);
  for(let i=-6;i<=6;i++)k.box(i,3.65,.26,1.08,.019,0,amber,-.57);
}

/** A small loading stand for sites that cannot take a full vehicle row. */
export function loadingStand(k:Kit){
  stand(k,9.6,7.65);
  for(const x of [-3,0,3]){
    k.shadow(x,0,3.41,7.38,.02);
    k.at(x,0,.03,Math.PI,()=>vehicle(k,x===0?'truck':'shuttle'));
    k.box(x,3.33,1.92,.17,.035,.02,amber);
  }
  for(const s of sides)k.box(s*1.5,0,.12,6.97,.018,0,white);
}

// Open corrugated barrel vault with exposed ribs, a recessed partition,
// overhead work lights, vehicle stands and a distinct heavy entrance frame.
export function serviceHangar(k:Kit,tone:number){
  stand(k,13.3,8.45);
  k.shadow(0,-.8,13.2,8.5,.02);
  k.box(0,-3.85,11.6,.24,2.36,0,deep);
  for(let i=0;i<6;i++)k.box(0,-3.85,11.4*Math.sqrt(1-((i+.4)/6)**2),.24,.42,2.32+i*.398,deep);
  const arch=(n:number)=>n*Math.PI/14;
  for(let i=0;i<14;i++){
    const a=arch(i),b=arch(i+1),ax=5.82*Math.cos(a),ay=2.34+2.4*Math.sin(a);
    const dx=5.82*Math.cos(b)-ax,dy=2.34+2.4*Math.sin(b)-ay;
    const x=ax+dx/2,y=ay+dy/2,angle=Math.atan2(dy,dx),w=Math.hypot(dx,dy);
    k.part('block',x,-.59,w+.09,7.18,.19,y-.095,tone,0,angle);
    for(const z of [-4,-2.32,-.55,1.17,2.93]){
      k.part('block',x,z,w+.08,.115,.27,y-.135,z>2?deep:0x767d69,0,angle);
    }
  }
  for(const s of sides){
    k.box(s*5.77,-.58,.22,6.82,2.4,0,deep);
    k.box(s*5.92,-.58,.12,6.9,.92,0,concrete);
    k.box(s*5.9,-.58,.1,5.88,.64,1.42,glass);
    for(let i=-3;i<=3;i++)k.box(s*5.98,i-.55,.13,.12,2.42,0,tone);
    k.box(s*4.61,2.77,2.26,.22,2.49,0,olive);
    for(let i=0;i<8;i++)k.box(s*4.61,2.92,2.1,.12,.052,.25+i*.29,deep);
    k.box(s*3.42,2.91,.19,.24,2.46,0,amber);
    k.box(s*3.72,3.07,.63,.18,.18,2.25,white);
    k.box(s*2.88,.27,.135,7.3,.018,.024,amber);
    k.at(s*1.66,-.18,.035,Math.PI,()=>vehicle(k,s<0?'truck':'shuttle'));
  }
  k.box(0,2.86,11.75,.23,.48,2.4,olive);
  k.box(0,3.01,2.72,.11,.35,2.47,charcoal);
  for(let i=-1;i<=1;i++)k.box(i*.6,3.08,.34,.06,.18,2.56,white);
  for(const z of [-2,0,2])k.box(0,z,3.43,.14,.1,4.43,white);
}

export function fieldTower(k:Kit){
  stand(k,4.6,4.6);
  k.shadow(0,0,4,4,.03);
  for(const s of sides){
    for(const t of sides){
      k.box(s*1.28,t*1.28,.24,.24,4.04,.02,deep);
      k.part('block',0,s*1.25,4.52,.13,.14,1.87,steel,0,t*.99);
      k.part('block',s*1.25,0,4.52,.13,.14,1.87,steel,Math.PI/2,t*.99);
    }
    k.box(0,s*1.72,3.68,.12,.16,4.84,steel);
  }
  k.box(0,0,3.87,3.87,.24,3.91,olive);
  k.box(0,0,2.76,2.76,.99,4.15,canvas);
  k.box(0,0,2.66,2.66,.9,5.14,glass);
  for(const x of [-1.31,0,1.31])for(const z of [-1.31,1.31])k.box(x,z,.12,.12,.92,5.14,olive);
  k.box(0,0,3.58,3.58,.18,6.03,deep);
  k.part('roof',0,0,3.6,3.6,.74,6.18,olive);
  k.post(1.34,-1.34,.083,1.83,6.18,steel);
  k.post(1.34,-1.34,.2,.15,7.97,amber);
}

export function fieldStation(k:Kit){
  stand(k,10.5,8.3);
  k.shadow(0,-.55,9.72,7.9,.025);
  for(const x of [-2.3,2.3]){
    k.box(x,-.89,4.41,4.85,2.03,.02,olive);
    k.box(x,-.89,4.63,5.12,.21,2.04,canvas);
    k.box(x,1.57,3.93,.13,.77,.98,glass);
    for(const i of [-1,0,1])k.box(x+i*1.46,1.66,.09,.09,.79,.98,steel);
    k.box(x,1.99,4.46,1.16,.13,1.91,deep);
    k.box(x,-1,1.44,1.93,.44,2.26,light);
    for(let i=0;i<5;i++)k.box(x,-1.68+i*.31,1.27,.13,.033,2.7,charcoal);
  }
  k.post(.2,2.64,.19,6.53,.03,steel);
  for(let i=0;i<3;i++)k.box(.2,2.64,1.75-.32*i,.12,.09,5.45+.46*i,deep);
  for(const s of sides)k.post(s*3.29,2.34,.12,1.93,.02,steel);
}

export function fieldStores(k:Kit){
  camp(k);
  for(const s of sides)for(const z of [-4.71,0,4.71]){
    k.box(s*4.84,z,.61,1.17,.83,0,deep);
    k.box(s*4.84,z,.67,1.22,.12,.81,canvas);
  }
}

export function supplyStack(k:Kit,variant:number){
  stand(k,10.8,6.1);
  for(const s of sides){
    for(const t of sides){
      const color=s===t?olive:((s+variant)%2===0?0x817354:0x435348);
      k.at(s*2.49,t*1.13,.03,0,()=>cargo(k,color));
      if(s===1&&t===-1&&variant!==1)k.at(s*2.49,t*1.13,1.85,0,()=>cargo(k,canvas));
      k.box(s*2.49,2.14*t,.96,.04,.45,.85,light);
    }
  }
}
