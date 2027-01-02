import { Matrix4 } from 'three';
import { rig } from './patrol-rig';
import { SoldierParts, type Point } from './soldier-parts';

const rubber='#1b2020',metal='#373e40',rim='#656965';

// Model the prop in the raised pose. All moving details are baked into the
// same sleeve. The last ring coincides with the existing animation socket.
function rifle(p:SoldierParts,furniture:string){
  const tip=1000*rig.reach,axis=1000*rig.lift;
  const cylinder=(c:string,x:number,end:number,y:number,r:number,r2=r)=>
    p.rod(c,[x,y,0],[end,y,0],r,'steel',r2);
  p.panel(furniture,[[-21,12],[-7,121],[111,122],[158,110],[153,85],[95,78],[11,12]],48);
  p.panel(metal,[[143,73],[143,122],[164,132],[333,132],[348,115],[347,72],[314,46],[266,48],[259,69]],54);
  p.panel(rubber,[[262,62],[318,61],[318,8],[336,-53],[282,-65],[268,-9]],38);
  p.panel(rubber,[[195,-23],[217,71],[249,71],[228,-30]],34);
  p.panel(furniture,[[325,77],[332,128],[496,128],[508,109],[507,84],[490,73]],51);
  cylinder(metal,501,tip-36,axis,11);
  cylinder(metal,tip-48,tip-.5,axis,17,15);
  if(!p.detailed){
    p.box(rubber,243,152,0,97,42,38);
    return;
  }
  p.box(rubber,-14,69,0,16,122,54,'plain',-.105);
  p.box('#6c6b55',66,110,0,116,23,56,'webbing');
  p.box(metal,124,95,0,76,24,43,'steel');
  p.box(rubber,237,43,0,52,6,19);
  p.box(rubber,259,55,0,7,28,19,'steel',.19);
  p.box(rim,251,61,0,5,16,6,'steel',-.23);
  p.box(metal,309,-57,0,60,13,43,'steel',.22);
  p.box(metal,327,134,0,341,7,38,'steel');
  for(let i=0;i<19;i++)p.box('#4d5451',165+i*18,141,0,10,7,40,'steel');
  for(const s of [-1,1]){
    p.panel('#50574f',[[148,80],[153,116],[312,116],[328,101],[306,86],[237,86],[225,80]],4,28*s);
    p.box(rubber,254,103,30*s,79,13,5);
    p.box(rim,254,98,33*s,68,3,3,'steel');
    for(const x of [168,222,309])p.rod(rubber,[x,91,27*s],[x,91,33*s],4,'steel');
    for(const x of [279,291,303])p.box('#454a49',x,18,19*s,4,51,4,'steel');
    for(let i=0;i<7;i++){
      p.box(rubber,347+i*23,112,26*s,16,9,4);
      p.box('#747565',347+i*23,106,26*s,15,2,4,'steel');
    }
    p.box(metal,441,90,s*27,112,9,7,'steel');
  }
  // Raised sight with recessed glass on each end and a rounded housing.
  p.box(rubber,245,153,0,86,20,34,'steel');
  cylinder(metal,183,288,184,28);
  cylinder(rubber,177,197,184,33);
  cylinder(rubber,279,309,184,29,35);
  cylinder(rim,302,311,184,34);
  for(const x of [176,311])p.oval('#193844',x,184,0,4,25,25,'lens');
  p.rod(metal,[239,209,0],[239,220,0],12,'steel');
  p.rod(rubber,[240,185,23],[240,185,37],12,'steel');
  cylinder(rim,500,511,axis,19);
  cylinder(rubber,tip-43,tip-35,axis,18);
  for(const s of [-1,1])for(let i=0;i<3;i++)p.box('#111717',tip-28+i*9,axis,s*15,5,13,3);
  cylinder('#111516',tip-2,tip,axis,10);
}

function glove(p:SoldierParts,side:number,colour:string){
  const right=side===1,x=right?216:397,y=right?23:64;
  p.oval(colour,x,y,side*27,right?39:52,43,26,'webbing',right?.21:-.09);
  if(!p.detailed)return;
  p.oval('#383c33',x-3,y+3,side*49,34,26,7,'webbing',right?.21:0);
  // The support hand curls underneath the fore-end, the rear hand around
  // the grip. Both use the same origin even through lowering and recoil.
  for(let j=0;j<4;j++){
    const u=right?231-j*4:364+j*20,v=right?51-18*j:52;
    const knuckle:Point=[u,v,side*38];
    const bend:Point=[u+(right?15:0),v-(right?4:9),side*9];
    const end:Point=[u+(right?6:0),v+(right?-5:13),-side*24];
    p.rod(colour,knuckle,bend,9,'webbing',10);
    p.rod(colour,bend,end,10,'webbing',8);
    p.oval(colour,...end,8,8,8,'webbing');
    p.oval('#565548',u,v,side*40,10,10,9);
  }
  p.rod(colour,[x-25,y+15,side*30],[x+16,y+46,side*27],13,'webbing',11);
}

export function armParts(side:number,detailed:boolean,practice:boolean,variant:number,cloth:string,web:string,trim:string){
  const p=new SoldierParts(detailed);
  const gloveTone=variant%2?'#72634a':'#474a39';
  const shoulder:Point=[0,0,side*220-rig.offset*1000];
  const elbow:Point=practice?(side===1?[134,-231,105]:[231,-138,-262]):[119,-229,side*212-rig.offset*1000];
  const wrist:Point=practice?(side===1?[197,8,36]:[370,49,-35]):[380,-88,side*117-rig.offset*1000];
  const between=(a:Point,b:Point,t:number):Point=>[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t,a[2]+(b[2]-a[2])*t];
  p.sleeve(cloth,shoulder,elbow,detailed?
    [[-.26,33],[-.17,73],[.06,83],[.26,77],[.47,75],[.61,69],[.65,75],[.71,68],[.92,70],[1.12,46]]:
    [[-.2,52],[.14,80],[.77,66],[1.11,51]]);
  p.sleeve(cloth,elbow,wrist,detailed?
    [[-.14,41],[.05,69],[.29,66],[.39,59],[.43,65],[.59,55],[.76,50],[.81,55],[.9,49],[1,37]]:
    [[-.17,44],[.13,69],[.82,50],[1,35]]);
  const [x,y,z]=between(shoulder,elbow,.34);
  const tilt=side===1?.51:1.02;
  if(detailed){
    p.rod(web,between(elbow,wrist,.79),between(elbow,wrist,.94),53,'webbing',45);
    p.rod(gloveTone,between(elbow,wrist,.93),wrist,44,'webbing',39);
    p.oval(web,elbow[0],elbow[1]-29,elbow[2],66,49,58,'webbing');
    p.box(web,x,y,z+side*71,80,102,21,'webbing',tilt);
    p.box('#87866a',x-23*Math.sin(tilt),y+23*Math.cos(tilt),z+side*84,66,11,5,'webbing',tilt);
  }
  p.box(trim,x,y-3,z+side*84,65,26,8,'webbing',tilt);
  if(practice){
    glove(p,side,gloveTone);
    if(side===1)rifle(p,variant%2?'#726c54':'#485042');
  }else p.oval(gloveTone,...wrist,54,43,39,'webbing');
  p.move(new Matrix4().makeRotationZ(-rig.raise).setPosition(0,0,rig.offset*1000-side*267));
  return p;
}
