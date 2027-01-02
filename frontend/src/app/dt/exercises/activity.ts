import { domains, directoryEntry, searchTerms, type DirectoryRow, type Domain } from './catalogue';

export type ActivityFilter = 'all' | 'open' | 'running' | 'review';
export type ActivityOrder = 'priority' | 'name' | 'clock';

// Use one authorised directory snapshot for the cards, totals and drill-down.
// A closed exercise retains historical reports but has no current feed to review.
export function activity(row: DirectoryRow) {
  const open = row.status === 'open';
  const feed = row.feed;
  const current = !!feed && feed.generation === row.generation;
  const issue = !current ? 'Status unavailable' : feed.not_responding ? 'No response' :
    feed.error ? 'Feed error' : feed.state === 'blocked' ? 'Blocked' :
    feed.state === 'awaiting_confirmation' ? 'Awaiting confirmation' : '';
  const running = open && !issue && feed.state === 'running';
  const state = !open ? 'Closed' : issue || (running ? 'Running' :
    feed.state === 'paused' ? 'Paused' : feed.state === 'pausing' ? 'Pausing' : 'Unknown');
  const stale = 'stale' in row && Number.isInteger(row.stale) && row.stale >= 0 ? row.stale : null;
  const unreported = 'unreported' in row && Number.isInteger(row.unreported) && row.unreported >= 0 ? row.unreported : null;
  const incomplete = stale === null || unreported === null;
  const review = open && (!!issue || incomplete || stale > 0 || unreported > 0);
  const planning=open && current && 'planning' in row ? row.planning : null;
  return {open, state, running, review, stale, unreported, incomplete, alert:open && !!issue, planning};
}

const measures = [
  ['plans','Plans'],['completed_runs','Completed runs'],['studies','Batch studies'],
  ['recommendations','Recommendations'],['comparisons','Comparisons'],['rehearsals','Rehearsals'],
] as const;

// Publish one complete snapshot. A missing page or older API must not look like zero work.
export function planningSummary(rows:DirectoryRow[]) {
  const totals=measures.map(([key,label])=>({key,label,count:0}));
  for(const row of rows){
    if(row.status!=='open')continue;
    if(!('planning' in row) || !row.planning || row.feed?.generation!==row.generation)return null;
    for(const item of totals){
      const value=row.planning[item.key];
      if(!Number.isSafeInteger(value)||value<0||!Number.isSafeInteger(item.count+value))return null;
      item.count+=value;
    }
  }
  return totals.some(item=>item.count>0)?totals:null;
}

export function overview(rows: DirectoryRow[], roleFor?: (id:string)=>string|undefined) {
  const entries = rows.map(row => ({...directoryEntry(row,roleFor?.(row.id)), ...activity(row)}));
  const open = entries.filter(entry => entry.open);
  const groups = (Object.keys(domains) as Domain[]).map(id => ({
    id, label:domains[id], count:entries.filter(entry => entry.brief.domain===id).length,
  })).filter(group => group.count).sort((a,b) => b.count-a.count);
  const complete = open.every(entry => !entry.incomplete);
  return {
    entries, groups, planning:planningSummary(rows), total:entries.length, open:open.length, closed:entries.length-open.length,
    running:open.filter(entry => entry.running).length,
    paused:open.filter(entry => entry.state==='Paused').length,
    review:open.filter(entry => entry.review).length,
    alerts:open.filter(entry => entry.alert).length,
    stale:complete ? open.reduce((sum,entry)=>sum+entry.stale!,0) : null,
    unreported:complete ? open.reduce((sum,entry)=>sum+entry.unreported!,0) : null,
  };
}

export function selectActivity(entries:ReturnType<typeof overview>['entries'], filter:ActivityFilter,
                               domain:string, query:string, order:ActivityOrder) {
  const words = searchTerms(query);
  return entries.filter(entry =>
    (!domain || entry.brief.domain===domain) && (filter==='all' || entry[filter]) &&
    words.every(word => entry.search.includes(word))
  ).sort((a,b) => {
    if (order==='priority') {
      const priority = Number(b.review)-Number(a.review) || Number(b.open)-Number(a.open);
      if (priority) return priority;
    }
    if (order==='clock') {
      const time = (entry:typeof a) => {
        const value = Date.parse(entry.row.clock_xt);
        return Number.isFinite(value) ? value+(entry.row.feed?.calendar_offset_ms ?? 0) : -Infinity;
      };
      const difference = time(b)-time(a);
      if (difference) return difference;
    }
    return a.row.name.localeCompare(b.row.name) || a.row.code.localeCompare(b.row.code) ||
      a.row.id.localeCompare(b.row.id);
  });
}
