import { markFor } from './staging';

/** All coordinates, timings, effects and points are local to a fictional game. */
export type Domain='Land'|'Sea'|'Air';
export type Kind='tank'|'rover'|'transport'|'helicopter'|'fighter'|'interceptor'|'bomber'|'cutter'|'frigate'|'carrier'|'patrol';
export type Setting='ridge'|'town'|'pass'|'strait'|'isles'|'storm'|'canyon'|'escort'|'sunset'|
  'orchard'|'station'|'mesa'|'snow'|'outpost'|'harbour'|'reef'|'fog'|'narrows'|'flagship'|
  'glacier'|'runway'|'moon'|'coast'|'breakaway';
export interface Battle {
  id:Setting; name:string; domain:Domain; light:'Day'|'Dusk'|'Night'; seconds:number;
  objective:string; chapters:string[]; blue:Kind[]; red:Kind[]; key:Kind; bonus:number;
}
export const battles:Battle[]=[
  {id:'ridge',name:'Dust ridge',domain:'Land',light:'Day',seconds:72,key:'transport',bonus:4,
    objective:'Bring the two transports through the ridge. Each one still moving at the end adds four points.',
    chapters:['Convoy departs','First contact','Dust front','Convoy breaks through'],
    blue:['tank','transport','rover','transport','helicopter','patrol'],red:['rover','tank','tank','rover','helicopter','patrol']},
  {id:'town',name:'Iron bridge',domain:'Land',light:'Dusk',seconds:84,key:'tank',bonus:2,
    objective:'Contest the river crossing. Each surviving tank adds two points.',
    chapters:['Enter the town','Bridge clash','Smoke over the river','Last crossing'],
    blue:['tank','patrol','tank','tank','rover','helicopter'],red:['tank','tank','patrol','tank','helicopter','rover']},
  {id:'pass',name:'Midnight pass',domain:'Land',light:'Night',seconds:68,key:'helicopter',bonus:3,
    objective:'Keep the helicopter flight airborne through the night. Each surviving helicopter adds three points.',
    chapters:['Night patrol','Ridge flashes','Helicopters cross','Exit the pass'],
    blue:['helicopter','rover','helicopter','tank','rover'],red:['tank','helicopter','rover','helicopter','tank']},
  {id:'strait',name:'Carrier strait',domain:'Sea',light:'Day',seconds:92,key:'carrier',bonus:6,
    objective:'Escort the carrier across the strait. An active carrier at the finish adds six points.',
    chapters:['Fleet under way','First wave','Air cover','Run for open sea'],
    blue:['frigate','carrier','frigate','cutter','fighter','fighter'],red:['frigate','frigate','cutter','cutter','fighter','fighter']},
  {id:'isles',name:'Broken islands',domain:'Sea',light:'Dusk',seconds:64,key:'cutter',bonus:2,
    objective:'Race through the island channels. Each active patrol boat adds two points.',
    chapters:['Channel entry','Patrol boat clash','Split formation','Final passage'],
    blue:['cutter','cutter','frigate','cutter','helicopter'],red:['cutter','frigate','cutter','cutter','helicopter']},
  {id:'storm',name:'Black squall',domain:'Sea',light:'Night',seconds:80,key:'frigate',bonus:2,
    objective:'Stay afloat through the storm. Each active frigate adds two points.',
    chapters:['Storm warning','Contact in rain','Rolling seas','Break in the clouds'],
    blue:['frigate','frigate','cutter','frigate'],red:['frigate','cutter','frigate','frigate','helicopter']},
  {id:'canyon',name:'Canyon pursuit',domain:'Air',light:'Day',seconds:64,key:'interceptor',bonus:3,
    objective:'Keep the interceptor pair flying through the canyon. Each survivor adds three points.',
    chapters:['Low flight','Crossing paths','Climb above the ridge','Final pursuit'],
    blue:['interceptor','fighter','interceptor','fighter'],red:['fighter','interceptor','fighter','interceptor']},
  {id:'escort',name:'Cloud escort',domain:'Air',light:'Day',seconds:88,key:'bomber',bonus:4,
    objective:'Get the heavy aircraft across the cloud bank. Each surviving aircraft of that class adds four points.',
    chapters:['Formation flight','Incoming flight','Cloud break','Escort departs'],
    blue:['fighter','bomber','fighter','bomber','interceptor'],red:['fighter','interceptor','interceptor','fighter','fighter']},
  {id:'sunset',name:'Crimson horizon',domain:'Air',light:'Dusk',seconds:76,key:'fighter',bonus:2,
    objective:'Win the aerial contest over the sea. Each fighter still airborne adds two points.',
    chapters:['Over the coast','High crossing','Sunset turns','Last flight'],
    blue:['fighter','interceptor','fighter','fighter','interceptor'],red:['interceptor','fighter','fighter','interceptor','fighter']},
  {id:'orchard',name:'Orchard line',domain:'Land',light:'Day',seconds:78,key:'patrol',bonus:3,
    objective:'Keep both foot patrols moving across the clearing. Each patrol still active earns three points.',
    chapters:['Tree line','Patrols emerge','Armoured support','Clearing secured'],
    blue:['patrol','tank','patrol','rover'],red:['patrol','rover','patrol','tank','rover']},
  {id:'station',name:'Station square',domain:'Land',light:'Night',seconds:82,key:'rover',bonus:3,
    objective:'Hold the square through the blackout. Each surviving armoured car earns three points.',
    chapters:['Blackout','Street contact','Searchlights','Square at dawn'],
    blue:['patrol','rover','tank','rover','patrol'],red:['tank','patrol','rover','rover']},
  {id:'mesa',name:'Red mesa',domain:'Land',light:'Dusk',seconds:90,key:'tank',bonus:2,
    objective:'Finish the armoured contest with the most points. Each active Blue tank earns two extra points.',
    chapters:['Open desert','Dust settles','Second column','Mesa edge'],
    blue:['tank','tank','tank','rover','tank'],red:['tank','rover','tank','tank','helicopter']},
  {id:'snow',name:'White valley',domain:'Land',light:'Day',seconds:86,key:'transport',bonus:5,
    objective:'Keep a supply truck running in the snow. Its arrival is worth five points.',
    chapters:['Snowbound','Valley road','Visibility drops','Final bend'],
    blue:['rover','tank','transport','patrol','helicopter'],red:['tank','tank','patrol','helicopter']},
  {id:'outpost',name:'Last outpost',domain:'Land',light:'Dusk',seconds:74,key:'patrol',bonus:4,
    objective:'Protect the ground teams through the evacuation. Each active patrol earns four points.',
    chapters:['Outpost watch','Incoming aircraft','Transport departs','Perimeter clears'],
    blue:['helicopter','patrol','rover','patrol','transport'],red:['helicopter','rover','patrol','tank','rover']},
  {id:'harbour',name:'Harbour lights',domain:'Sea',light:'Night',seconds:70,key:'cutter',bonus:3,
    objective:'Bring the patrol boats through the harbour. Each surviving cutter earns three points.',
    chapters:['Harbour entry','Breakwater','Ships pass','Outer harbour'],
    blue:['cutter','frigate','cutter','cutter'],red:['frigate','cutter','cutter','helicopter']},
  {id:'reef',name:'Emerald reef',domain:'Sea',light:'Day',seconds:74,key:'frigate',bonus:5,
    objective:'Keep the lead frigate afloat amid the islands for a five-point bonus.',
    chapters:['Open water','Reef approach','Channels merge','Deep water'],
    blue:['frigate','helicopter','cutter','cutter'],red:['cutter','cutter','frigate','cutter','cutter']},
  {id:'fog',name:'Greywater',domain:'Sea',light:'Day',seconds:84,key:'helicopter',bonus:3,
    objective:'Keep both helicopters aloft in low visibility. Each adds three points.',
    chapters:['Fog bank','First silhouettes','Crossing wakes','Mist lifts'],
    blue:['helicopter','frigate','helicopter','frigate','cutter'],red:['cutter','helicopter','frigate','frigate']},
  {id:'narrows',name:'The narrows',domain:'Sea',light:'Dusk',seconds:68,key:'cutter',bonus:2,
    objective:'Take the fast flotilla through the channel. Each active cutter earns two points.',
    chapters:['Coastal patrol','Turn into the channel','Close passage','Clear water'],
    blue:['cutter','cutter','cutter','cutter','cutter'],red:['cutter','cutter','cutter','cutter','frigate']},
  {id:'flagship',name:'Twin fleets',domain:'Sea',light:'Dusk',seconds:96,key:'carrier',bonus:6,
    objective:'Protect Blue’s flagship as two carrier groups pass. The carrier earns six points if active.',
    chapters:['Fleet contact','Aircraft overhead','Surface exchange','Fleets separate'],
    blue:['frigate','carrier','cutter','fighter','fighter','helicopter'],red:['frigate','carrier','frigate','fighter','interceptor','cutter']},
  {id:'glacier',name:'Glacier run',domain:'Air',light:'Day',seconds:66,key:'fighter',bonus:3,
    objective:'Cross the snow line with both fighters. Each active fighter adds three points.',
    chapters:['Ice field','First merge','Glacier wall','Clear skies'],
    blue:['fighter','interceptor','fighter'],red:['interceptor','interceptor','fighter','fighter']},
  {id:'runway',name:'Runway echo',domain:'Air',light:'Dusk',seconds:76,key:'helicopter',bonus:4,
    objective:'Cover the helicopter flight over the airstrip. Each helicopter still airborne earns four points.',
    chapters:['Low approach','Fast pass','Runway crossing','Airfield clears'],
    blue:['helicopter','fighter','helicopter','interceptor'],red:['fighter','interceptor','helicopter','fighter']},
  {id:'moon',name:'Moonlit patrol',domain:'Air',light:'Night',seconds:72,key:'interceptor',bonus:2,
    objective:'Keep your interceptors flying above the coast. Each adds two points.',
    chapters:['Night patrol','First lights','High crossing','Return flight'],
    blue:['interceptor','interceptor','interceptor','fighter'],red:['fighter','fighter','interceptor','interceptor','fighter']},
  {id:'coast',name:'Coastal shield',domain:'Air',light:'Day',seconds:86,key:'frigate',bonus:5,
    objective:'Keep the frigate afloat while aircraft contest the coastline. Its survival adds five points.',
    chapters:['Fleet patrol','Air contact','Ships under cover','Last overflight'],
    blue:['fighter','frigate','interceptor','fighter','helicopter'],red:['fighter','interceptor','frigate','fighter','fighter']},
  {id:'breakaway',name:'High break',domain:'Air',light:'Dusk',seconds:70,key:'bomber',bonus:6,
    objective:'Protect the heavy aircraft above the ridges. Its survival earns six points.',
    chapters:['High formation','Diving aircraft','Formation splits','Last escort'],
    blue:['bomber','fighter','fighter','interceptor'],red:['interceptor','fighter','interceptor','fighter','interceptor']},
];
export const names:Record<Kind,string>={patrol:'Foot patrol',tank:'Tank',rover:'Armoured car',transport:'Transport',helicopter:'Helicopter',
  fighter:'Fighter',interceptor:'Interceptor',bomber:'Heavy aircraft',cutter:'Patrol boat',frigate:'Frigate',carrier:'Aircraft carrier'};
export const plans=[
  {name:'Pressure',detail:'More exchanges, less protection.'},
  {name:'Guard',detail:'Reduce damage to key units.'},
  {name:'Rally',detail:'Restore strength to damaged units.'},
];
export const airborne=(kind:Kind)=>['fighter','interceptor','bomber','helicopter'].includes(kind);
export const naval=(kind:Kind)=>['cutter','frigate','carrier'].includes(kind);
export const sea=(b:Battle)=>b.domain==='Sea'||['sunset','moon','coast'].includes(b.id);
export const town=(b:Battle)=>b.id==='town'||b.id==='station';
export function randomSource(seed:number) {
  let value=seed>>>0;
  return ()=>((value=(Math.imul(value,1664525)+1013904223)>>>0)/4294967296);
}
const battleIndices=new Map(battles.map((b,i)=>[b.id,i]));
const battleIndex=(b:Battle)=>battleIndices.get(b.id)??-1;
export const seedOf=(b:Battle,run:number)=>((battleIndex(b)+1)*39217+run*7193)>>>0;
export type Side='Blue'|'Red';
export interface Unit {id:number; side:Side; name:string; kind:Kind; slot:number; hull:number; lost:number; lane:number}
export interface Event {at:number; end:number; source:number; target:number; hit:number; lost:boolean; effect:'burst'|'trail'|'spray'}
export interface Phase {at:number; name:string; blue:number; red:number; reason:string; suggestion:number; repaired:number[]}
export interface Simulation {battle:Battle; run:number; units:Unit[]; events:Event[]; phases:Phase[]; streams?:readonly number[]}
export const phaseAt=(b:Battle,t:number)=>Math.max(0,Math.min(3,Math.floor(t*4/b.seconds)));

// Each chapter owns its random stream. Changing a future order never changes past frames.
export function simulate(battle:Battle,run:number,orders:readonly number[],streams?:readonly number[]):Simulation {
  const seed=seedOf(battle,run), rand=randomSource(seed), units:Unit[]=[], events:Event[]=[], phases:Phase[]=[];
  const index=battleIndex(battle);
  for(const side of ['Blue','Red'] as const){
    const group=side==='Blue'?battle.blue:battle.red;
    group.forEach((kind,i)=>{
      const id=units.length;
      const hull=kind==='carrier'?165:kind==='bomber'||kind==='frigate'||kind==='tank'?122:100;
      units.push({id,kind,side,slot:i,hull,lost:Infinity,name:(side==='Blue'?'A':'R')+(i+1),
        lane:(i-(group.length-1)/2)*14+(side==='Red'?3:-3)+(rand()-.5)*2});
    });
  }
  const hp=units.map(unit=>unit.hull);
  const living=(side:Side)=>units.filter(unit=>unit.side===side&&hp[unit.id]!>0);
  for(let chapter=0;chapter<4;chapter++) {
    // Lanes and camera paths belong to the variation. Only a chapter's game events
    // and Red preset vary across Monte Carlo trials.
    const stream=streams?.[chapter]??run;
    const length=battle.seconds/4, at=chapter*length, random=randomSource(seedOf(battle,stream)+chapter*104729);
    const blue=orders[chapter]??0;
    const hurt=(side:Side)=>living(side).filter(u=>hp[u.id]!<u.hull*.57).length;
    const repeated=blue===0&&chapter>0&&orders[chapter-1]===0;
    const outnumbered=living('Red').length<living('Blue').length;
    const red=hurt('Red')>=2?2:repeated?1:outnumbered||blue===2?0:(stream+chapter+index)%2;
    const reason=!living('Red').length?'Red has no active units.':red===2?'Two or more Red units fell below 57% strength. Rally restores up to 18 points per active unit.':
      repeated?'Blue repeated Pressure. Red chose Guard to reduce incoming damage.':
      outnumbered?'Red has fewer active units and chose Pressure to increase the pace.':
      blue===2?'Blue chose Rally. Red responded with Pressure during the recovery phase.':
      'Red’s preset for this phase is '+plans[red]!.name+'. '+plans[red]!.detail;
    const suggestion=hurt('Blue')>=2?2:living('Blue').some(u=>u.kind===battle.key&&hp[u.id]!<u.hull*.8)?1:0;
    const repaired=units.filter(u=>(u.side==='Blue'?blue:red)===2&&hp[u.id]!>0&&hp[u.id]!<u.hull).map(u=>u.id);
    for(const id of repaired)hp[id]=Math.min(units[id]!.hull,hp[id]!+18);
    phases.push({at,name:battle.chapters[chapter]!,blue,red,reason,suggestion,repaired});
    let first=random()<.5;
    const base=battle.domain==='Air'?3:2;
    let blueLeft=base+(blue===0?2:0)+(first?1:0), redLeft=base+(red===0?2:0)+(first?0:1);
    const count=blueLeft+redLeft;
    for(let n=0;n<count;n++){
      const fire=at+1.1+n*(length-3.5)/count+random()*.34;
      const side:Side=(first&&blueLeft>0)||!redLeft?'Blue':'Red';
      if(side==='Blue')blueLeft--;else redLeft--;
      first=side==='Red';
      const shooters=living(side).filter(u=>u.kind!=='transport'&&u.kind!=='carrier'&&u.kind!=='bomber');
      const targets=living(side==='Blue'?'Red':'Blue');
      if(!shooters.length||!targets.length)continue;
      const shooter=shooters[Math.floor(random()*shooters.length)]!;
      const target=targets[Math.floor(random()*targets.length)]!;
      const shield=(side==='Blue'?red:blue)===1;
      const power=(side==='Blue'?blue:red)===0;
      const amount=random()<.19?0:Math.round((26+random()*32)*(power?1.12:1)*(shield?(target.kind===battle.key?.48:.75):1));
      const hit=Math.min(amount,hp[target.id]!);
      const end=fire+.56+random()*.52;
      hp[target.id]=hp[target.id]!-hit;
      const lost=hp[target.id]===0;
      if(lost)target.lost=end;
      events.push({at:fire,end,source:shooter.id,target:target.id,hit,lost,
        effect:airborne(shooter.kind)||n%3===0?'trail':naval(shooter.kind)?'spray':'burst'});
    }
  }
  return {battle,run,units,events,phases,...(streams?{streams:[...streams]}:{})};
}

export function snapshot(sim:Simulation,time:number) {
  const hp=sim.units.map(u=>u.hull);
  let blue=0,red=0;
  const impacts:Event[]=[];
  for(const phase of sim.phases){
    if(phase.at>time)break;
    for(const id of phase.repaired)hp[id]=Math.min(sim.units[id]!.hull,hp[id]!+18);
    for(const e of sim.events){
      if(e.at<phase.at||e.at>=phase.at+sim.battle.seconds/4||e.end>time)continue;
      impacts.push(e);hp[e.target]=hp[e.target]!-e.hit;
      if(e.hit>0) {
        const points=e.lost?3:1;
        if(sim.units[e.source]!.side==='Blue')blue+=points;else red+=points;
      }
    }
  }
  const bonus=sim.units.filter(u=>u.side==='Blue'&&u.kind===sim.battle.key&&hp[u.id]!>0).length*sim.battle.bonus;
  if(time>=sim.battle.seconds)blue+=bonus;
  return {hp,blue,red,bonus,impacts,phase:sim.phases[phaseAt(sim.battle,time)]!};
}

export interface Pose {x:number;y:number;z:number;yaw:number;bank:number;pitch:number}
export const water=(x:number,z:number,t:number,storm:boolean)=>
  (Math.sin(x*.24+t*1.3+z*.1)*.17+Math.sin(z*.43-t*.83+x*.05)*.11+Math.sin(x*.9+z*.38+t*2)*.055)*(storm?2.8:1);
export function terrain(b:Battle,x:number,z:number) {
  if(sea(b))return 0;
  if(town(b)&&Math.abs(z)<42)return 0;
  const ridge=Math.min(1,Math.max(0,(Math.abs(z)-40)/65));
  const height=b.id==='canyon'||b.id==='glacier'?52:town(b)?6:b.id==='escort'?14:23;
  // Break up the repeating scalloped skyline only beyond the playable valley.
  // Keep all the ground under the actors and their trajectories unchanged.
  const distant=Math.min(1,Math.max(0,(Math.abs(z)-60)/60));
  const crest=distant>0?distant*(.24*Math.sin(.059*x+.029*z+Math.cos(.094*x))+
    .18*Math.abs(Math.sin(.15*x-.041*z)+.32*Math.cos(.34*x+.136*z))+
    .065*Math.sin(.4*x-.39*z)*Math.cos(.21*x+.14*z)-.12):0;
  return .24*Math.sin(x*.115+z*.12)+.18*Math.sin(z*.28-x*.15)+ridge*ridge*height*
    (1+.22*Math.sin(x*.12)+.23*Math.sin(z*.24+x*.053)+.19*Math.cos(x*.036+z*.073)+crest);
}
export function pose(sim:Simulation,u:Unit,time:number):Pose {
  const t=Math.min(time,u.lost), b=sim.battle, side=u.side==='Blue'?1:-1;
  const mark=markFor(sim,u),k=mark.rank,lost=Math.max(0,time-u.lost),p=t/b.seconds;
  const phase=sim.run*.37+battleIndex(b)*.64;
  const flight=airborne(u.kind),ship=naval(u.kind);
  let x=0,y=0,z=0,yaw=0,bank=0,pitch=0;
  if(flight&&u.kind!=='helicopter'){
    // A common angular velocity keeps neighbours spaced throughout the loop.
    // The two rings cross in plan view at different heights. The nose follows
    // the tangent, with a continuous roll and pitch through each turn.
    const angular=b.id==='canyon'?.162:b.id==='escort'?.102:.124;
    const a=t*angular*side+phase*.39+side*.57+k*Math.PI*2/mark.count;
    const rx=b.id==='escort'?53:b.id==='sunset'?47:42,rz=b.id==='canyon'?20:28;
    const deck=b.id==='escort'?34:b.id==='runway'||b.id==='coast'||b.domain==='Sea'?26:18;
    if(mark.independent){
      // Saved activities can wait or finish at unrelated times. Give each a
      // separate corridor instead of assuming that their clocks agree.
      const centre=(k-(mark.count-1)/2)*16;
      x=(p-.5)*96;z=centre+1.25*Math.sin(p*Math.PI*2);
      yaw=-Math.atan2(2.5*Math.PI*Math.cos(p*Math.PI*2),96);
      bank=.14*Math.sin(p*Math.PI*2);pitch=.06*Math.cos(p*Math.PI);
      y=deck+6*Math.sin(p*Math.PI)+k%2*5;
    }else{
      x=rx*Math.cos(a);z=rz*Math.sin(a);
      const dx=-rx*Math.sin(a)*angular*side,dz=rz*Math.cos(a)*angular*side;
      const climb=.15*t+phase+k*.36;
      y=deck+(side<0?16:0)+2.35*Math.sin(climb);
      yaw=Math.atan2(-dz,dx);
      bank=side*(.17+.31*Math.cos(a)**2);
      pitch=Math.atan2(.3525*Math.cos(climb),Math.hypot(dx,dz));
    }
    y-=Math.min(65,lost*lost*3.8);bank+=Math.min(.62,lost*.8);pitch-=Math.min(.46,lost*.48);
  }else if(u.kind==='helicopter'){
    const sweep=t*.093+phase+k*.8;
    x=-side*(25+15*Math.sin(sweep));z=mark.centre+1.25*Math.cos(sweep);
    y=(town(b)?18:15)+.72*Math.sin(t*.65+phase+k)-lost*lost*2.8;
    yaw=(side===1?0:Math.PI)+.36*Math.sin(t*.17);bank=.08*Math.sin(t*.28);pitch=-.06;
  }else if(ship){
    const fast=u.kind==='cutter',length=fast?99:72,curve=.055*t+phase+k*.49;
    const drift=fast?.85:.54;
    x=side*(p*length-49+(k%2?5:-3)+1.4*Math.sin(phase+k));
    z=mark.centre+drift*Math.sin(curve);
    yaw=Math.atan2(-drift*.055*Math.cos(curve),side*length/b.seconds);
    y=water(x,z,t,b.id==='storm')-.08-Math.min(4,lost*.28);
    bank=.04*Math.sin(t*1.3+phase)+Math.min(.38,lost*.054);pitch=.022*Math.sin(t*1.8+phase);
  }else{
    const convoy=['ridge','snow','outpost'].includes(b.id)&&side===1;
    const length=convoy?79:u.kind==='patrol'?47:51;
    const turn=.066*t+phase+k*.24,street=town(b);
    x=side*(length*p-(convoy?50:43)+(k%2?4.5:-3.5)+1.65*Math.sin(phase+k));
    z=street?mark.road:mark.centre+.57*Math.sin(turn);
    yaw=Math.atan2(street?0:-.57*.066*Math.cos(turn),side*length/b.seconds);
    if(street)y=.40;
    else{
      const half=u.kind==='patrol'?.7:2.2;
      const front=terrain(b,x+half,z),back=terrain(b,x-half,z);
      y=(front+back+2*terrain(b,x,z))*.25;
      pitch=Math.atan2(side*(front-back),2*half);
      bank=-side*Math.atan2(terrain(b,x,z+1.4)-terrain(b,x,z-1.4),2.8);
    }
  }
  return {x,y,z,yaw,bank,pitch};
}

export function trajectory(sim:Simulation,e:Event,fraction:number) {
  const from=pose(sim,sim.units[e.source]!,e.at),to=pose(sim,sim.units[e.target]!,e.end);
  const t=Math.max(0,Math.min(1,fraction));
  from.y+=1.8;to.y+=e.hit?1.25:.3;
  if(!e.hit){to.x+=5;to.z+=5;}
  return {x:from.x+(to.x-from.x)*t,y:from.y+(to.y-from.y)*t+(e.effect==='trail'?Math.sin(t*Math.PI)*6:0),
    z:from.z+(to.z-from.z)*t};
}
