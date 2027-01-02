import * as T from 'three';
import { amber, charcoal, Kit, Materials, navy, orange, steel, white } from './kit';
import { vehicle } from './transport';
import { briefing } from './briefing';
import type { ActivityKind } from '../run-playback/activity-kind';

const olive=0x617052,webbing=0x394535,sand=0xb19d6f,dark=0x14232d,teal=0x44e9ce,blue=0x60c7ef;
const clamp=(n:number)=>Math.max(0,Math.min(1,n));
const ease=(p:number,from:number,to:number)=>T.MathUtils.smoothstep(p,from,to);
type Frame=(p:number,active:boolean,finished:boolean,reduced:boolean)=>void;

/** Local task illustration. All motion is a pure sample of the supplied clock.
 * No extra timers, changes to roster assets, or invented intermediate outcomes.
 * Fits the free apron of the site and the station diagram at half scale. */
export function taskModel(palette:Materials,kind:ActivityKind,staff=2,label=''){
  const root=new T.Group(),frames:Frame[]=[];
  root.name='task-'+kind;
  const base=new Kit(palette);
  const part=(name:string,x:number,y:number,z:number,build:(k:Kit)=>void)=>{
    const kit=new Kit(palette);
    build(kit);
    const group=kit.finish();
    group.name=name;group.position.set(x,y,z);
    root.add(group);
    return group;
  };
  const pair=kind==='transfer'||kind==='brief';
  const operators=kind==='progress'||kind==='travel'?0:Math.min(pair?2:1,Math.max(0,Math.floor(staff)));
  if(kind!=='brief')for(let i=0;i<operators;i++){
    const side=i===0?-1:1;
    const x=side*(kind==='transfer'?1.77:kind==='service'?1.38:kind==='prepare'?1.59:1.95);
    const arm=operator(base,part,x,side);
    frames.push((p,active,finished,reduced)=>{
      const reach=kind==='transfer'?Math.sin(Math.PI*ease(p,i===0?0:.60,i===0?.40:1)):
        (1-Math.cos(p*Math.PI*6))*.5;
      arm.rotation.z=-side*(active&&!reduced?.55+reach*.72:finished?.38:.12);
    });
  }

  if(kind==='travel'){
    // This vehicle is illustrative and has no relationship to a roster position.
    const truck=part('transport',0,0,0,k=>vehicle(k,'truck'));
    truck.scale.setScalar(.37);truck.rotation.y=-Math.PI/2;
    frames.push((p,_,__,reduced)=>{truck.position.x=5.32*((reduced&&p<1?0:p)-.5);});
  }else if(kind==='progress'){
    // The package supplies no clear action. Keep an honest progress instrument.
    base.box(0,0,4.8,.74,.26,0,charcoal);
    base.box(0,0,4.35,.21,1.09,.26,navy);
    for(let i=0;i<10;i++){
      const x=(i-4.5)*.41;
      base.box(x,.13,.32,.06,.68,.46,steel);
      const segment=part('progress-segment',x,.46,.18,k=>k.box(0,0,.32,.04,.68,0,teal));
      frames.push(p=>{segment.visible=p>i/10;segment.scale.y=clamp(10*p-i);});
    }
  }else if(kind==='prepare'){
    bench(base,2.38);
    // Stow three separate packs and close the latch cover.
    base.box(0,0,2.19,.91,.18,.87,webbing);
    for(const s of [-1,1]){
      base.box(s*1.04,0,.1,.91,.47,1,olive);
      base.box(0,s*.41,2.16,.08,.32,1,olive);
      base.box(s*.78,.47,.13,.05,.28,1.09,steel);
    }
    const lid=part('case-cover',0,1.49,-.44,k=>{
      k.box(0,.44,2.21,.93,.095,0,webbing);
      for(const x of [-.79,0,.79])k.box(x,.44,.1,.85,.05,.095,olive);
    });
    for(let i=0;i<3;i++){
      const pack=part('supply-pack',(1-i)*.63,1.05,.05,k=>{
        k.box(0,0,.57,.54,.33,0,i===1?orange:sand);
        k.box(0,0,.1,.56,.36,0,white);
      });
      frames.push((p,active,finished,reduced)=>{
        const f=ease(p,i*.23,i*.23+.22);
        pack.visible=f>0;
        pack.position.y=1.05+(reduced?0:.39*(1-f));
        pack.scale.setScalar(.6+.4*f);
      });
    }
    frames.push((p,_,finished,reduced)=>{lid.rotation.x=-1.33*(1-(reduced?Number(finished):ease(p,.73,1)));});
  }else if(kind==='inspect'){
    bench(base,3.02);
    // A test head sweeps across a row of instruments on a fixed rail.
    for(let i=-1;i<=1;i++){
      const x=i*.82;
      base.box(x,0,.67,.6,.54,.87,olive);
      base.box(x,.31,.5,.04,.26,1.06,dark);
      for(let j=0;j<3;j++)base.box(x-.15+j*.15,.34,.055,.04,.11,1.11,white);
      base.post(x,0,.26,.09,1.41,steel);
    }
    for(const x of [-1.34,1.34])base.post(x,-.32,.09,.98,.87,steel);
    base.box(0,-.32,2.79,.1,.1,1.84,charcoal);
    const reader=part('inspection-head',0,1.63,0,k=>{
      k.box(0,0,.28,.82,.23,0,amber);
      k.box(0,.39,.34,.13,.7,-.63,charcoal);
      k.box(0,.47,.13,.06,.58,-.55,teal);
    });
    frames.push((p,_,__,reduced)=>{reader.position.x=2.44*((reduced?Math.floor(p*3)/3:p)-.5);});
  }else if(kind==='service'){
    bench(base,2.01);
    base.box(0,-.12,1.82,.72,.79,.87,olive);
    for(let i=-3;i<=3;i++)base.box(i*.21,-.11,.07,.66,.07,1.66,steel);
    base.part('drum',-.28,.31,.66,.66,.14,1.18,dark,Math.PI/2,Math.PI/2);
    for(let i=0;i<4;i++)base.box(.54,.26,.44,.1,.05,1.05+i*.13,webbing);
    const wrench=part('service-wrench',-.28,1.25,.46,k=>{
      k.box(0,0,.094,.1,.7,.02,steel);
      k.box(0,0,.16,.12,.29,.50,amber);
      k.part('drum',0,0,.24,.24,.12,-.06,white,Math.PI/2,Math.PI/2);
    });
    frames.push((p,active,_,reduced)=>{wrench.rotation.z=active&&!reduced?.58+.78*Math.sin(p*8*Math.PI):1.16;});
  }else if(kind==='transfer'){
    // Slide the case along the roller bed. Keep its base in contact with the
    // rollers, including while it is beyond the reach of either operator.
    bench(base,2.89);
    for(const z of [-.435,.435])base.box(0,z,2.87,.08,.12,.87,charcoal);
    for(let i=-8;i<=8;i++)base.part('drum',i*.165,0,.138,.138,.8,.542,steel,Math.PI/2,Math.PI/2);
    const item=part('handover-case',0,1.011,0,k=>{
      k.box(0,0,.98,.7,.52,0,olive);
      k.box(0,0,1,.72,.09,.49,webbing);
      for(const x of [-.33,.33])k.box(x,0,.072,.74,.6,0,sand);
      k.box(0,.36,.3,.05,.12,.29,white);
      k.box(0,0,.38,.12,.1,.61,charcoal);
    });
    frames.push((p,_,finished,reduced)=>{
      const u=reduced?Number(finished):ease(p,.05,.95);
      item.position.x=(u-.5)*1.8;
    });
  }else if(kind==='brief'){
    frames.push(briefing(palette,root,base,operators,label));
  }else{
    // Changes to these schematic documents are visual cues only. No records
    // are created or signed by a replay.
    bench(base,3.04);
    if(kind==='review'){
      for(const side of [-1,1]){
        const x=.73*side;
        display(base,x,1.36);
        for(let j=0;j<4;j++)base.box(x,0,j%2?.8:1,.035,.065,1.14+j*.24,white);
        const highlight=part('record-match',x,0,.07,k=>{
          k.box(0,0,1.07,.06,.115,0,teal);
          k.box(side*.5,0,.11,.08,.18,-.032,amber);
        });
        frames.push((p,_,__,reduced)=>{
          highlight.position.y=1.85-.24*(reduced?Math.floor(3*p):3*p);
        });
      }
    }else{
      display(base,0,2.23);
      for(let i=0;i<4;i++){
        const line=part('report-line',-.91,1.88-i*.24,.01,k=>{
          const width=i===3?.83:i===0?1.23:1.79;
          k.box(width/2,0,width,.05,.081,0,i===0?teal:white);
        });
        frames.push(p=>{line.scale.x=Math.max(.001,clamp(4*p-i));line.visible=p>i/4;});
      }
      base.box(0,.31,1.51,.34,.06,.87,dark);
      for(let j=-4;j<=4;j++)base.box(j*.15,.31,.092,.27,.03,.93,steel);
    }
  }
  // A small work light shows whether the displayed interval has started or
  // finished. Never infer completion from the progress fraction alone.
  if(kind!=='travel' && kind!=='progress'){
    const light=part('work-light',0,.724,.53,k=>k.box(0,0,.98,.04,.09,0,teal));
    const working=part('working',0,.724,.53,k=>k.box(0,0,.98,.04,.09,0,amber));
    frames.push((_,active,finished)=>{light.visible=finished;working.visible=active&&!finished;});
  }
  root.add(base.finish());
  const seek=(progress:number,active:boolean,finished:boolean,reduced:boolean)=>{
    const p=finished?1:Number.isFinite(progress)?Math.min(.999,clamp(progress)):0;
    for(const apply of frames)apply(p,active,finished,reduced);
  };
  seek(0,false,false,false);
  return {root,operators,seek};
}

function bench(k:Kit,width:number){
  k.box(0,0,width,1,.17,.7,navy);
  k.box(0,0,width,.94,.04,.83,steel);
  for(const x of [-1,1])for(const z of [-1,1])
    k.box(x*(width/2-.14),z*.37,.14,.14,.7,0,charcoal);
}

function display(k:Kit,x:number,width:number){
  k.box(x,-.18,width,.23,1.34,.87,charcoal);
  k.box(x,-.05,width-.13,.065,1.16,.96,navy);
  k.box(x,-.04,width*.67,.08,.035,2.12,blue);
}

function operator(k:Kit,part:(name:string,x:number,y:number,z:number,build:(k:Kit)=>void)=>T.Group,x:number,side:number){
  // Face inward, on opposite ends of the workbench.
  k.at(x,.035,0,-side*1.19,()=>{
    for(const s of [-1,1]){
      k.box(s*.138,.046,.202,.32,.16,0,dark);
      k.box(s*.138,0,.195,.226,.64,.15,olive);
      k.box(s*.138,.117,.164,.06,.16,.39,webbing);
    }
    k.box(0,0,.52,.34,.67,.77,olive);
    k.box(0,0,.56,.4,.41,.96,webbing);
    k.box(0,.205,.33,.065,.19,1.14,sand);
    k.post(0,0,.31,.315,1.435,0xa8754d);
    k.post(0,0,.436,.178,1.68,olive);
    k.post(0,.032,.455,.062,1.68,webbing);
    k.box(0,.151,.28,.077,.091,1.578,dark);
    k.box(.29*side,0,.139,.185,.47,.9,olive);
    k.box(.29*side,0,.128,.149,.24,.68,webbing);
    k.box(0,-.238,.454,.19,.48,.915,olive);
  });
  return part('operator-arm',x,1.34,.342,k=>{
    k.box(0,0,.192,.19,.36,-.33,olive);
    k.box(-side*.1,0,.31,.17,.146,-.43,sand);
    k.box(-side*.27,0,.142,.158,.155,-.417,webbing);
  });
}
