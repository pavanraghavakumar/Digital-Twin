import { Vector3 } from 'three';

// Static architectural finishes in local east, north, up metres. Build them
// once and reuse the existing box batch, actor transform and picking key.
interface Finish {at:Vector3;size:Vector3;color:string;fine:boolean}
const slate='#435456', sage='#657460', light='#c0cbbe', paint='#f4efd7', yellow='#edb638';
const sides=[-1,1];
export const siteTrim=new Map<string,Finish[]>();
function finish(keys:string[],build:(box:(
  x:number,y:number,z:number,w:number,d:number,h:number,color:string,fine?:boolean
)=>void)=>void){
  const parts:Finish[]=[];
  build((x,y,z,w,d,h,color,fine=false)=>{
    parts.push({at:new Vector3(x,z+h/2,-y),size:new Vector3(w,h,d),color,fine});
  });
  for(const key of keys)siteTrim.set(key,parts);
}

// Cloud Field. Keep the open ends of the runway free of fences and posts.
finish(['airfield'],box=>{
  for(const s of sides){
    for(const [a,b] of [[-41,-22.5],[1,38]] as const){
      for(const z of [.42,1.37])box(72*s,(a+b)/2,z,.11,b-a,.13,slate);
      const n=Math.ceil((b-a)/4);
      for(let i=0;i<=n;i++)box(72*s,a+(b-a)*i/n,-.05,.22,.22,1.73,slate);
    }
  }
  // Open service entrance with contrasting curbs.
  box(0,-42,-.09,139,2.55,.09,'#858e7a');
  box(-55,-19.5,-.07,40,4.6,.08,'#747f7b');
  box(-36.5,-31.9,-.07,3,20.2,.08,'#747f7b');
  for(const s of sides){
    const y=-19.5+s*2.49;
    box(-67,y,-.07,8.2,.42,.28,slate);
    for(let i=-3;i<=3;i++)box(-67+i*1.16,y,.21,.58,.43,.04,paint);
    box(-70,y,.21,.52,.52,2.06,sage);
    box(-70,y,2.27,.55,.55,.26,yellow);
  }
});

finish(['runway'],box=>{
  for(const s of sides){
    box(0,s*4.48,.021,124,.16,.026,paint);
    for(const t of sides){
      for(let i=1;i<=3;i++)box(s*58.3,t*i*1.08,.021,5.4,.46,.026,paint);
      box(s*46,t*2.74,.021,6.2,.9,.026,paint);
      for(let i=0;i<=2;i++)box(s*36,t*(1.6+i*.82),.021,3.6,.3,.026,paint,true);
    }
  }
});

finish(['apron'],box=>{
  box(0,-6,.021,116,.22,.021,yellow);
  for(const x of [-47,-29,-11,19,46]){
    box(x,1,.021,.22,14,.026,yellow);
    box(x,5.2,.021,5,.18,.026,yellow);
    for(const s of sides){
      box(x+7.1*s,3.5,.021,.16,11,.021,paint);
      box(x+5.64*s,-2,.021,3.08,.16,.021,paint);
    }
  }
  for(let i=-5;i<=5;i++)box(i*10.7,0,.02,.048,24.8,.012,'#798e88',true);
});

// Blue Quay. The hardstanding is 0.81 m above the package waterline.
finish(['coast'],box=>{
  for(const [a,b] of [[-74,-18],[-8,20],[30,46],[56,74]] as const){
    box((a+b)/2,-24.22,-.36,b-a,.58,1.22,slate);
    const count=Math.floor((b-a)/3.1);
    for(let i=0;i<count;i++){
      const x=a+(i+.5)*(b-a)/count;
      box(x,-24.22,.86,1.46,.61,.043,yellow);
      box(x,-23.91,-.28,.55,.49,.98,'#273e45',true);
    }
  }
  for(const u of [-18,20,56]){
    box(u,-42,.8,14,9,.032,'#848e87');
    for(const s of sides)box(u+s*6.4,-42,.832,.19,8,.031,paint);
    for(let i=-1;i<=1;i++)box(u+3.2*i,-42,.832,.14,8,.031,paint);
    box(u,-45.95,.832,13,.19,.031,yellow);
  }
  for(const s of sides){
    box(0,-32+s*2.78,.891,149,.15,.026,paint);
    box(s*73,-42,1.82,.13,12,.12,sage);
    for(let i=-2;i<=2;i++)box(s*73,-42+i*3,.81,.21,.21,1.4,slate);
  }
});

finish(['pier','dry-dock'],box=>{
  for(const s of sides){
    box(3*s,0,.8,.17,21.8,.037,yellow);
    for(let i=-3;i<=3;i++)box(4*s,i*3,-.27,.32,1.24,1.05,slate);
    for(const y of [-9,0,9])box(3.6*s,y,1.13,.65,.65,.085,light,true);
  }
});

finish(['hangar','warehouse'],box=>{
  for(let i=-4;i<=4;i++)box(i*1.94,0,6.46,.135,12.72,.075,light);
  for(const s of sides){
    box(s*7.52,-6.03,1.11,1.52,.21,2.84,sage);
    box(s*7.52,-6.16,2.6,1.18,.08,.67,slate);
    box(s*5.06,-6.18,.66,.26,.42,3.62,light);
    for(let i=-2;i<=2;i++)box(s*8.54,i*2.62,.79,.18,.24,5.18,slate,true);
  }
});

// Glass Yard. Flat service-bay markings keep the tour and gate travel clear.
finish(['terrain'],box=>{
  for(const s of sides){
    box(-46,-6+s*4.33,.002,57,.14,.022,paint);
    box(38,-6+s*4.33,.002,73,.14,.022,paint);
    for(const [a,b] of [[-30,-12],[0,33]] as const){
      box(s*72.5,(a+b)/2,1.28,.14,b-a,.14,slate);
      for(let i=a;i<=b;i+=3)box(s*72.5,i,-.03,.21,.21,1.67,sage);
    }
  }
  for(const x of [-63,-59])box(x,-6,.004,.31,7.88,.029,paint);
  box(19,-20,-.035,29,14,.047,'#848f82');
  for(let i=0;i<5;i++){
    box(7.5+i*5,-19,.012,.17,8,.025,paint);
    box(7.5+i*5,-23,.012,1.53,.17,.025,paint);
  }
});

finish(['workshop','store','garage'],box=>{
  for(const s of sides){
    box(s*3.68,-5.72,.02,.35,.28,3.92,slate);
    for(let j=0;j<4;j++)box(s*3.68,-5.87,.28+j*.84,.36,.08,.4,yellow);
  }
});
