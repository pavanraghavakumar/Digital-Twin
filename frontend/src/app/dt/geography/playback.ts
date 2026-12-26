/** All visual systems sample this read-only monotonic cursor. Times are presentation seconds. */
export type PlaybackKind = 'track' | 'run' | 'lantern' | 'scripted';
export type Mode = 'live' | 'track' | 'scripted';
export const speeds = [0.5, 1, 2, 4] as const;
export class PlayerClock {
  position = 0;
  rate: number = 1;
  playing = false;
  private since = 0;
  private offset = 0;
  readonly events: number[];
  constructor(readonly kind: PlaybackKind, readonly identity: string, readonly duration: number,
              events: readonly number[], private readonly now = () => performance.now()) {
    if (!identity || !Number.isFinite(duration) || duration < 0) throw new Error('Invalid playback source');
    this.events = [...new Set([0, ...events, duration])].filter(t => t >= 0 && t <= duration).sort((a,b) => a-b);
  }
  get exerciseSeconds() { return this.position * (this.kind === 'track' || this.kind === 'scripted' ? 30 : 60); }
  get eventIndex() { return this.events.filter(e => e <= this.position).length - 1; }
  tick() {
    if (this.playing) {
      this.position = Math.min(this.duration, this.offset + Math.max(0,this.now()-this.since)*this.rate/1000);
      if (this.position >= this.duration) this.playing = false;
    }
    return this.position;
  }
  play() {
    if (this.playing || this.position >= this.duration) return;
    this.offset = this.position;
    this.since = this.now();
    this.playing = true;
  }
  pause() { this.tick(); this.playing = false; }
  seek(value:number) {
    if (!Number.isFinite(value)) throw new Error('Invalid time');
    this.position = this.offset = Math.max(0,Math.min(this.duration,value));
    this.since = this.now();
    if (this.position === this.duration) this.playing = false;
  }
  speed(value:number) {
    if (!(speeds as readonly number[]).includes(value)) throw new Error('Unsupported speed');
    this.seek(this.tick());
    this.rate = value;
  }
  step(direction:1|-1) {
    this.pause();
    const choices = direction === 1 ? this.events : [...this.events].reverse();
    this.seek(choices.find(t => (t-this.position)*direction > .00001) ?? (direction === 1 ? this.duration : 0));
  }
  reset() { this.playing=false; this.rate=1; this.seek(0); }
}

export type Point = [number,number,number];
export type Pose = [number,number,number,number];
export type Preset = 'Low'|'Medium'|'High';
export type Detail = 'near'|'medium'|'far'|'proxy';
export interface Part { shape:'box'|'cone'|'tube'|'wheel'|'ball'; at:Point; size:Point; color:string; joint:string; detail:Detail }
export interface Family {
  model_key:string; family:string; fallback_label:string; category:string; revision:string; owner:string; approval:string; usage_rights:string;
  bounds:[Point,Point]; parts:Part[]; anchors:Record<string,Point>; sha256:string;
  levels:Record<Detail,{triangles:number;parts:number;sha256:string}>;
}
export interface State {
  at:number;duration:number;start:Pose;end:Pose;clip:string;caption:string;still:string;
  parent:string|null;attachment:string|null;visible:boolean;source_ref:string;
}
export interface Actor {
  actor_key:string;model_key:string;role:string;team:string;tint:string;height:number;
  basis:'recorded'|'decorative';exercise_ref:string|null;states:State[];
}
export interface Scene {
  data_origin:string;id:string;area:string;name:string;domain:string;version:string;generation:string;
  start_xt:string;duration:number;scale:number;return_track?:State[];actors:Actor[];families:Family[];layers:string[];exercise:string;
}
export interface Fix {
  report_id:string;source:string;observed_xt:string;received_xt:string;
  x_m:number|null;y_m:number|null;z_m:number|null;orientation:{yaw:number}|null;
  motion_state:string;area_id:string|null;exercise_ref:string;entity_id:string;
  external_ref?:string;withdrawn_xt?:string|null;withdrawn?:boolean;discontinuity?:boolean;receipt_seq?:number;
}
export interface Position {
  pose:Pose|null;reported:Pose|null;fix:Fix|null;gap:string;illustrative:boolean;moving:boolean;
}
export interface Visual {
  actor:Actor;model:Family;state:State;pose:Pose|null;visible:boolean;phase:number;
  caption:string;field:Position|null;animate:boolean;
}
export function interpolate(a:Pose,b:Pose,f:number):Pose {
  const fraction=Math.min(1,Math.max(0,f));
  return [a[0]+(b[0]-a[0])*fraction,a[1]+(b[1]-a[1])*fraction,a[2]+(b[2]-a[2])*fraction,
    (a[3]+((b[3]-a[3]+540)%360-180)*fraction+360)%360];
}
export function relative(parent:Pose,anchor:Point,local:Pose):Pose {
  const x=local[0]+anchor[0],y=local[1]+anchor[1],yaw=parent[3]*Math.PI/180;
  return [parent[0]+x*Math.cos(yaw)+y*Math.sin(yaw),parent[1]+y*Math.cos(yaw)-x*Math.sin(yaw),
          parent[2]+anchor[2]+local[2],(local[3]+parent[3])%360];
}
export function stateAt(actor:Actor,t:number) {
  const state=[...actor.states].reverse().find(s=>s.at<=t);
  if(!state) throw new Error('Missing initial pose');
  return state;
}
function coordinates(fix:Fix):Pose|null {
  const {x_m:x,y_m:y,z_m:z,orientation:o}=fix;
  return x===null||y===null||z===null||!o||![x,y,z,o.yaw].every(Number.isFinite)?null:[x,y,z,o.yaw];
}

export function withdrawnAt(fix:Fix,instant:number):boolean {
  return !!fix.withdrawn || fix.motion_state==='withdrawn' ||
    (fix.withdrawn_xt!=null && Date.parse(fix.withdrawn_xt)<=instant);
}

/** Match the picture's source_event_key ordering, including when insertion order differs. */
function eventOrder(a:Fix,b:Fix) {
  if(a.external_ref!==undefined&&b.external_ref!==undefined) {
    const left=a.source+'/'+a.external_ref, right=b.source+'/'+b.external_ref;
    if(left!==right)return left<right?-1:1;
  }
  return (a.receipt_seq??0)-(b.receipt_seq??0);
}

export function receiptEvents(fixes:readonly Fix[],startXt:string,scale:number) {
  const start=Date.parse(startXt);
  return fixes.flatMap(f=>f.withdrawn_xt?[f.received_xt,f.withdrawn_xt]:[f.received_xt])
    .map(stamp=>(Date.parse(stamp)-start)/(scale*1000));
}

/** A late receipt is visible to history only once received. Never extrapolate beyond fixes. */
export function position(fixes:readonly Fix[], area:string, instant:number,
                         options:{staleMs?:number;offline?:boolean;reduced?:boolean;fresh?:boolean;advanceMs?:number}={}):Position {
  const eligible=fixes.filter(f=>Date.parse(f.received_xt)<=instant && Date.parse(f.observed_xt)<=Date.parse(f.received_xt));
  const timeline = [...new Map(eligible.map(f=>[f.report_id,f])).values()].sort((a,b)=>
    Date.parse(a.observed_xt)-Date.parse(b.observed_xt) || Date.parse(a.received_xt)-Date.parse(b.received_xt)
    || eventOrder(a,b));
  const last=timeline.at(-1);
  const empty={pose:null,reported:null,fix:last??null,illustrative:false,moving:false};
  if(!last) return {...empty,gap:'No confirmed position'};
  if(last.area_id!==area||withdrawnAt(last,instant)) return {...empty,gap:'Position withdrawn or outside this area'};
  const reported=coordinates(last);
  if(!reported) return {...empty,gap:'Unspecified position'};
  const held={pose:reported,reported,fix:last,illustrative:false,moving:false};
  const age=instant-Date.parse(last.observed_xt),limit=options.staleMs??300000;
  if(options.offline) return {...held,gap:'Connection interrupted'};
  if(age>limit || options.fresh===false) return {...held,gap:'Stale report'};
  const previous=[...timeline].reverse().find(f=>Date.parse(f.observed_xt)<Date.parse(last.observed_xt)&&Date.parse(f.received_xt)<=Date.parse(last.received_xt));
  if(last.discontinuity || ['jump','teleport'].includes(last.motion_state)) return {...held,gap:'Break in position history'};
  if(!previous) return {...held,gap:''};
  const origin=coordinates(previous);
  const delta=Date.parse(last.observed_xt)-Date.parse(previous.observed_xt);
  if(!origin || previous.area_id!==area || withdrawnAt(previous,instant) || delta>limit)
    return {...held,gap:'Break in position history'};
  if(options.reduced)return {...held,gap:''};
  const f=Math.max(0,Math.min(1,(age+Math.max(0,options.advanceMs??0))/delta));
  const pose=interpolate(origin,reported,f);
  const illustrative=pose.some((n,i)=>Math.abs(n-reported[i]!)>.00001);
  return {...held,pose,illustrative,moving:illustrative&&last.motion_state==='moving',gap:''};
}

export class SceneIndex {
  readonly models:Map<string,Family>;
  readonly actors:Map<string,Actor>;
  readonly tracks = new Map<string,Fix[]>();
  readonly events:number[];
  constructor(readonly scene:Scene,fixes:readonly Fix[]=[]) {
    this.models=new Map(scene.families.map(f=>[f.model_key,f]));
    this.actors=new Map(scene.actors.map(a=>[a.actor_key,a]));
    if(this.models.size!==scene.families.length || this.actors.size!==scene.actors.length
       || scene.data_origin!=='synthetic' || !Number.isFinite(Date.parse(scene.start_xt))) throw new Error('Invalid catalogue');
    for(const f of fixes) {
      const row=this.tracks.get(f.exercise_ref)??[];
      row.push(f);
      this.tracks.set(f.exercise_ref,row);
    }
    this.events=[...new Set(scene.actors.flatMap(a=>a.states.map(s=>s.at)))].sort((a,b)=>a-b);
  }
  sample(t:number, mode:Mode, area:string, opts:{offline?:boolean;reduced?:boolean;
    work?:Map<string,string>;current?:Map<string,Fix|null>;fresh?:Map<string,boolean>;advanceMs?:number;paused?:boolean;confirmedMs?:number}={}):Visual[] {
    const sampled=new Map<string,Visual>();
    // The accessible still changes at a cue, never continuously between cues.
    const stillTime=opts.reduced&&t<this.scene.duration?
      this.events.reduce((last,cue)=>cue<=t?cue:last,0):t;
    const instant=opts.confirmedMs??(Date.parse(this.scene.start_xt)+t*this.scene.scale*1000);
    const seen=new Set<string>();
    const resolve=(key:string):Visual=>{
      const known=sampled.get(key);
      if(known) return known;
      if(seen.has(key)) throw new Error('Attachment cycle');
      seen.add(key);
      const actor=this.actors.get(key);
      if(!actor) throw new Error('Missing actor');
      const model=this.models.get(actor.model_key);
      if(!model) throw new Error('Missing model');
      const decorative=actor.basis==='decorative';
      const scripted=mode==='scripted'||decorative;
      const current=opts.current?(opts.current.get(key)??null):undefined;
      const track=this.tracks.get(key)??[];
      // A live snapshot has already resolved corrections, conflicts and withdrawals.
      // Other observations can supply the previous endpoint, never replace that winner.
      const candidates=current===undefined?track:current?
        [...track.filter(f=>f.entity_id===current.entity_id&&Date.parse(f.observed_xt)<Date.parse(current.observed_xt)),current]:[];
      const field=scripted?null:position(candidates,area,instant,
        {offline:opts.offline,reduced:opts.reduced||opts.paused||t>=this.scene.duration,fresh:opts.fresh?.get(key),advanceMs:opts.advanceMs});
      const confirmed=field?.fix ? Math.max(0,(Date.parse(field.fix.observed_xt)-Date.parse(this.scene.start_xt))/30000) : 0;
      const state=stateAt(actor,scripted?t:confirmed);
      const poseTime=opts.reduced?(scripted?stillTime:confirmed):t+(opts.advanceMs??0)/(this.scene.scale*1000);
      const phase=Math.max(0,Math.min(state.duration,poseTime-state.at));
      let pose:Pose|null=field?field.pose:interpolate(state.start,state.end,phase/state.duration);
      let visible=state.visible;
      if(state.parent && scripted) {
        const parent=resolve(state.parent);
        const anchor=parent.model.anchors[state.attachment??''];
        if(!anchor) throw new Error('Unknown attachment');
        visible=visible&&parent.visible;
        pose=parent.pose&&pose ? relative(parent.pose,anchor,pose) : null;
      }
      const work=opts.work?.get(key);
      const missingWork=!!field&&!!opts.work&&work!==state.caption;
      const caption=field&&!field.pose?'Unknown · '+field.gap:missingWork?(work??'Unknown · no matching current work report'):
        (opts.reduced?state.still:state.caption);
      const active=!missingWork&&!opts.paused&&!opts.offline&&!opts.reduced&&t<this.scene.duration&&(!field||(!field.gap&&!!field.pose&&
        (field.moving||field.fix?.motion_state==='working')));
      const result={actor,model,state,pose,visible:visible&&!!pose,caption,field,phase,animate:active};
      sampled.set(key,result);
      seen.delete(key);
      return result;
    };
    return this.scene.actors.map(a=>resolve(a.actor_key));
  }
}
