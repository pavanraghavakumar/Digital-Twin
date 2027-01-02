import { HttpClient, HttpContext, HttpErrorResponse, HttpEventType } from '@angular/common/http';
import { Injectable, Pipe, PipeTransform, inject } from '@angular/core';
import { EMPTY, Observable, defer, expand, filter, map, reduce, switchMap, tap, timeout } from 'rxjs';
import { EDIT_TAG } from '../core/api';
import { InvalidPayload } from '../core/identity';
import { ScopeGrant, SessionStore } from '../core/session';
import { ExerciseMenu } from '../core/exercise-menu';
import { ExerciseCalendar, exerciseLabel, type CalendarOffset } from './exercise-time';
import type {
  ListExercisesResponse, ManageExercisesResponse, GetExerciseStatusResponse, ImportPackageResponse,
  GetFeedResponse, OpenExerciseResponse, CloseExerciseResponse, ResetExerciseResponse, ResetDemoResponse,
  SetPausePointsData, SetFeedSpeedData, ResetExerciseData, ResetDemoData,
} from '../core/openapi';

export type Exercise = ListExercisesResponse['items'][number];
export type Management = ManageExercisesResponse['items'][number];
export type ExerciseStatus = GetExerciseStatusResponse;
export type Feed = GetFeedResponse;
export type Target = Pick<Exercise, 'id'|'generation'|'name'|'version'>;
export type Query = Record<string,string>;
type Row = Exercise | Management;
interface Listing {items:Row[]; total:number; next_cursor:string|null}
export const base = '/api/v1';
export const exerciseUrl = (id: string) => base + '/dt/exercises/' + encodeURIComponent(id);
export const part = encodeURIComponent;

export function synthetic<T extends { data_origin?: string }>(payload:T):T {
  if (payload?.data_origin !== 'synthetic') throw new InvalidPayload();
  return payload;
}

export function scoped<T extends { data_origin?:string; generation:string }>(value:T, generation:string) {
  if (synthetic(value).generation !== generation) throw new HttpErrorResponse({
    status:409, error:{code:'STALE_GENERATION'},
  });
  return value;
}

export function writeOptions(generation?:string, version?:number) {
  const headers: Record<string,string> = {'Idempotency-Key':crypto.randomUUID()};
  if (generation) headers['X-Generation'] = generation;
  const context = new HttpContext();
  if (version !== undefined) context.set(EDIT_TAG, '"' + version + '"');
  return {headers,context};
}

export function confirmed<T extends {data_origin?: string}>(result:T) { return synthetic(result); }

@Pipe({name:'xt',pure:false})
export class XtPipe implements PipeTransform {
  private readonly calendar = inject(ExerciseCalendar);
  private last?: {instant:unknown;seconds:boolean;offset:CalendarOffset;date:boolean;label:string};
  transform(instant: string | number | null | undefined, seconds=false, offset:CalendarOffset=this.calendar.offset(), date=false) {
    const old=this.last;
    if(old && old.instant===instant && old.seconds===seconds && old.offset===offset && old.date===date)return old.label;
    const label=exerciseLabel(instant,offset,seconds,date);
    this.last={instant,seconds,offset,date,label};
    return label;
  }
}

@Pipe({name:'label'})
export class LabelPipe implements PipeTransform {
  transform(code: unknown):string {
    if (code == null || code === '') return 'Unknown';
    return String(code).replace(/_/g,' ').replace(/\b\w/g, c => c.toUpperCase());
  }
}

@Injectable({providedIn:'root'})
export class ScopedApi {
  readonly store = inject(SessionStore);
  private readonly http = inject(HttpClient);
  current():ScopeGrant {
    const scope = this.store.scope();
    if (!scope) throw new InvalidPayload();
    return scope;
  }
  allows(permission:string) {return !!this.store.scope()?.permissions.includes(permission);}
  private owned<T>(request:Observable<T>) {
    // Angular's HTTP interceptor first runs at subscription. Pin the earlier
    // construction context too, including a leave and return to the same scope.
    const owner=this.store.revision;
    return defer(()=>{
      if (owner!==this.store.revision) throw new HttpErrorResponse({
        status:409,error:{code:'ACCESS_CONTEXT_CHANGED'},
      });
      return request;
    });
  }
  get<T extends {data_origin?:string;generation:string}>(path:string, params:Query={}) {
    const {exercise,generation} = this.current();
    return this.owned(this.http.get<T>(exerciseUrl(exercise) + path, {params,headers:{'X-Generation':generation}}))
      .pipe(map(payload => scoped(payload,generation)));
  }
  post<T extends {data_origin?:string;generation:string}>(path:string, body:unknown, version?:number) {
    const {exercise,generation} = this.current();
    return this.owned(this.http.post<T>(exerciseUrl(exercise) + path,body,writeOptions(generation,version)))
      .pipe(timeout(15_000),map(payload=>scoped(payload,generation)));
  }
}

@Injectable({providedIn:'root'})
export class DtExerciseService {
  private readonly http = inject(HttpClient);
  private readonly api = inject(ScopedApi);
  private readonly menu = inject(ExerciseMenu);
  private readonly calendar = inject(ExerciseCalendar);

  list(cursor?:string) {
    return this.http.get<ListExercisesResponse>(base+'/dt/exercises',{params:cursor ? {cursor} : {}})
      .pipe(map(confirmed));
  }
  management(cursor?:string) {
    return this.http.get<ManageExercisesResponse>(base+'/admin/exercises',{params:cursor ? {cursor} : {}})
      .pipe(map(confirmed));
  }
  directory(management:boolean) {
    const fetch = (cursor?:string):Observable<Listing> => management ? this.management(cursor) : this.list(cursor);
    const seen = new Set<string>();
    return fetch().pipe(
      expand(page => {
        if (!page.next_cursor) return EMPTY;
        if (seen.has(page.next_cursor)) throw new InvalidPayload();
        seen.add(page.next_cursor);
        return fetch(page.next_cursor);
      }),
      map(page => page.items),
      reduce((rows,items) => rows.concat(items), [] as Row[]),
      tap(rows => {
        if (rows.some(row => !row.id || !row.generation || !row.name || !row.code || !Number.isInteger(row.version)) ||
            new Set(rows.map(row => row.id)).size!==rows.length) throw new InvalidPayload();
        if (!management) this.menu.directory(rows);
      }),
    );
  }

  // Re-read the exact confirmation targets before sending a reset. The server also
  // checks versions atomically in case another writer acts after this read.
  private recheck(targets:Target[], management:boolean, wholeDemo:boolean) {
    return this.directory(management).pipe(timeout(10_000),tap(rows=>{
      if ((wholeDemo && targets.length!==rows.length) || targets.some(t=>!rows.some(row=>
        t.id===row.id && t.name===row.name && t.version===row.version && t.generation===row.generation))) {
        throw new HttpErrorResponse({status:409,error:{code:'TARGET_CHANGED'}});
      }
    }));
  }

  status() {
    return this.api.get<ExerciseStatus>('/status').pipe(map(value => {
      if (value.id !== this.api.current().exercise || !Number.isSafeInteger(value.seq) || value.seq < 0 ||
          !Number.isFinite(Date.parse(value.clock_xt)) || !value.feed || !Array.isArray(value.views)) throw new InvalidPayload();
      scoped(value.feed,value.generation);
      this.calendar.set(value.generation, value.feed.calendar_offset_ms);
      this.menu.status(value);
      return value;
    }));
  }
  open(target:Target, action:'open'|'close') {
    return this.http.post<OpenExerciseResponse|CloseExerciseResponse>(exerciseUrl(target.id)+'/'+action, {},
      writeOptions(target.generation,target.version)).pipe(timeout(15_000),map(confirmed));
  }
  upload(file:File, target?:Target) {
    const options = writeOptions(target?.generation);
    return this.http.post<ImportPackageResponse>(base+'/dt/packages',file,{
      ...options,headers:{...options.headers,'Content-Type':'application/zip'},
      observe:'events',reportProgress:true,
    }).pipe(timeout(120_000),
      filter(e => e.type === HttpEventType.UploadProgress || e.type === HttpEventType.Response),
      map(e => {
        if (e.type === HttpEventType.UploadProgress) return {progress:e.total ? Math.floor(100*e.loaded/e.total) : null, result:null};
        if (!e.body) throw new InvalidPayload();
        return {progress:100,result:confirmed(e.body)};
      }));
  }
  getFeed(target:Target) {
    return this.http.get<Feed>(exerciseUrl(target.id)+'/feed',{headers:{'X-Generation':target.generation}})
      .pipe(map(value => scoped(value,target.generation)));
  }
  feed(target:Target, version:number, action:'start'|'pause'|'speed'|'pause-points',
       body:SetFeedSpeedData['body'] | SetPausePointsData['body'] | Record<string,never> = {}) {
    const method = action==='start' || action==='pause' ? 'POST' : 'PUT';
    return this.http.request<Feed>(method,exerciseUrl(target.id)+'/feed/'+action,
      {...writeOptions(target.generation,version),body}).pipe(timeout(15_000),map(value => scoped(value,target.generation)));
  }
  reset(target:Target, management:boolean) {
    const body:ResetExerciseData['body'] = {confirm:target.name};
    return this.recheck([target],management,false).pipe(switchMap(()=>
      this.http.post<ResetExerciseResponse>(exerciseUrl(target.id)+'/feed/reset', body,
        writeOptions(target.generation,target.version)).pipe(timeout(120_000),map(confirmed))));
  }
  resetDemo(targets:Target[]) {
    const body:ResetDemoData['body'] = {confirm:targets.map(({id,name,generation,version}) => ({id,name,generation,version}))};
    return this.recheck(targets,true,true).pipe(switchMap(()=>
      this.http.post<ResetDemoResponse>(base+'/admin/demo/reset',body,writeOptions())
        .pipe(timeout(120_000),map(confirmed))));
  }
}
