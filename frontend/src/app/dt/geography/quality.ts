import type {Detail, Preset, Visual} from './playback';
export const limits = {
  Low:{triangles:250000,calls:180,edge:1024,memory:256,people:8,vehicles:6,ratio:.8},
  Medium:{triangles:600000,calls:350,edge:2048,memory:512,people:16,vehicles:12,ratio:1.25},
  High:{triangles:1200000,calls:600,edge:4096,memory:1024,people:32,vehicles:24,ratio:1.8}
};
export const reductions=['Full','Simpler reflections','Contact shadows','Fewer particles','Simpler surfaces','Reduced resolution'];
export interface Metrics {
  preset:Preset; calls:number;triangles:number;resourceBytes:number;people:number;vehicles:number;
  proxy:number;renderBytes:number;textureBytes:number;objects:number;reduction:number;
}
export function assignDetails(view:{item:Visual;distance:number}[],preset:Preset,selected:string|null) {
  const result=new Map<string,Detail>();
  const available={person:limits[preset].people,vehicle:limits[preset].vehicles};
  for(const {item,distance} of [...view].sort((a,b)=>
    Number(b.item.actor.actor_key===selected)-Number(a.item.actor.actor_key===selected)||a.distance-b.distance)) {
    const key=item.actor.actor_key, group=item.model.category;
    let level:Detail=key===selected?'near':distance<28?'near':distance<92?'medium':'far';
    if(group==='person'||group==='vehicle') {
      if(available[group]--<=0) level='proxy';
    }
    result.set(key,level);
  }
  return result;
}
export function withinBudget(m:Metrics) {
  const l=limits[m.preset];
  return m.calls<=l.calls && m.triangles<=l.triangles && m.resourceBytes<=l.memory*2**20
    && m.people<=l.people && m.vehicles<=l.vehicles;
}
export class AdaptiveDetail {
  preset:Preset='Medium';
  reduction=0;
  private highCost=0;
  private fast=0;
  profiled=false;
  readonly transitions:string[]=[];
  private record(why:string) {
    this.transitions.unshift(this.preset+' · '+reductions[this.reduction]+' · '+why);
    this.transitions.length=Math.min(20,this.transitions.length);
  }
  set(preset:Preset) {
    if(preset==='High'&&!this.profiled)return false;
    this.preset=preset;
    this.reduction=preset==='Low'?3:0;
    this.highCost=this.fast=0;
    this.record('Manual selection');
    return true;
  }
  observe(ms:number,metrics:Metrics) {
    const fits=withinBudget(metrics);
    this.fast=fits&&ms<34?this.fast+1:0;
    this.highCost=!fits||ms>50?this.highCost+1:0;
    if(this.fast>=30)this.profiled=true;
    if(this.highCost>=12&&this.reduction<5) {
      this.reduction++;
      this.highCost=0;
      this.record(fits?'Sustained slow frames':'Resource budget');
      return true;
    }
    return false;
  }
}
