import { IconComponent } from './icon';
import { Component, Pipe, PipeTransform, input, output } from '@angular/core';
import type { Fixture } from '../core/openapi';
import type { Problem } from '../core/api';

@Pipe({ name: 'exerciseTime' })
export class ExerciseTimePipe implements PipeTransform {
  transform(ms: number | null | undefined): string {
    if (ms == null || !Number.isFinite(ms)) return 'Unknown';
    const minute = Math.floor(ms / 60_000);
    const pair = (v: number) => v.toString().padStart(2, '0');
    return pair(Math.floor(minute / 60) % 24) + ':' + pair(minute % 60);
  }
}

@Pipe({ name: 'effort' })
export class EffortPipe implements PipeTransform {
  transform(minutes: number | null, detail = false): string {
    if (minutes === null) return 'Unknown';
    return detail ? (minutes / 60).toFixed(2) + ' staff-hours' : minutes + ' staff-minutes';
  }
}

@Pipe({ name: 'elapsed' })
export class ElapsedPipe implements PipeTransform {
  transform(ms: number | null, suffix = ''): string {
    if (ms === null) return 'Unknown';
    const seconds = Math.floor(Math.abs(ms) / 1000);
    const amount = seconds < 60 ? seconds + ' s' : Math.floor(seconds / 60) + ' min ' + seconds % 60 + ' s';
    return suffix ? amount + ' ' + suffix : amount;
  }
}

@Component({
  selector: 'app-synthetic-banner', imports:[IconComponent],
  template: `<span><app-icon name="flask"/>SYNTHETIC DATA · DEMONSTRATION</span>
    @if (fictional()) { <span>SYNTHETIC DATA · FICTIONAL SCENARIO</span> }`,
})
export class SyntheticBannerComponent { readonly fictional = input(false); }

@Component({
  selector: 'app-basis-label',
  template: `<span class="basis" [attr.data-basis]="basis()">{{ labels[basis()] }}</span>`,
})
export class BasisLabelComponent {
  readonly basis = input.required<Fixture['basis']>();
  readonly labels = { recorded: 'Recorded', projected: 'Projected', assumed: 'Working assumption', scripted: 'Scripted' };
}

@Component({
  selector: 'app-freshness-badge',
  template: `<span [class.warning]="state() !== 'Current'">{{ state() }}</span>`,
})
export class FreshnessBadgeComponent {
  readonly state = input.required<'Current' | 'Stale' | 'Unreported' | 'Unknown'>();
}

@Component({
  selector: 'app-time-pair', imports: [ExerciseTimePipe],
  template: `Observed {{ observed() | exerciseTime }} · Received {{ received() | exerciseTime }}`,
})
export class TimePairComponent {
  readonly observed = input.required<number | null>();
  readonly received = input.required<number | null>();
}

@Component({
  selector: 'app-speed-labels',
  template: `<span>Feed speed {{ feed() ?? 'Unknown' }}</span>
    <span>Playback speed {{ playback() ?? 'Unknown' }}</span>
    <span>Simulation speed {{ simulation() ?? 'Unknown' }}</span>`,
})
export class SpeedLabelsComponent {
  readonly feed = input<string | null>(null);
  readonly playback = input<string | null>(null);
  readonly simulation = input<string | null>(null);
}

@Component({
  selector: 'app-problem-panel',
  template: `<div class="problem" role="alert">
    @if (stale()) { <strong>Last verified snapshot · updates interrupted.</strong> }
    {{ problem().message }}
    @if (problem().reference) { <small>Reference {{ problem().reference }}</small> }
  </div>`,
})
export class ProblemPanelComponent {
  readonly problem = input.required<Problem>();
  readonly stale = input(false);
}

@Component({
  selector: 'app-empty-state',
  template: `<p class="empty">{{ message() }}</p>`,
})
export class EmptyStateComponent { readonly message = input.required<string>(); }

@Component({
  selector: 'app-data-table', imports: [BasisLabelComponent, EffortPipe],
  template: `
  <table class="comparison">
    <caption class="sr-only">Example records and their verified staff effort</caption>
    <thead><tr><th>Record</th><th>Basis</th><th>Staff effort</th><th>Version</th><th><span class="sr-only">Actions</span></th></tr></thead>
    <tbody>
      @for (item of items(); track item.id) {
        <tr>
          <th scope="row">{{ item.label }}</th>
          <td data-label="Basis"><app-basis-label [basis]="item.basis" /></td>
          <td data-label="Staff effort">{{ item.staff_minutes | effort }}</td>
          <td data-label="Version">v{{ item.version }}</td>
          <td><button type="button" class="quiet" (click)="inspect.emit(item)" [attr.aria-label]="'Inspect ' + item.label">Inspect <span aria-hidden="true">↗</span></button></td>
        </tr>
      }
    </tbody>
  </table>`,
})
export class DataTableComponent {
  readonly items = input.required<Fixture[]>();
  readonly inspect = output<Fixture>();
}
