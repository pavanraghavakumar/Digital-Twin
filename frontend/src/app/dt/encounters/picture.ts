import { airborne, naval, plans, pose, sea, simulate, snapshot, terrain, trajectory, type Battle, type Simulation, type Unit } from './battles';

// Orthographic projection of the same x/y/z coordinates as the perspective camera.
function project(x:number,y:number,z:number) {
  return {x:180+1.83*x-.76*z,y:114+.37*x+.93*z-.99*y};
}
const point=(p:{x:number;y:number;z:number})=>project(p.x,p.y,p.z);
const path=(points:{x:number;y:number}[])=>points.map(p=>p.x.toFixed(1)+','+p.y.toFixed(1)).join(' ');
export function relief(b:Battle){
  const mesh:string[]=[];
  const sample=(x:number,z:number)=>project(x,terrain(b,x,z),z);
  for(let i=-6;i<=6;i++){
    mesh.push(path(Array.from({length:57},(_,j)=>sample(j*2.5-70,i*10))));
    mesh.push(path(Array.from({length:49},(_,j)=>sample(i*11.66,j*2.5-60))));
  }
  return mesh;
}
export function picture(sim:Simulation,time:number,hp:number[]){
  const glyph=(u:Unit)=>airborne(u.kind)?'M0-7 2-2 8 2 8 4 2 2 2 5 4 7 -4 7 -2 5 -2 2 -8 4 -8 2 -2-2Z':
    naval(u.kind)?'M0-8 4-1 4 7 -4 7 -4-1Z':u.kind==='patrol'?'M0-6 6 0 0 6 -6 0Z':'M-5-5H5V5H-5Z M-1-8H1V0H-1Z';
  const units=sim.units.map(u=>{
    const pos=pose(sim,u,time),p=point(pos);
    const ahead=project(pos.x+Math.cos(pos.yaw),pos.y,pos.z-Math.sin(pos.yaw));
    const angle=Math.atan2(ahead.y-p.y,ahead.x-p.x)*180/Math.PI+90;
    const tail=path(Array.from({length:10},(_,i)=>point(pose(sim,u,Math.max(0,time-(9-i)*.7)))));
    return {...p,angle,tail,base:project(pos.x,sea(sim.battle)?0:terrain(sim.battle,pos.x,pos.z),pos.z),
      glyph:glyph(u),unit:u,alive:hp[u.id]!>0,health:Math.round(hp[u.id]!/u.hull*100)};
  });
  const exchanges=sim.events.filter(e=>e.at<=time&&time<e.end+.75).map(e=>{
    const a=point(trajectory(sim,e,0)),head=point(trajectory(sim,e,(time-e.at)/(e.end-e.at)));
    return {a,head,at:e.at,impact:time>=e.end,hit:!!e.hit};
  });
  const sides=(['Blue','Red'] as const).map(side=>{
    const all=units.filter(v=>v.unit.side===side);
    const total=all.reduce((n,v)=>n+v.unit.hull,0);
    const strength=all.reduce((n,v)=>n+hp[v.unit.id]!,0);
    return {side,active:all.filter(u=>u.alive).length,total:all.length,strength:Math.round(strength/total*100)};
  });
  return {units,exchanges,sides};
}

// Compare branches with the same seed, previous choices and end-of-phase timestamp.
export function comparePlans(sim:Simulation,next:number){
  if(next<0||next>3)return [];
  const orders=sim.phases.map(p=>p.blue), b=sim.battle;
  const stop=next===3?b.seconds:(next+1)*b.seconds/4-.00001;
  return plans.map((plan,index)=>{
    const branch=simulate(b,sim.run,orders.map((order,i)=>i===next?index:order),sim.streams);
    const state=snapshot(branch,stop);
    const surviving=branch.units.filter(u=>u.side==='Blue'&&u.kind===b.key&&state.hp[u.id]!>0).length;
    const strength=branch.units.filter(u=>u.side==='Blue').reduce((v,u)=>v+state.hp[u.id]!,0);
    return {plan,index,red:plans[branch.phases[next]!.red]!.name,blueScore:state.blue,redScore:state.red,
      surviving,strength,value:state.blue-state.red+(next===3?0:state.bonus)};
  }).sort((a,b)=>b.value-a.value||b.strength-a.strength||a.index-b.index);
}
