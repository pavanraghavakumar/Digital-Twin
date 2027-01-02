import { computed, inject, Injectable, signal } from '@angular/core';
import { SessionStore } from '../core/session';

export type CalendarOffset = number | null | undefined;

// Keep canonical XT for comparisons, receipts and all API requests. Only the
// presentation calendar is based on the first Start and the device time zone.
export function wallStamp(xt:number, offset:CalendarOffset) {
  if (offset == null) return xt;
  const instant = xt + offset;
  return instant - new Date(instant).getTimezoneOffset() * 60_000;
}

export function exerciseInput(xt:string, offset:CalendarOffset) {
  return new Date(wallStamp(Date.parse(xt),offset)).toISOString()
    .replace(/Z$/,'').replace(/\.000$/,'').replace(/(T\d\d:\d\d):00$/,'$1');
}

export function inputInstant(text:string, offset:CalendarOffset) {
  if(!/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?$/.test(text))return null;
  const instant = Date.parse(offset == null ? text+'Z' : text);
  if (!Number.isFinite(instant)) return null;
  const xt = instant - (offset ?? 0);
  // Reject invalid dates and skipped local times rather than moving a deadline.
  if (!new Date(wallStamp(xt,offset)).toISOString().startsWith(text)) return null;
  return new Date(xt).toISOString();
}

export function exerciseLabel(instant:string|number|null|undefined, offset:CalendarOffset, seconds=false, date=false) {
  if (instant == null) return 'Unknown';
  const value = wallStamp(typeof instant==='number'?instant:Date.parse(instant),offset);
  if (!Number.isFinite(value)) return 'Unknown';
  return new Date(value).toISOString().slice(date?0:11,seconds?19:16).replace('T',' ');
}

@Injectable({providedIn:'root'})
export class ExerciseCalendar {
  private readonly store = inject(SessionStore);
  private readonly active = signal<{generation:string;offset:CalendarOffset}|null>(null);
  readonly offset = computed(()=>{
    const selected=this.active();
    return selected && selected.generation===this.store.scope()?.generation ? selected.offset : null;
  });
  set(generation:string,offset:CalendarOffset) {
    if (this.store.scope()?.generation===generation) this.active.set({generation,offset});
  }
}
