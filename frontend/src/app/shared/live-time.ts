import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { defer, map, share, timer } from 'rxjs';

// Read the device clock at second boundaries. Neither the player speed nor a
// suspended tab should accumulate drift. The last view to close stops the timer.
const localTime = defer(() => timer(1000 - Date.now() % 1000, 1000)).pipe(
  map(() => Date.now()),
  share(),
);

@Component({
  selector: 'app-live-time',
  imports: [DatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { role: 'timer', 'aria-label': 'Live local time', 'aria-live': 'off', title: 'Current time on this device' },
  template: `<b>Live</b> {{ now() | date:'HH:mm:ss' }}`,
  styles: `
    :host {
      display:inline-flex;align-items:center;gap:5px;vertical-align:middle;white-space:nowrap;
      color:#183b50;font:600 13px/1.35 var(--font);font-variant-numeric:tabular-nums;
      padding-inline-start:10px;margin-inline-start:3px;border-inline-start:1px solid #8297aa66;
    }
    b {color:#006c60;font-weight:650;font-size:12px}
    :host([dark]) {color:#eef8ff}
    :host([dark]) b {color:#85eddc}
  `,
})
export class LiveTime {
  readonly now = toSignal(localTime, {initialValue: Date.now()});
}
