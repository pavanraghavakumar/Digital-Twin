import { Color } from 'three';
import { type SoldierParts, type Section } from './soldier-parts';

const skins=['#b98162','#926244','#c18a65','#8f593c','#b27756','#cf9677'];
const rubber='#282922',edge='#484938';

// Pigment follows the contours of the moving head. Smooth the edges over
// a screen pixel so eyelids and facial hair recede cleanly in a wide shot.
export const facePigment=`
  float feather=max(.32,length(fwidth(modelPoint))*340.);
  if(skin>.5 && modelPoint.x>.055){
    vec2 uv=vec2(abs(modelPoint.z),modelPoint.y)*1000.+vec2(0.,1530.);
    vec3 tone=diffuseColor.rgb;
    float pores=fleck(floor(modelPoint*1400.))-.5;
    float fine=1.-smoothstep(.35,1.8,feather);
    float sideFace=smoothstep(.055,.082,modelPoint.x);
    float hairline=1594.+.4*uv.x+5.*sin(uv.x*.14);
    float beard=1.-smoothstep(hairline-9.,hairline+8.,uv.y+pores*4.);
    beard=max(beard,(1.-smoothstep(2.,9.,abs(uv.y-1599.+uv.x*.21)))*(1.-smoothstep(16.,25.,uv.x)));
    tone*=1.+.105*pores*fine;
    tone=mix(tone,tone*vec3(.40,.46,.52),beard*(.66+.55*pores*fine));
    float wing=length((uv-vec2(10.,1610.))*vec2(.56,1.1));
    tone*=.99-.82*(1.-smoothstep(.8,2.6+feather,wing));
    float lipHeight=1587.-uv.x*.083+sin(uv.x*.26)*.59;
    float lipWidth=1.-smoothstep(13.,24.+feather,uv.x);
    float lip=lipWidth*(1.-smoothstep(1.,6.+feather,abs(uv.y-lipHeight)));
    tone=mix(tone,tone*vec3(1.02,.60,.62),lip);
    tone*=1.-.78*lipWidth*(1.-smoothstep(.2,1.45+feather,abs(uv.y-lipHeight)));
    tone*=1.-.33*lipWidth*(1.-smoothstep(.4,4.+feather,abs(uv.y-1575.)));
    float u=(uv.x-33.)/14.;
    float lid=1646.+u*.9;
    float h=uv.y-lid;
    float fold=1.-smoothstep(.48,1.32,abs(u));
    float shadow=1.-smoothstep(3.,15.,abs(h+1.));
    tone*=1.-.28*shadow*fold;
    float brow=1660.5+3.6*u-3.*u*u+pores*fine*1.4;
    float browWeight=(1.-smoothstep(.86,1.64,abs(u)))*(1.-smoothstep(1.7,4.6+feather,abs(uv.y-brow)));
    tone=mix(tone,vec3(.026,.017,.012),browWeight*.87);
    float arch=1.-u*u;
    float edge=max(h-3.9*arch,-h-3.25*arch);
    float visible=1.-smoothstep(2.,9.,feather);
    float iris=distance(vec2(uv.x,h),vec2(33.,1.));
    vec3 eye=mix(vec3(.30,.244,.20),vec3(.078,.043,.026),1.-smoothstep(4.8,5.6+feather,iris));
    eye=mix(eye,vec3(.012,.009,.009),1.-smoothstep(2.25,3.3+feather,iris));
    eye*=1.-.52*smoothstep(-1.,4.,h)-.24*abs(u);
    eye+=vec3(.53)*(1.-smoothstep(.24,1.+feather,length(vec2(uv.x-31.,h-2.))))*fine;
    tone*=1.-.65*fold*(1.-smoothstep(1.,3.+feather,abs(edge)));
    tone*=1.-.31*fold*(1.-smoothstep(.7,2.2+feather,abs(h-6.*arch-3.)));
    tone=mix(tone,eye,(1.-smoothstep(-.8-feather,.55+feather,edge))*visible);
    diffuseColor.rgb=mix(diffuseColor.rgb,tone,sideFace);
  }
`;

export function collar(p:SoldierParts,cloth:string,web:string){
  p.form(web,[[1450,115,-105,130],[1491,116,-91,108],[1516,103,-72,92],[1531,90,-59,76]],0,0,'webbing',1,16,8);
  if(p.detailed){
    const scarf=p.form(cloth,[[1502,113,-90,105],[1515,117,-83,101],[1533,113,-85,100],
      [1537,107,-72,91],[1553,96,-55,84],[1559,75,-41,68]],0,0,'cloth',1,20,6);
    const pos=scarf.getAttribute('position');
    for(let i=0;i<pos.count;i++)pos.setY(i,pos.getY(i)+(38-pos.getX(i))*.25);
    scarf.computeVertexNormals();
  }
}

// Jaw, lips, cheekbones, eye sockets and brow. The front of the face is +X.
// Warp the same continuous surface for the bridge of the nose and the jaw
// so the profile and its shadows are visible even at a shallow angle.
const contours:Section[]=[
  [1541,121,72,30],[1547,140,41,43],[1555,145,24,53],[1569,142,6,64],
  [1577,146,2,67],[1583,151,-5,69],[1587,150,-7,70],[1592,151,-10,71],
  [1596,148,-15,73],[1605,149,-20,74],[1610,149,-22,75],[1614,150,-24,76],
  [1620,150,-28,78],[1628,150,-33,80],[1637,148,-36,81],[1642,147,-37,82],
  [1647,146,-38,82],[1651,147,-38,82],[1656,150,-39,83],[1664,154,-40,84],
  [1673,155,-40,85],[1697,151,-37,84],[1730,136,-28,74],[1768,100,3,44]
];

function face(p:SoldierParts,variant:number,skin:string){
  const shape=p.form(skin,contours,0,0,'skin',.98,48);
  const positions=shape.getAttribute('position'),rgb=shape.getAttribute('color');
  const base=new Color(skin);
  const bell=(offset:number,radius:number)=>Math.exp(-((offset/radius)**2));
  for(let i=0;i<positions.count;i++){
    const x=positions.getX(i),y=positions.getY(i),z=Math.abs(positions.getZ(i));
    // Concentrate vertices along the bridge and at the inner corners of the eyes.
    const lateral=x>47?z*(.73+.27*Math.min(1,z/80)):z;
    const nose=(18+variant%3)*bell(lateral,12)*bell(y-1619,10)
      +14*bell(lateral,10)*bell(y-1633,24)+10*bell(lateral-12,7)*bell(y-1614,6);
    const socket=bell(lateral-33,19)*bell(y-1649,11);
    const cheek=bell(lateral-49,20)*bell(y-1628,14);
    const jaw=bell(y-1563,32);
    const front=x>90;
    const eye=bell(lateral-33,12)*bell(y-1646,5);
    const brow=bell(lateral-32,20)*bell(y-1663,7);
    const soft=bell(y-1588,13)*Math.min(1,Math.max(0,(lateral-15)/25));
    if(front)positions.setX(i,x+nose+cheek*6-5*socket+3*eye+4*brow-(variant%3)*jaw*2-soft*3.6);
    positions.setZ(i,Math.sign(positions.getZ(i))*lateral*(1+jaw*((variant%3)-1)*.072));
    const hair=x<18&&y>1586+(x+30)*.57;
    const beard=variant%2?.52:.16;
    const stubble=beard*Math.min(1,Math.max(0,(1605-y)/34+(z-40)/50));
    const shade=hair?.105:1-(front?.41*socket+.39*bell(y-1695,32):.24)-stubble;
    rgb.setXYZ(i,base.r*shade*(1+.08*cheek),base.g*shade,base.b*shade*(1-.12*cheek));
  }
  shape.computeVertexNormals();
  if(variant%3===1){
    for(const s of [-1,1]){
      p.oval('#292d29',0,0,0,14,22,43).rotateY(-s*.48).translate(143,1647,s*39);
      p.oval('#1e3034',0,0,0,12,18,38,'lens').rotateY(-s*.48).translate(148,1647,s*42);
      p.rod(rubber,[125,1651,s*72],[51,1651,s*87],5);
    }
    p.rod(rubber,[162,1657,-17],[162,1657,17],5);
  }
}

export function helmetAndFace(p:SoldierParts,variant:number,cloth:string,web:string){
  const skin=skins[variant]!;
  p.form(skin,[[1496,81,-33,54],[1550,88,-21,62],[1590,91,-9,59],[1610,83,1,56]],0,0,'plain',1,18);
  if(p.detailed)face(p,variant,skin);
  else{
    p.form(skin,[[1544,142,32,45],[1606,154,-24,76],[1664,151,-33,83],[1721,132,-11,79]],0,0,'skin');
    p.oval('#273232',140,1647,0,23,22,75,'lens');
  }
  // The helmet sits lower over the nape than over the eyes.
  const shell=(c:string,rows:Section[],fabric:boolean)=>{
    const g=p.form(c,rows,0,0,fabric?'cloth':'webbing',1,20);
    const pos=g.getAttribute('position');
    for(let i=0;i<pos.count;i++){
      const factor=Math.min(1,(1822-pos.getY(i))/108);
      pos.setY(i,pos.getY(i)+factor*(pos.getX(i)-44)*.237);
    }
    g.computeVertexNormals();
  };
  shell(rubber,[[1661,184,-84,115],[1675,182,-85,118]],false);
  shell(cloth,p.detailed?[[1669,189,-88,119],[1684,186,-91,121],[1721,178,-89,119],
    [1756,156,-76,107],[1784,130,-59,88],[1804,98,-32,60],[1813,70,2,35],[1816,49,26,12]]:
    [[1669,188,-89,119],[1745,164,-87,108],[1808,100,-23,60]],true);
  if(!p.detailed)return;
  shell(web,[[1691,186,-94,124],[1709,183,-94,124]],false);
  // Folded front mount, textile retaining band, ear seals, chin webbing.
  p.panel(rubber,[[173,1706],[190,1708],[182,1745],[159,1769],[151,1767]],55,0,'plain');
  p.box('#626251',184,1731,0,12,29,39,'steel',.31);
  p.box(rubber,190,1730,0,9,14,24,'plain',.31);
  p.box(web,-92,1704,0,15,43,83,'webbing');
  p.box('#84836b',-101,1706,0,5,17,40,'webbing');
  for(const s of [-1,1]){
    p.rod(web,[53,1656,s*76],[97,1554,s*52],8,'webbing');
    p.rod(web,[97,1554,s*52],[111,1539,0],8,'webbing');
    p.oval(rubber,40,1631,s*87,46,56,22);
    p.oval(web,39,1631,s*102,41,48,19,'webbing');
    p.oval(edge,39,1631,s*116,29,36,10);
    p.rod(rubber,[43,1631,s*128],[18,1698,s*122],5,'steel');
    p.box(edge,53,1689,s*121,111,18,12,'webbing',.14);
    for(const x of [14,84])p.rod(rubber,[x,1684+(x-14)*.14,s*124],[x,1684+(x-14)*.14,s*131],5,'steel');
    p.rod(web,[11,1809,s*21],[31,1745,s*112],5,'webbing');
  }
  if(variant%2===0){
    p.rod(rubber,[45,1611,-113],[138,1582,-76],3,'steel');
    p.rod(rubber,[138,1582,-76],[168,1582,-31],3,'steel');
    p.oval('#282b29',167,1582,-29,9,8,14);
  }
}
