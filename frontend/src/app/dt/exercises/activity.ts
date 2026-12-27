import { domains, profile, type DirectoryRow } from './catalogue';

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
  return {open, state, running, review, stale, unreported, incomplete, alert:open && !!issue};
}

export function overview(rows: DirectoryRow[]) {
  const entries = rows.map(row => ({row, brief:profile(row), ...activity(row)}));
  const open = entries.filter(entry => entry.open);
  const groups = Object.entries(domains).map(([id,label]) => ({
    id, label, count:entries.filter(entry => entry.brief.domain===id).length,
  })).filter(group => group.count).sort((a,b) => b.count-a.count);
  const complete = open.every(entry => !entry.incomplete);
  return {
    entries, groups, total:entries.length, open:open.length, closed:entries.length-open.length,
    running:open.filter(entry => entry.running).length,
    paused:open.filter(entry => entry.state==='Paused').length,
    review:open.filter(entry => entry.review).length,
    alerts:open.filter(entry => entry.alert).length,
    stale:complete ? open.reduce((sum,entry)=>sum+entry.stale!,0) : null,
    unreported:complete ? open.reduce((sum,entry)=>sum+entry.unreported!,0) : null,
  };
}
