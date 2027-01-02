import { airborne, chapterMoves, durationOf, naval, plans, pose, sea, simulate, snapshot, terrain, trajectory, type Battle, type Simulation, type Unit } from './battles';

// Both views project the trial's same coordinates. Use top view to resolve
// items on different ground tracks that align in the oblique projection.
export type BlueprintView='angled'|'top';
function project(x:number,y:number,z:number,view:BlueprintView) {
  return view==='top'?{x:180+2.35*x,y:101+1.48*z}:{x:180+1.83*x-.76*z,y:114+.37*x+.93*z-.99*y};
}
const path=(points:{x:number;y:number}[])=>points.map(p=>p.x.toFixed(1)+','+p.y.toFixed(1)).join(' ');
type Point={x:number;y:number};

// Keep the projected glyph and track at the model's actual position. Move
// only the nameplate when formations bunch together in the oblique view.
function placeLabels(units:(Point & {alive:boolean;label:Point})[]){
  const living=units.filter(u=>u.alive);
  const used:Point[]=[];
  const fits=(x:number,y:number)=>x>=13&&x<=347&&y>=10&&y<=192&&!(x>314&&y<58)
    && !living.some(u=>Math.abs(x-u.x)<20&&Math.abs(y-u.y)<16)
    && !used.some(p=>Math.abs(x-p.x)<25&&Math.abs(y-p.y)<18);
  for(const u of living){
    const outward=u.x<180?-1:1;
    let found=false;
    for(const distance of [1,2,3,4]){
      for(const [dx,dy] of offsets){
        const x=u.x+outward*dx*distance,y=u.y+dy*distance;
        if(!fits(x,y))continue;
        u.label={x,y};found=true;break;
      }
      if(found)break;
    }
    if(!found){
      // A bounded fallback for a dense cluster near an edge.
      let best=Infinity;
      for(let y=11;y<193;y+=18)for(let x=14;x<348;x+=25){
        const d=(u.x-x)**2+(u.y-y)**2;
        if(d<best&&fits(x,y)){best=d;u.label={x,y};}
      }
    }
    used.push(u.label);
  }
}
const offsets=[[22,-7],[22,10],[7,-18],[7,18],[-22,-7],[-22,10],[-10,-18],[-10,18],[21,-21],[21,21],[-21,-21],[-21,21]] as const;
export function relief(b:Battle,view:BlueprintView='angled'){
  const mesh:string[]=[];
  const sample=(x:number,z:number)=>project(x,terrain(b,x,z),z,view);
  for(let i=-6;i<=6;i++){
    mesh.push(path(Array.from({length:57},(_,j)=>sample(j*2.5-70,i*10))));
    mesh.push(path(Array.from({length:49},(_,j)=>sample(i*11.66,j*2.5-60))));
  }
  return mesh;
}

// Land inside the exchange on a real tenth-of-a-second transport tick.
export function exchangeStop(e:Simulation['events'][number]){
  return Math.round((e.at+(e.end-e.at)*.62)*10)/10;
}
export function nextExchange(sim:Simulation,time:number){
  for(const event of sim.events){
    const stop=exchangeStop(event);
    if(stop>time)return stop;
  }
  return null;
}
export function previousExchange(sim:Simulation,time:number){
  for(let i=sim.events.length-1;i>=0;i--){
    const stop=exchangeStop(sim.events[i]!);
    if(stop<time)return stop;
  }
  return null;
}

// A previous impact can still be fading after another shot has launched.
// Keep both effects but use the newest shot for the caption and highlights.
export function exchangeAt(sim:Simulation,time:number){
  for(let i=sim.events.length-1;i>=0;i--){
    const event=sim.events[i]!;
    if(event.at<=time&&time<event.end+.75)return event;
  }
  return undefined;
}

function teamStatus(sim:Simulation,hp:readonly number[],side:Unit['side']){
  const all=sim.units.filter(u=>u.side===side);
  const total=all.reduce((n,u)=>n+u.hull,0);
  const remaining=all.reduce((n,u)=>n+hp[u.id]!,0);
  return {side,active:all.filter(u=>hp[u.id]!>0).length,total:all.length,
    strength:total?Math.round(remaining/total*100):0};
}

// Review only the completed phase. Its opening checkpoint precedes any
// recovery at the phase boundary, just like the previous pause in the player.
export function practiceReview(sim:Simulation,phase:number,step:number,current:ReturnType<typeof snapshot>){
  const start=Math.max(0,sim.phases[phase-1]!.at-step);
  const previous=snapshot(sim,start);
  const before=teamStatus(sim,previous.hp,'Blue'),after=teamStatus(sim,current.hp,'Blue');
  const gained=current.blue-previous.blue;
  const points=(n:number)=>n+' '+(n===1?'point':'points');
  let tip='Check the phase recap. Blue’s score, active count and displayed strength stayed the same.';
  if(after.active<before.active){
    tip=`Review the roster. Blue’s active count fell from ${before.active} to ${after.active}.`;
  }else if(phase===3&&sim.battle.elimination){
    tip=`Check the win rule. Blue has ${points(current.blue)}. The last team with active units wins, even with fewer points.`;
  }else if(phase===2&&after.strength<before.strength&&before.strength<100){
    const initial=teamStatus(sim,snapshot(sim,0).hp,'Blue');
    tip=`Compare both phases. Blue’s team strength started at ${initial.strength}%, fell to ${before.strength}% and is now ${after.strength}%.`;
  }else if(after.strength<before.strength){
    tip=gained
      ?`Compare points and strength. Blue gained ${points(gained)} while strength fell from ${before.strength}% to ${after.strength}%.`
      :`Check team strength. It fell from ${before.strength}% to ${after.strength}% with the same number of active units.`;
  }else if(after.strength>before.strength){
    tip=`Review the recovery. Blue’s strength rose from ${before.strength}% to ${after.strength}%.`;
  }else if(gained){
    tip=`Check the score change. Blue gained ${points(gained)} with no change in displayed team strength.`;
  }
  return {tip,before,after,pointsBefore:previous.blue,pointsAfter:current.blue};
}

/** Score the actual replay. Keep overtime and the final objective bonus
 * separate, so the phase totals explain the scoreboard even on an early end. */
export function practiceDebrief(sim:Simulation){
  const end=durationOf(sim),final=snapshot(sim,end);
  const periods=sim.phases.filter(phase=>phase.at<end).map(phase=>({
    name:phase.name,at:phase.at,move:plans[phase.blue]!.name,
  }));
  if(sim.events.some(event=>event.at>=sim.battle.seconds))
    periods.push({name:'Overtime',at:sim.battle.seconds,move:'Automatic'});
  let blue=0,red=0;
  const rows=periods.map((period,i)=>{
    const next=periods[i+1];
    const state=next?snapshot(sim,next.at-.001):final;
    const points=state.blue-(next?0:final.bonus);
    const row={...period,blue:points-blue,red:state.red-red,active:teamStatus(sim,state.hp,'Blue').active};
    blue=points;red=state.red;
    return row;
  });
  const best=Math.max(0,...rows.map(row=>row.blue));
  const high=rows.filter(row=>row.blue===best);
  const highlight=best===0?'Blue earned no exchange points.':
    high.length===1?'Blue scored most in '+high[0]!.name+' ('+best+' pts).':
      high.length+' periods tied for Blue’s highest score ('+best+' pts each).';
  return {rows,highlight,bonus:final.bonus,blue:teamStatus(sim,final.hp,'Blue'),red:teamStatus(sim,final.hp,'Red')};
}

export function picture(sim:Simulation,time:number,hp:number[],view:BlueprintView='angled'){
  const displayed=sim.events.filter(e=>e.at<=time&&time<e.end+.75);
  const point=(p:{x:number;y:number;z:number})=>project(p.x,p.y,p.z,view);
  const glyph=(u:Unit)=>airborne(u.kind)?'M0-7 2-2 8 2 8 4 2 2 2 5 4 7 -4 7 -2 5 -2 2 -8 4 -8 2 -2-2Z':
    naval(u.kind)?'M0-8 4-1 4 7 -4 7 -4-1Z':u.kind==='patrol'?'M0-6 6 0 0 6 -6 0Z':'M-5-5H5V5H-5Z M-1-8H1V0H-1Z';
  const units=sim.units.map(u=>{
    const pos=pose(sim,u,time),p=point(pos);
    const movement=hp[u.id]!<=0?'Out':u.kind==='patrol'&&displayed.some(e=>e.source===u.id&&time<e.end)?'Firing':
      u.kind==='helicopter'?(pos.pace?'Flying':'Hovering'):
      airborne(u.kind)?'Flying':pos.pace?(naval(u.kind)?'Under way':'Advancing'):'Holding';
    const ahead=project(pos.x+Math.cos(pos.yaw),pos.y,pos.z-Math.sin(pos.yaw),view);
    const angle=Math.atan2(ahead.y-p.y,ahead.x-p.x)*180/Math.PI+90;
    const tail=path(Array.from({length:10},(_,i)=>point(pose(sim,u,Math.max(0,time-(9-i)*.7)))));
    return {...p,angle,tail,movement,label:p,base:project(pos.x,sea(sim.battle)?0:terrain(sim.battle,pos.x,pos.z),pos.z,view),
      glyph:glyph(u),unit:u,alive:hp[u.id]!>0,health:Math.round(hp[u.id]!/u.hull*100)};
  });
  placeLabels(units);
  const exchanges=displayed.map(e=>{
    const a=point(trajectory(sim,e,0)),head=point(trajectory(sim,e,(time-e.at)/(e.end-e.at)));
    const arc=path(Array.from({length:13},(_,i)=>point(trajectory(sim,e,Math.min(1,(time-e.at)/(e.end-e.at))*i/12))));
    return {a,head,arc,at:e.at,impact:time>=e.end,hit:!!e.hit};
  });
  const sides=(['Blue','Red'] as const).map(side=>teamStatus(sim,hp,side));
  return {units,exchanges,sides};
}

// Compare branches with the same seed, previous choices and end-of-phase timestamp.
export function comparePlans(sim:Simulation,next:number){
  if(next<0||next>3)return [];
  const orders=sim.phases.map(p=>p.blue), b=sim.battle;
  const stop=next===3?b.seconds:(next+1)*b.seconds/4-.00001;
  return chapterMoves(sim,next).map(plan=>{
    const index=plan.index;
    const branch=simulate(b,sim.run,orders.map((order,i)=>i===next?index:order),sim.streams);
    const state=snapshot(branch,next===3?durationOf(branch):stop);
    const surviving=branch.units.filter(u=>u.side==='Blue'&&u.kind===b.key&&state.hp[u.id]!>0).length;
    const strength=branch.units.filter(u=>u.side==='Blue').reduce((v,u)=>v+state.hp[u.id]!,0);
    return {plan,index,red:plans[branch.phases[next]!.red]!.name,blueScore:state.blue,redScore:state.red,
      surviving,strength,win:next===3&&branch.finish?.winner==='Blue',value:state.blue-state.red+(next===3?0:state.bonus)};
  }).sort((a,b)=>Number(a.plan.disabled)-Number(b.plan.disabled)||Number(b.win)-Number(a.win)||
    b.value-a.value||b.strength-a.strength||a.index-b.index);
}
