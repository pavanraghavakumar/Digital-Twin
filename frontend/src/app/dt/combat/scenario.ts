// Presentation coordinates only. This replay is deliberately independent of the exercise feeds.
export const duration = 6;
export const rounds = 6;
export const units = [
  {name:'Atlas 1', side:'Blue', lane:19, offset:1},
  {name:'Atlas 2', side:'Blue', lane:2, offset:7},
  {name:'Atlas 3', side:'Blue', lane:-15, offset:0},
  {name:'Ember 1', side:'Red', lane:14, offset:5},
  {name:'Ember 2', side:'Red', lane:-3, offset:0},
  {name:'Ember 3', side:'Red', lane:-20, offset:6},
] as const;

export const moves = {
  press:{label:'Advance', cost:2, hint:'Score 2 if Red regroups.'},
  hold:{label:'Defend', cost:1, hint:'Score 1 if Red advances.'},
  rest:{label:'Regroup', cost:-2, hint:'Recover up to 2 energy.'},
} as const;
export type Move = keyof typeof moves;
export const actions = Object.keys(moves) as Move[];
export interface State { turn:number; blue:number; red:number; score:number; last?:Move }
export const opening: State = {turn:0,blue:4,red:4,score:0};
export interface Exchange { before:State; after:State; action:Move; response:Move; reason:string }

// An isolated game rule set, not the validated output of an exercise model.
function respond(s:State,action:Move):[Move,string] {
  if (s.red===0) return ['rest','Red has no energy left.'];
  if (action==='press' && (s.last==='press' || s.score>0 || s.red===1)) {
    return ['hold',s.red===1?'Red has only enough energy to defend.':
      s.last==='press'?'Red recognised a repeated advance.':'Red protected the crossing while behind.'];
  }
  if (s.red<2) return ['rest','Red needs energy for the next exchange.'];
  if (action==='rest') return ['press','Blue spent the turn recovering.'];
  if (action==='hold' && s.last==='hold') return ['rest','Red recognised consecutive defensive turns.'];
  if (s.red===2 && s.score<=0 && s.turn<rounds-1) return ['rest','Red conserved its remaining energy.'];
  return ['press','Red contested the crossing with its available energy.'];
}

export function exchange(s:State, action:Move):Exchange {
  if (s.turn>=rounds || moves[action].cost>s.blue) throw new RangeError('Unavailable action');
  const [response,reason] = respond(s,action);
  const points = (own:Move,other:Move) => own==='hold' && other==='press' ? 1 :
    own==='press' && other==='rest' ? 2 : 0;
  const after = {turn:s.turn+1,last:action,blue:Math.min(4,s.blue-moves[action].cost),
    red:Math.min(4,s.red-moves[response].cost),score:s.score+points(action,response)-points(response,action)};
  return {before:s,after,action,response,reason};
}

export function suggestions(s:State) {
  if (s.turn>=rounds) return [];
  return actions.filter(action => moves[action].cost<=s.blue).map(action => exchange(s,action))
    .sort((a,b)=>b.after.score-a.after.score || b.after.blue-a.after.blue);
}

export function scoreLabel(score:number) {
  return score===0?'Even':(score>0?'Blue':'Red')+' +'+Math.abs(score);
}

export function turnSummary(turn:Exchange) {
  const change=turn.after.score-turn.before.score;
  if(!change)return 'No points this turn.';
  return (change>0?'Blue':'Red')+(Math.abs(change)===2
    ?' earned 2 points by advancing during a regroup.'
    :' earned 1 point by defending against an advance.');
}

function smooth(t:number) {
  const n = Math.min(1,Math.max(0,t));
  return n*n*(3-2*n);
}

export function position(index:number, time:number, turn?:Exchange) {
  const unit = units[index]!;
  const sign = unit.side === 'Blue' ? -1 : 1;
  const move = sign<0 ? turn?.action : turn?.response;
  // Each crew rolls away separately, then brakes before the return.
  // The same endpoints keep consecutive saved turns continuous.
  const lag=((index+(turn?.before.turn??0))%3)*.16;
  const progress = smooth((time-(sign<0?0:1.6)-lag)/(2.4-lag*.5));
  const advance = (move==='press' ? 8 : move==='rest' ? -4 : 0) * progress * (1-smooth((time-4)/2));
  const shift = (turn?.before.score ?? 0) + ((turn?.after.score ?? 0)-(turn?.before.score ?? 0))*smooth((time-3)/3);
  return {x:sign*(23+unit.offset-advance)+shift*1.3, z:unit.lane};
}

export const flightTime=.55;
export const muzzleReach=6.186;
export function volley(turn:Exchange,red:boolean){
  const lane=turn.before.turn%3;
  const index=lane+(red?3:0),start=red?3.15:1.45;
  const a=position(index,start,turn);
  const b=position(lane+(red?0:3),start+flightTime,turn);
  // Put a ground strike on the far shoulder, clear of the other crew's
  // moving hull. A flash in this exercise never signifies a vehicle loss.
  const to={x:b.x+(red?6.8:-6.8),z:b.z+(lane===2?4.4:-4.4)};
  const sign=red?-1:1;
  const angle=Math.atan2((a.z-to.z)*sign,(to.x-a.x)*sign);
  const from={x:a.x+sign*muzzleReach*Math.cos(angle),z:a.z-sign*muzzleReach*Math.sin(angle)};
  return {index,start,angle,from,to};
}

// Authored visual cues are derived from the cursor, including after a backward seek.
// Keep the two effects independent when both sides move in the same turn.
export function cues(turn:Exchange|undefined,time:number) {
  if(!turn) return [];
  return [false,true].flatMap(red=>{
    const {index,start,from,to}=volley(turn,red),phase=time-start;
    if((red?turn.response:turn.action)!=='press' || phase<0 || phase>=3) return [];
    return [{red,phase,index,from,to}];
  });
}

// USGS 3DEP sampled north to south. Values are 4 cm steps above 2028 m.
export function heightField(grid:Uint8Array) {
  if(grid.length!==161*161) throw new Error('Incomplete terrain tile');
  const index=(v:number)=>Math.max(0,Math.min(160,(v+230)*160/460));
  const centre=grid[80*161+80]!;
  return (x:number,z:number) => {
    const u=index(x),v=index(z),i=Math.min(159,Math.floor(u)),j=Math.min(159,Math.floor(v));
    const blend=(k:number)=>grid[k]!*(1-(u-i))+grid[k+1]!*(u-i);
    return (blend(j*161+i)*(1-(v-j))+blend((j+1)*161+i)*(v-j)-centre)*.04;
  };
}
