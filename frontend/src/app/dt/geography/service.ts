import { HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, EMPTY, expand, map, of, reduce, timeout } from 'rxjs';
import { InvalidPayload } from '../../core/identity';
import { SessionStore } from '../../core/session';
import { ScopedApi, part, type Query } from '../api';
import type { ListAreasResponse, GetAreaSceneResponse, SceneTracksResponse, GetSceneResponse, ListScenesResponse } from '../../core/openapi';
import type { Fix, Mode, Preset, Scene } from './playback';

export type Area = ListAreasResponse['items'][number];
type Page<T> = Omit<ListAreasResponse,'items'> & {items:T[]};
export type AreaSnapshot = GetAreaSceneResponse;
type Catalogue = ListScenesResponse & {generation:string;data_origin:string;items:{id:string;version:string;domain:string}[]};
export interface Bookmark {selected:string|null;area:string;query:string;mode:Mode;cursor:number;preset:Preset;layers:string[]}
export const restricted=(err:unknown)=>err instanceof HttpErrorResponse&&[401,403,404,409].includes(err.status);

@Injectable({providedIn:'root'})
export class DtGeographyService {
  private readonly api=inject(ScopedApi);
  private readonly session=inject(SessionStore);
  private readonly memory=new Map<string, Bookmark>();
  constructor(){this.session.accessLost.subscribe(()=>this.memory.clear());}
  private key(){const g=this.api.current();return g.exercise+'/'+g.generation;}
  remember(m:Bookmark){if(this.session.scope())this.memory.set(this.key(),m);}
  recall(){return this.memory.get(this.key());}
  forget(){this.memory.clear();}
  private all<T>(path:string,params:Query={}):Observable<T[]> {
    const generation=this.api.current().generation;
    const seen=new Set<string>();
    const fetchPage=(cursor?:string)=>this.api.get<Page<T>>(path,{...params,limit:'200',...(cursor?{cursor}:{})}).pipe(timeout(15000));
    return fetchPage().pipe(
      expand(page=>{
        if(page.generation!==generation || !Array.isArray(page.items) || this.api.current().generation!==generation)
          throw new InvalidPayload();
        if(!page.next_cursor)return EMPTY;
        if(seen.has(page.next_cursor)||seen.size>=200)throw new InvalidPayload();
        seen.add(page.next_cursor);
        return fetchPage(page.next_cursor);
      }),
      reduce((all:T[],page)=>all.concat(page.items),[]),
    );
  }
  areas(){return this.all<Area>('/areas');}
  snapshot(area:string) {
    return this.api.get<AreaSnapshot>('/areas/'+part(area)+'/scene').pipe(timeout(12000),map(s=>{
      if(!Array.isArray(s.records)||!Number.isFinite(Date.parse(s.exercise_xt))||s.area_id!==area) throw new InvalidPayload();
      return s;
    }));
  }
  catalogue(){return this.api.get<Catalogue>('/scenes').pipe(timeout(12000),map(x=>{
    if(!Array.isArray(x.items))throw new InvalidPayload();
    return x.items;
  }));}
  detail(id:string,version:string){
    return this.api.get<GetSceneResponse & Scene>('/scenes/'+part(id)).pipe(timeout(15000),map((scene):Scene=>{
      if(scene.id!==id||scene.version!==version||!Array.isArray(scene.actors)||!Array.isArray(scene.families)
        || !scene.actors.length || scene.duration<=0 || !Number.isFinite(Date.parse(scene.start_xt))) throw new InvalidPayload();
      return scene;
    }));
  }
  tracks(scene:Scene,asOf:string) {
    const start=Date.parse(scene.start_xt),to=Math.min(Date.parse(asOf),start+scene.duration*scene.scale*1000);
    if(to<start)return of<Fix[]>([]);
    return this.all<SceneTracksResponse['items'][number]>('/scenes/'+part(scene.id)+'/tracks',{from_xt:scene.start_xt,
      to_xt:new Date(to).toISOString(),at_xt:asOf,include_history:'true'}).pipe(map(rows=>{
        return rows.map((r):Fix=>{
          if(!r.report_id||!r.observed_xt||!r.received_xt||!Number.isFinite(Date.parse(r.observed_xt))
            ||!Number.isFinite(Date.parse(r.received_xt))||Date.parse(r.received_xt)>Date.parse(asOf)
            ||Date.parse(r.observed_xt)>Date.parse(r.received_xt))throw new InvalidPayload();
          const withdrawn=r.withdrawn_xt;
          if(withdrawn!=null&&(!Number.isFinite(Date.parse(withdrawn))||
              Date.parse(withdrawn)<Date.parse(r.received_xt)||Date.parse(withdrawn)>Date.parse(asOf)))
            throw new InvalidPayload();
          const yaw=r.orientation['yaw'];
          return {...r,source:r.source??'Unknown',report_id:r.report_id,observed_xt:r.observed_xt,
            received_xt:r.received_xt,orientation:yaw===undefined?null:{yaw}};
        });
      }));
  }
}
