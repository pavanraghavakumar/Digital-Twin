import { catchError, forkJoin, map, of, switchMap, throwError, type Observable } from 'rxjs';
import type { AreaSnapshot, DtGeographyService } from './service';
import type { Fix, Scene } from './playback';

type AreaApi = Pick<DtGeographyService,'snapshot'|'catalogue'|'detail'|'tracks'>;
interface AreaLoad {
  snapshot:AreaSnapshot;
  scene:Scene|null;
  fixes:Fix[];
  unavailable:boolean;
}

function fallback(snapshot:AreaSnapshot,unavailable=false):AreaLoad {
  return {snapshot,scene:null,fixes:[],unavailable};
}

/** Publish a complete snapshot and its time-bounded evidence together. */
export function loadArea(api:AreaApi,area:string,saved:Scene|null):Observable<AreaLoad> {
  return api.snapshot(area).pipe(switchMap(snapshot=>{
    if(!snapshot.scene_id||snapshot.scene_id==='lantern-basin'||snapshot.code==='unspecified')return of(fallback(snapshot));
    const canReuse=saved&&saved.generation===snapshot.generation&&saved.id===snapshot.scene_id&&
      saved.area===snapshot.code&&saved.version===snapshot.version;
    const detail=canReuse?of(saved):api.catalogue().pipe(switchMap(all=>{
      const item=all.find(row=>row.id===snapshot.scene_id);
      return item?api.detail(item.id,item.version):of(null);
    }));
    return detail.pipe(
      switchMap(scene=>{
        if(!scene||scene.area!==snapshot.code)return of(fallback(snapshot,true));
        return forkJoin({snapshot:of(snapshot),scene:of(scene),fixes:api.tracks(scene,snapshot.exercise_xt),
          unavailable:of(false)});
      }),
      catchError((err:unknown)=>{
        const status=typeof err==='object'&&err&&'status' in err?err.status:undefined;
        // A scoped 404 can also mean revoked access. Verify the area again before
        // retaining markers. No cached detail survives an access or generation error.
        if(status===404)return api.snapshot(area).pipe(map(fresh=>fallback(fresh,true)));
        if(status===401||status===403||status===409||saved)return throwError(()=>err);
        return of(fallback(snapshot,true));
      })
    );
  }));
}
