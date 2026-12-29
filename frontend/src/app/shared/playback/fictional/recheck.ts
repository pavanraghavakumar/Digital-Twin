import { type Observable, timeout } from 'rxjs';

/**
 * Refresh the read-only catalogue on a fresh connection if a request stalls.
 * The first subscription is cancelled before the second starts. The outer
 * deadline bounds both attempts together. Explicit errors, including access
 * and integrity failures, propagate at once without a second attempt.
 */
export function recheckCatalogue<T>(read: Observable<T>): Observable<T> {
  return read.pipe(
    timeout({first:4000,with:()=>read}),
    timeout(8000),
  );
}
