import { InvalidPayload } from '../../core/identity';
import type { GetInformationSnapshotResponse as Snapshot, Record as Entry } from '../../core/openapi';

export const statuses=['available','limited','unavailable','unknown'] as const;

const count=(n:number)=>Number.isSafeInteger(n) && n>=0;
const coordinate=(n:number|null)=>n!==null && Number.isFinite(n) && Math.abs(n)<=1_000_000;

/** The same receipt drives the list, status totals and map, over HTTP or the live stream. */
export function verifiedSnapshot(data:Snapshot,replay:number|null){
  if(!count(data.seq) || !count(data.as_of_seq) || data.replay!==(replay!==null) ||
      data.as_of_seq!==(replay??data.seq) || data.as_of_seq>data.seq ||
      !Number.isFinite(Date.parse(data.as_of_at)) || !Array.isArray(data.items) || !Array.isArray(data.areas) ||
      !count(data.total) || data.total<data.items.length || !data.counts || !count(data.stale) || !count(data.conflicts) ||
      (data.next_transition_at!=null && !Number.isFinite(Date.parse(data.next_transition_at))))throw new InvalidPayload();

  const ids=new Set<string>(), keys=new Set<string>();
  const visible={available:0,limited:0,unavailable:0,unknown:0};
  let stale=0, conflicts=0;
  for(const row of data.items){
    if(!row || typeof row.id!=='string' || !row.id || ids.has(row.id) ||
        typeof row.business_key!=='string' || !row.business_key || keys.has(row.business_key) ||
        typeof row.area!=='string' || !statuses.includes(row.status) || !count(row.version) ||
        !count(row.seq) || row.seq>data.as_of_seq || typeof row.has_conflict!=='boolean' ||
        !['current','stale','unreported'].includes(row.freshness) ||
        ((row.x_m!==null || row.y_m!==null) && (!row.area || !coordinate(row.x_m) || !coordinate(row.y_m))))
      throw new InvalidPayload();
    ids.add(row.id);
    keys.add(row.business_key);
    visible[row.status]++;
    if(row.freshness==='stale')stale++;
    if(row.has_conflict)conflicts++;
  }

  // A paged total includes unseen records. For a complete projection all
  // totals must match exactly, including stale and conflicting records.
  const unseen=data.total-data.items.length;
  let total=0;
  for(const status of statuses){
    const n=data.counts[status]??0;
    if(!count(n) || n<visible[status])throw new InvalidPayload();
    total+=n;
  }
  if(total!==data.total || data.stale<stale || data.stale>stale+unseen ||
      data.conflicts<conflicts || data.conflicts>conflicts+unseen)throw new InvalidPayload();
  return data;
}

export function olderThan(data:Snapshot,previous:Snapshot|null){
  return !!previous && !previous.replay && !data.replay && (data.seq<previous.seq ||
    (data.seq===previous.seq && Date.parse(data.as_of_at)<Date.parse(previous.as_of_at)));
}

export function project(items:Entry[],area:string) {
  const located=items.filter(r=>r.x_m!=null && r.y_m!=null && r.area===area);
  if(!located.length)return [];
  let x=Infinity,y=Infinity,right=-Infinity,top=-Infinity;
  for(const row of located){
    x=Math.min(x,row.x_m!);y=Math.min(y,row.y_m!);
    right=Math.max(right,row.x_m!);top=Math.max(top,row.y_m!);
  }
  // A zero span in one dimension should not constrain the other axis.
  // Normalise before scaling to avoid infinity on tiny fractional spans.
  const w=right-x,h=top-y,span=Math.max(w,h*88/76)||1;
  const centreX=50-44*w/span,centreY=50+44*h/span;
  return located.map(row=>({row,left:centreX+(row.x_m!-x)/span*88,top:centreY-(row.y_m!-y)/span*88}));
}
