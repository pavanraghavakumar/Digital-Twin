import { patrolFrames } from './patrol-rig';
import { envelope, overlaps, type Bounds } from './flight-clearance';
import { advanceAt, flightPath, markFor, rotorPath } from './staging';

/** All coordinates, timings, effects and points are local to a fictional game. */
export type Domain='Land'|'Sea'|'Air';
export type Kind='tank'|'rover'|'transport'|'helicopter'|'fighter'|'interceptor'|'bomber'|'cutter'|'frigate'|'carrier'|'patrol';
export type Setting='ridge'|'town'|'pass'|'strait'|'isles'|'storm'|'canyon'|'escort'|'sunset'|
  'orchard'|'station'|'mesa'|'snow'|'outpost'|'harbour'|'reef'|'fog'|'narrows'|'flagship'|
  'glacier'|'runway'|'moon'|'coast'|'breakaway';
export interface Battle {
  id:Setting; name:string; domain:Domain; light:'Day'|'Dusk'|'Night'; seconds:number;
  objective:string; chapters:string[]; blue:Kind[]; red:Kind[]; key:Kind; bonus:number;
  /** Only a game created from a saved exercise has a configuration-specific seed. */
  practiceSeed?:number;
  /** Longer, separately sampled library variant. Never applied to an exercise or a saved run. */
  extended?:true;
  /** Practice players finish on elimination. Stored task replays keep their own clock. */
  elimination?:true;
}
export function extendedBattle(b:Battle):Battle {
  if(b.practiceSeed!==undefined)throw new RangeError('Exercise practice uses its saved duration.');
  return b.extended?b:{...b,extended:true,seconds:b.seconds*2};
}
export const battles:Battle[]=[
  {id:'ridge',name:'Dust ridge',domain:'Land',light:'Day',seconds:72,key:'transport',bonus:4,
    objective:'Protect both transports at the ridge. Each one still active at the end adds four points.',
    chapters:['Convoy departs','First contact','Dust front','Convoy holds'],
    blue:['tank','transport','rover','transport','helicopter','patrol'],red:['rover','tank','tank','rover','helicopter','patrol']},
  {id:'town',name:'Iron bridge',domain:'Land',light:'Dusk',seconds:84,key:'tank',bonus:2,
    objective:'Contest the river crossing. Each surviving tank adds two points.',
    chapters:['Enter the base','Bridge clash','Smoke over the river','Last crossing'],
    blue:['tank','patrol','tank','tank','rover','helicopter'],red:['tank','tank','patrol','tank','helicopter','rover']},
  {id:'pass',name:'Midnight pass',domain:'Land',light:'Night',seconds:68,key:'helicopter',bonus:3,
    objective:'Keep the helicopter flight airborne through the night. Each surviving helicopter adds three points.',
    chapters:['Night patrol','Ridge flashes','Helicopters hover','Hold the pass'],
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
    objective:'Protect both foot patrols in the clearing. Each patrol still active earns three points.',
    chapters:['Tree line','Patrols emerge','Armoured support','Clearing secured'],
    blue:['patrol','tank','patrol','rover'],red:['patrol','rover','patrol','tank','rover']},
  {id:'station',name:'Station square',domain:'Land',light:'Night',seconds:82,key:'rover',bonus:3,
    objective:'Hold the base square through the blackout. Each surviving armoured car earns three points.',
    chapters:['Blackout','Checkpoint contact','Searchlights','Square at dawn'],
    blue:['patrol','rover','tank','rover','patrol'],red:['tank','patrol','rover','rover']},
  {id:'mesa',name:'Red mesa',domain:'Land',light:'Dusk',seconds:90,key:'tank',bonus:2,
    objective:'Keep your armour in play. Each active Blue tank earns two extra points.',
    chapters:['Open desert','Dust settles','Second column','Mesa edge'],
    blue:['tank','tank','tank','rover','tank'],red:['tank','rover','tank','tank','helicopter']},
  {id:'snow',name:'White valley',domain:'Land',light:'Day',seconds:86,key:'transport',bonus:5,
    objective:'Protect the supply truck in the snow. It earns five points if still active at the end.',
    chapters:['Snowbound','Valley road','Visibility drops','Final bend'],
    blue:['rover','tank','transport','patrol','helicopter'],red:['tank','tank','patrol','helicopter']},
  {id:'outpost',name:'Last outpost',domain:'Land',light:'Dusk',seconds:74,key:'patrol',bonus:4,
    objective:'Protect the ground teams through the evacuation. Each active patrol earns four points.',
    chapters:['Outpost watch','Incoming aircraft','Transport departs','Perimeter clears'],
    blue:['helicopter','patrol','rover','patrol','transport'],red:['helicopter','rover','patrol','tank','rover']},
  {id:'harbour',name:'Harbour lights',domain:'Sea',light:'Night',seconds:70,key:'cutter',bonus:3,
    objective:'Bring the patrol boats through the harbour. Each surviving cutter earns three points.',
    chapters:['Harbour entry','Breakwater','Ships hold position','Outer harbour'],
    blue:['cutter','frigate','cutter','cutter'],red:['frigate','cutter','cutter','helicopter']},
  {id:'reef',name:'Emerald reef',domain:'Sea',light:'Day',seconds:74,key:'frigate',bonus:5,
    objective:'Keep the lead frigate afloat amid the islands for a five-point bonus.',
    chapters:['Open water','Reef approach','Channels merge','Deep water'],
    blue:['frigate','helicopter','cutter','cutter'],red:['cutter','cutter','frigate','cutter','cutter']},
  {id:'fog',name:'Greywater',domain:'Sea',light:'Day',seconds:84,key:'helicopter',bonus:3,
    objective:'Keep both helicopters aloft in low visibility. Each adds three points.',
    chapters:['Fog bank','First silhouettes','Fleet holds','Mist lifts'],
    blue:['helicopter','frigate','helicopter','frigate','cutter'],red:['cutter','helicopter','frigate','frigate']},
  {id:'narrows',name:'The narrows',domain:'Sea',light:'Dusk',seconds:68,key:'cutter',bonus:2,
    objective:'Take the fast flotilla through the channel. Each active cutter earns two points.',
    chapters:['Coastal patrol','Turn into the channel','Close passage','Clear water'],
    blue:['cutter','cutter','cutter','cutter','cutter'],red:['cutter','cutter','cutter','cutter','frigate']},
  {id:'flagship',name:'Twin fleets',domain:'Sea',light:'Dusk',seconds:96,key:'carrier',bonus:6,
    objective:'Protect Blue’s flagship as two carrier groups approach. The carrier earns six points if active.',
    chapters:['Fleet contact','Aircraft overhead','Surface exchange','Final stand'],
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
  {name:'Escort',detail:'Reduce damage to the most vulnerable objective unit by 75%.'},
  {name:'Refit',detail:'Restore up to 36 strength to the weakest unit and reduce its damage taken by 25%.'},
  {name:'Surge',detail:'Three extra exchanges. Blue takes 25% more damage.'},
];
// IDs 0–2 retain their original meaning and random streams. The opening is
// fixed in guided play. Only the following three phases unlock a new move.
export function validOrder(order:number,phase:number){
  return Number.isInteger(order)&&order>=0&&phase>=0&&phase<4&&
    (order<3||(phase>0&&order===phase+2));
}
export const airborne=(kind:Kind)=>['fighter','interceptor','bomber','helicopter'].includes(kind);
export const naval=(kind:Kind)=>['cutter','frigate','carrier'].includes(kind);
export const deckDelay=(index:number)=>.08+(index%4)*.13;
export const shipCue=(sim:Simulation,t:number,id?:number)=>{
  const shots=sim.events.filter(e=>naval(sim.units[e.source]!.kind));
  return shots.find(e=>e.source===id&&e.at>t)??shots.find(e=>e.at>t)??shots[0];
};
export const sea=(b:Battle)=>b.domain==='Sea'||['sunset','moon','coast'].includes(b.id);
export const town=(b:Battle)=>b.id==='town'||b.id==='station';
export function randomSource(seed:number) {
  let value=seed>>>0;
  return ()=>((value=(Math.imul(value,1664525)+1013904223)>>>0)/4294967296);
}
const battleIndices=new Map(battles.map((b,i)=>[b.id,i]));
const battleIndex=(b:Battle)=>battleIndices.get(b.id)??-1;
export const seedOf=(b:Battle,run:number)=>((battleIndex(b)+1)*39217+run*7193+(b.practiceSeed??0)+(b.extended?0x53ec104d:0))>>>0;
export type Side='Blue'|'Red';
export interface Unit {id:number; side:Side; name:string; kind:Kind; slot:number; hull:number; lost:number; lane:number}
export interface Event {at:number; end:number; source:number; target:number; hit:number; lost:boolean; effect:'burst'|'trail'|'spray'}
export interface Phase {at:number; name:string; blue:number; red:number; reason:string; suggestion:number; repaired:number[]}
export interface Simulation {
  battle:Battle; run:number; units:Unit[]; events:Event[]; phases:Phase[]; streams?:readonly number[];
  finish?:{winner:Side;at:number};
}
export const durationOf=(sim:Simulation)=>sim.finish?.at??sim.battle.seconds;
export const phaseAt=(b:Battle,t:number)=>Math.max(0,Math.min(3,Math.floor(t*4/b.seconds)));

function supportUnit(active:Unit[],hp:number[],key:Kind,escort:boolean){
  const objective=escort?active.filter(u=>u.kind===key):[];
  return (objective.length?objective:active).reduce<Unit|undefined>((best,u)=>
    !best||hp[u.id]!/u.hull<hp[best.id]!/best.hull?u:best,undefined);
}
const canFire=(u:Unit)=>u.kind!=='transport'&&u.kind!=='carrier'&&u.kind!=='bomber';
const repairAmount=(order:number)=>order===4?36:18;

/** Explain the actual rule using only the state at the end of the preceding phase. */
export function chapterMoves(sim:Simulation,phase:number){
  if(phase<1||phase>3)return [];
  const {battle,units}=sim;
  const {hp}=snapshot(sim,battle.seconds*phase/4-.001);
  const blue=units.filter(u=>u.side==='Blue'&&hp[u.id]!>0);
  const red=units.filter(u=>u.side==='Red'&&hp[u.id]!>0);
  if(!blue.length||!red.length||(!blue.some(canFire)&&!red.some(canFire))){
    // Retain comparable frozen branches for the replay log, but do not
    // interrupt playback for an order that can no longer affect the trial.
    return [0,1,2,phase+2].map(index=>({index,name:plans[index]!.name,detail:'No further exchanges',disabled:true}));
  }
  const repair=blue.reduce((sum,u)=>sum+Math.min(18,u.hull-hp[u.id]!),0);
  const unit=supportUnit(blue,hp,battle.key,phase===1)!;
  const extra=Math.min(36,unit.hull-hp[unit.id]!);
  const keyCount=blue.filter(u=>u.kind===battle.key).length;
  const hasFire=blue.some(canFire),hasOpposition=red.some(canFire);
  const scale=battle.extended?2:1;
  const detail=[
    hasFire?2*scale+' extra exchanges with 12% more game power.':'No active firing unit',
    !hasOpposition?'No incoming fire':keyCount?names[battle.key]+' units take 52% less damage.'+(keyCount<blue.length?' Others take 25% less.':''):'All Blue units take 25% less damage.',
    repair?'Restore '+repair+' strength '+(repair===1?'point':'points')+' in total across damaged units.':'All active units at full strength',
    hasOpposition?unit.name+' · '+names[unit.kind]+' takes 75% less damage.':'No incoming fire',
    extra?unit.name+' recovers '+extra+' strength '+(extra===1?'point':'points')+' and takes 25% less damage.':
      hasOpposition?unit.name+' is at full strength and takes 25% less damage.':'Full strength and no incoming fire',
    hasFire?3*scale+' extra exchanges. Blue takes 25% more damage.':'No active firing unit',
  ];
  const disabled=[!hasFire,!hasOpposition,!repair,!hasOpposition,!extra&&!hasOpposition,!hasFire];
  return [0,1,2,phase+2].map(index=>({index,name:plans[index]!.name,detail:detail[index]!,disabled:disabled[index]!}));
}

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
  // Small flights get as much screen time as larger formations. Scale
  // endurance by the starting roster, never by how many units remain.
  const strength=(side:Side)=>units.reduce((n,u)=>n+(u.side===side?u.hull:0),0);
  const resistance=battle.domain==='Air'?1170:1040;
  const damageScale={Blue:Math.min(.68,strength('Blue')/resistance),Red:Math.min(.68,strength('Red')/resistance)};
  const damage=(u:Unit,n:number)=>Math.round(n*(battle.elimination?damageScale[u.side]:1)/(battle.extended?2:1));
  // In scenes with aircraft, give every active participant a turn before
  // repeating one. One draw still selects the source, so the score, target
  // and timing streams stay exactly where they were for a given sample.
  const turns=battle.extended||units.some(u=>airborne(u.kind))?new Uint8Array(units.length):null;
  const living=(side:Side)=>units.filter(unit=>unit.side===side&&hp[unit.id]!>0);
  const exchange=(shooter:Unit,target:Unit,at:number,end:number,damage:number,n:number)=>{
    const hit=Math.min(damage,hp[target.id]!);
    hp[target.id]=hp[target.id]!-hit;
    const lost=hp[target.id]===0;
    if(lost)target.lost=end;
    events.push({at,end,source:shooter.id,target:target.id,hit,lost,
      effect:airborne(shooter.kind)||(shooter.kind!=='patrol'&&n%3===0)?'trail':naval(shooter.kind)?'spray':'burst'});
  };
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
    const support=(blue===3||blue===4)?supportUnit(living('Blue'),hp,battle.key,blue===3):undefined;
    const over=battle.elimination&&(!living('Blue').length||!living('Red').length);
    const repaired=over?[]:units.filter(u=>hp[u.id]!>0&&hp[u.id]!<u.hull&&
      ((u.side==='Blue'?blue:red)===2||(blue===4&&u===support))).map(u=>u.id);
    for(const id of repaired){
      const unit=units[id]!;
      hp[id]=Math.min(unit.hull,hp[id]!+repairAmount(unit.side==='Blue'?blue:red));
    }
    phases.push({at,name:battle.chapters[chapter]!,blue,red,reason,suggestion,repaired});
    if(over)continue;
    let first=random()<.5;
    const base=battle.domain==='Air'?3:2;
    let blueLeft=base+(blue===0?2:blue===5?3:0)+(first?1:0), redLeft=base+(red===0?2:0)+(first?0:1);
    // Maintain the same pace in the longer cut. These are additional events
    // in the trial, not an animation loop or a slower clock.
    if(battle.extended){blueLeft*=2;redLeft*=2;}
    const count=blueLeft+redLeft;
    for(let n=0;n<count;n++){
      const fire=at+1.1+n*(length-3.5)/count+random()*.34;
      const side:Side=(first&&blueLeft>0)||!redLeft?'Blue':'Red';
      if(side==='Blue')blueLeft--;else redLeft--;
      first=side==='Red';
      const shooters=living(side).filter(canFire);
      const targets=living(side==='Blue'?'Red':'Blue');
      if(!shooters.length||!targets.length)continue;
      let pool=shooters;
      if(turns){
        let fewest=Infinity;
        for(const u of shooters)fewest=Math.min(fewest,turns[u.id]!);
        pool=shooters.filter(u=>turns[u.id]===fewest);
      }
      const shooter=pool[Math.floor(random()*pool.length)]!;
      if(turns)turns[shooter.id]=turns[shooter.id]!+1;
      const target=targets[Math.floor(random()*targets.length)]!;
      const shield=(side==='Blue'?red:blue)===1;
      const power=(side==='Blue'?blue:red)===0;
      const factor=shield?(target.kind===battle.key?.48:.75):target===support?(blue===3?.25:.75):
        side==='Red'&&blue===5?1.25:1;
      const amount=random()<.19?0:Math.round((26+random()*32)*(power?1.12:1)*factor);
      exchange(shooter,target,fire,fire+.56+random()*.52,damage(target,amount),n);
    }
  }
  const sim:Simulation={battle,run,units,events,phases,...(streams?{streams:[...streams]}:{})};
  if(battle.elimination){
    // Use an independent stream after the four timed phases. Each exchange
    // resolves before the next launch, with at most one miss in succession.
    // Support units still count, but can never fire. The last shooter survives
    // its own exchange, so at least one shooter is always available.
    const random=randomSource(seedOf(battle,streams?.[3]??run)+4*104729);
    let blue=living('Blue'),red=living('Red'),blueTurn=random()<.5;
    let at=battle.seconds+.32,missed=false;
    const previous={Blue:-1,Red:-1};
    const pick=(pool:Unit[])=>pool[Math.floor(random()*pool.length)]!;
    while(blue.length&&red.length){
      const a=blue.filter(canFire),r=red.filter(canFire);
      if(!a.length&&!r.length)throw new RangeError('A battle needs a firing unit.');
      const fromBlue=!!a.length&&(!r.length||blueTurn);
      const team=fromBlue?'Blue':'Red',available=fromBlue?a:r;
      const shooter=pick(available.length>1?available.filter(u=>u.id!==previous[team]):available);
      previous[team]=shooter.id;
      const target=pick(fromBlue?red:blue);
      const end=at+.62+random()*.38;
      missed=!missed&&random()<.16;
      exchange(shooter,target,at,end,missed?0:damage(target,22+random()*29),events.length);
      blueTurn=!fromBlue;
      at=end+.76+random()*.89;
      if(fromBlue)red=living('Red');else blue=living('Blue');
    }
    // Hold for the last impact and any aircraft still falling. Round up to
    // a reachable slider tick, including odd-duration authored scenarios.
    let stop=events.at(-1)!.end+1.7;
    for(const u of units)if(airborne(u.kind)&&Number.isFinite(u.lost))stop=Math.max(stop,u.lost+4.2);
    sim.finish={winner:blue.length?'Blue':'Red',at:Math.ceil(stop)};
  }
  return sim;
}

export function snapshot(sim:Simulation,time:number) {
  const hp=sim.units.map(u=>u.hull);
  let blue=0,red=0;
  const impacts:Event[]=[];
  for(const phase of sim.phases){
    if(phase.at>time)break;
    for(const id of phase.repaired){
      const unit=sim.units[id]!;
      hp[id]=Math.min(unit.hull,hp[id]!+repairAmount(unit.side==='Blue'?phase.blue:phase.red));
    }
    for(const e of sim.events){
      if(e.at<phase.at||(phase!==sim.phases[3]&&e.at>=phase.at+sim.battle.seconds/4)||e.end>time)continue;
      impacts.push(e);hp[e.target]=hp[e.target]!-e.hit;
      if(e.hit>0) {
        const points=e.lost?3:1;
        if(sim.units[e.source]!.side==='Blue')blue+=points;else red+=points;
      }
    }
  }
  const bonus=sim.units.filter(u=>u.side==='Blue'&&u.kind===sim.battle.key&&hp[u.id]!>0).length*sim.battle.bonus;
  if(time>=durationOf(sim))blue+=bonus;
  return {hp,blue,red,bonus,impacts,phase:sim.phases[phaseAt(sim.battle,time)]!};
}

export function resultOf(sim:Simulation){
  const {blue,red}=snapshot(sim,durationOf(sim));
  const outcome=sim.finish?.winner??(blue===red?'Draw':blue>red?'Blue':'Red');
  return {blue,red,outcome} as const;
}

export interface Pose {x:number;y:number;z:number;yaw:number;bank:number;pitch:number;pace:number}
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
// Aircraft losses affect the score at the sampled hit. The subsequent fall
// is a replay effect only. Sample the same track for the map and renderer.
interface Landing {
  start:Pose; at:number; x:number; y:number; z:number; water:boolean; roll:number;
  bendX:number; bendZ:number;
}
const landings=new WeakMap<Simulation,Map<number,Landing>>();
export function airImpact(sim:Simulation,u:Unit){
  if(!airborne(u.kind)||!Number.isFinite(u.lost)||markFor(sim,u).independent)return;
  let cache=landings.get(sim);
  if(!cache){cache=new Map();landings.set(sim,cache);}
  const previous=cache.get(u.id);
  if(previous)return previous;
  const start=pose(sim,u,u.lost),b=sim.battle;
  const wet=sea(b),rotor=u.kind==='helicopter';
  const duration=Math.max(.1,Math.min(durationOf(sim)-u.lost-.68,Math.sqrt(Math.max(1,start.y)/5.4)));
  const at=u.lost+duration;
  const before=pose(sim,u,Math.max(0,u.lost-.05));
  const drift=duration*.76/.05;
  const x=start.x+(start.x-before.x)*drift,z=start.z+(start.z-before.z)*drift;
  const y=wet?water(x,z,at,b.id==='storm'):terrain(b,x,z);
  const roll=(rotor?.84:1.32)*(start.bank<0?-1:1);
  const landing={start,at,x,y,z,water:wet,roll,bendX:0,bendZ:0};
  // Prefer the original tangent. Only bend the visual path if another
  // model would occupy the same space during the descent. Compute once
  // per fallen actor, sharing the envelopes across candidate curves.
  const steps=Math.ceil(duration*20),frames:Bounds[][]=[];
  const clear=(path:Landing)=>{
    for(let i=1;i<=steps;i++){
      const f=i/steps,time=u.lost+duration*f;
      const box=envelope(u.kind,fallPose(path,f));
      const others=frames[i]??=sim.units.flatMap(v=>{
        if(v===u)return [];
        // Only consult already-started descents. Future losses can
        // never change a path the viewer has watched.
        const prior=v.lost<u.lost;
        if(prior&&(v.kind==='patrol'||time>=(airImpact(sim,v)?.at??Infinity)))return [];
        return [envelope(v.kind,pose(sim,v,prior?time:Math.min(time,v.lost)))];
      });
      if(others.some(other=>overlaps(box,other)))return false;
    }
    return true;
  };
  let selected=landing;
  if(!clear(landing)){
    search:for(const radius of [5,10,16,23,31,40]){
      for(let i=0;i<12;i++){
        const a=start.yaw+Math.PI/2+i*Math.PI*5/6;
        const bendX=radius*Math.cos(a),bendZ=-radius*Math.sin(a);
        const east=x+bendX,north=z+bendZ;
        if(Math.abs(east)>85||Math.abs(north)>64)continue;
        const surface=wet?water(east,north,at,b.id==='storm'):terrain(b,east,north);
        const path={...landing,x:east,z:north,y:surface,bendX,bendZ};
        if(clear(path)){selected=path;break search;}
      }
    }
  }
  cache.set(u.id,selected);
  return selected;
}
function fallPose(drop:Landing,f:number):Pose{
  const {start}=drop;
  const distance=f*(1-.24*f)/.76,fall=f*f,curve=fall*(3-2*f);
  return {
    x:start.x+(drop.x-start.x-drop.bendX)*distance+drop.bendX*curve,
    z:start.z+(drop.z-start.z-drop.bendZ)*distance+drop.bendZ*curve,
    y:start.y+(drop.y-start.y)*fall,yaw:start.yaw,pace:0,
    pitch:start.pitch*(1-f)-.91*f,bank:start.bank+drop.roll*fall,
  };
}
export function pose(sim:Simulation,u:Unit,time:number):Pose {
  // Strict inequality lets airImpact read the original pose at the loss.
  const drop=time>u.lost?airImpact(sim,u):undefined;
  if(drop)return fallPose(drop,Math.min(1,(time-u.lost)/(drop.at-u.lost)));
  const t=Math.min(time,u.lost), b=sim.battle, side=u.side==='Blue'?1:-1;
  const mark=markFor(sim,u),k=mark.rank,lost=Math.max(0,time-u.lost),p=t/b.seconds;
  const phase=sim.run*.37+battleIndex(b)*.64;
  const flight=airborne(u.kind),ship=naval(u.kind);
  // Projections use the stored task clocks. Only a two-sided practice trial
  // gets movement windows and a separate stopping line for each team.
  const route=mark.independent||flight?undefined:advanceAt(sim,u,t);
  let pace=route?.pace??1;
  let x=0,y=0,z=0,yaw=0,bank=0,pitch=0;
  if(flight&&u.kind!=='helicopter'){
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
      const mixed=b.blue.includes('helicopter')||b.red.includes('helicopter');
      ({x,y,z,yaw,bank,pitch}=flightPath(sim,u,t,mixed?Math.max(31,deck):deck,phase));
    }
  }else if(u.kind==='helicopter'){
    if(mark.independent){
      // A saved activity's local clock is allowed to stop for the entire task.
      const sweep=t*.093+phase+k*.8;
      x=-side*(25+15*Math.sin(sweep));z=mark.centre+1.25*Math.cos(sweep);
      y=(town(b)?18:15)+.72*Math.sin(t*.65+phase+k);
      yaw=(side===1?0:Math.PI)+.36*Math.sin(t*.17);bank=.08*Math.sin(t*.28);pitch=-.06;
    }else{
      ({x,y,z,yaw,bank,pitch,pace}=rotorPath(sim,u,t,phase));
    }
  }else if(ship){
    const fast=u.kind==='cutter',drift=fast?.85:.54;
    const start=49-(k%2?5:-3)-1.4*Math.sin(phase+k);
    const hold=(fast?17:u.kind==='carrier'?26:21)+1.8*(k%3);
    const length=route?start-hold:fast?99:72;
    const curve=(route?route.progress*2.35:.055*t)+phase+k*.49;
    x=side*((route?.progress??p)*length-start);
    z=mark.centre+drift*Math.sin(curve);
    yaw=Math.atan2(-drift*(route?2.35:.055*b.seconds)*Math.cos(curve),side*length);
    y=water(x,z,t,b.id==='storm')-.08-Math.min(4,lost*.28);
    bank=.04*Math.sin(t*1.3+phase)+Math.min(.38,lost*.054);pitch=.022*Math.sin(t*1.8+phase);
  }else{
    const convoy=['ridge','snow','outpost'].includes(b.id)&&side===1;
    const street=town(b);
    const start=(convoy?50:43)-(k%2?4.5:-3.5)-1.65*Math.sin(phase+k);
    const hold=17.5+(k%2?0:5.5)+(u.kind==='transport'?3:0)+3*Math.sin(phase+2.2*k+side*.65);
    const foot=route&&u.kind==='patrol';
    const length=route?(foot?1.05:start-hold):convoy?79:u.kind==='patrol'?47:51;
    const turn=(route?route.progress*2.1:.066*t)+phase+k*.24;
    x=side*((route?.progress??p)*length-start);
    z=street?mark.road:foot?mark.centre:mark.centre+.57*Math.sin(turn);
    yaw=Math.atan2(street||foot?0:-.57*(route?2.1:.066*b.seconds)*Math.cos(turn),side*length);
    if(street)y=.40;
    else{
      const half=u.kind==='patrol'?.7:2.2;
      const front=terrain(b,x+half,z),back=terrain(b,x-half,z);
      y=(front+back+2*terrain(b,x,z))*.25;
      pitch=Math.atan2(side*(front-back),2*half);
      bank=-side*Math.atan2(terrain(b,x,z+1.4)-terrain(b,x,z-1.4),2.8);
    }
  }
  return {x,y,z,yaw,bank,pitch,pace:time>=u.lost?0:pace};
}

interface Trace {from:Pose; to:Pose; swivel:number; patrol?:ReturnType<typeof patrolFrames>}
const traces=new WeakMap<Simulation,Map<Event,Trace>>();
// The camera, the 3D effects and the blueprint use one immutable pair of
// endpoints for each fictional exchange. The sample already decides its result.
function trace(sim:Simulation,e:Event):Trace {
  let cache=traces.get(sim);
  if(!cache){cache=new Map();traces.set(sim,cache);}
  const existing=cache.get(e);
  if(existing)return existing;
  const actor=sim.units[e.source]!,from=pose(sim,actor,e.at),to=pose(sim,sim.units[e.target]!,e.end);
  to.y+=e.hit?1.25:.3;
  if(!e.hit){to.x+=5;to.z+=5;}
  // Match the rendered group's YZX rotation on sloping ground.
  const localTip=(x:number,y:number,z:number)=>{
    const up=y*Math.cos(from.bank)-z*Math.sin(from.bank);
    const depth=y*Math.sin(from.bank)+z*Math.cos(from.bank);
    const forward=x*Math.cos(from.pitch)-up*Math.sin(from.pitch);
    from.x+=forward*Math.cos(from.yaw)+depth*Math.sin(from.yaw);
    from.y+=x*Math.sin(from.pitch)+up*Math.cos(from.pitch);
    from.z+=depth*Math.cos(from.yaw)-forward*Math.sin(from.yaw);
  };
  let swivel=0;
  let patrol:Trace['patrol'];
  if(actor.kind==='tank'||actor.kind==='rover'){
    const relative=Math.atan2(from.z-to.z,to.x-from.x)-from.yaw;
    // Keep the turning detail inside the model's reserved footprint.
    swivel=Math.max(-.27,Math.min(.27,Math.atan2(Math.sin(relative),Math.cos(relative))));
    const scale=actor.kind==='tank'?1:.79;
    const nose=(actor.kind==='tank'?6.186:4.9)*scale;
    localTip(nose*Math.cos(swivel),2.16*scale,-nose*Math.sin(swivel));
  }else if(actor.kind==='patrol'){
    patrol=patrolFrames(actor.id,from,to);
    Object.assign(from,patrol[0]!.tip);
  }else if(sim.battle.elimination&&(actor.kind==='frigate'||actor.kind==='cutter')){
    const scale=actor.kind==='frigate'?.96:.55;
    localTip(6.325*scale,1.73*scale,0);
  }else from.y+=airborne(actor.kind)?0:1.8;
  const result={from,to,swivel,patrol};
  cache.set(e,result);
  return result;
}

export function patrolExchange(sim:Simulation,e:Event){
  return trace(sim,e).patrol;
}

export function mountPose(sim:Simulation,u:Unit,t:number){
  const time=Math.min(t,u.lost);
  const e=sim.events.find(e=>e.source===u.id&&time>=e.at-.58&&time<=e.at+.46);
  if(!e)return {angle:0,recoil:0};
  const age=time-e.at;
  const blend=age<0?Math.min(1,(age+.58)/.46):Math.min(1,(.46-age)/.28);
  const angle=trace(sim,e).swivel*blend*blend*(3-2*blend);
  const recoil=age>0&&age<.34?.19*Math.sin(Math.PI*Math.sqrt(age/.34)):0;
  return {angle,recoil};
}

export function trajectory(sim:Simulation,e:Event,fraction:number) {
  const {from,to}=trace(sim,e);
  const t=Math.max(0,Math.min(1,fraction));
  return {x:from.x+(to.x-from.x)*t,y:from.y+(to.y-from.y)*t+(e.effect==='trail'?Math.sin(t*Math.PI)*6:0),
    z:from.z+(to.z-from.z)*t};
}
