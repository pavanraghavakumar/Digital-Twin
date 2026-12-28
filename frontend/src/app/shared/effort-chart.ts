import { Component, DestroyRef, ElementRef, computed, effect, inject, input, linkedSignal, signal, viewChild } from '@angular/core';
import type { Fixture } from '../core/openapi';
import type { createPlot, MeasuredFixture } from './plot';
import { BasisLabelComponent, EffortPipe } from './primitives';

@Component({
  selector: 'app-effort-chart',
  imports: [BasisLabelComponent, EffortPipe],
  styles: `
    :host { --inset:clamp(14px,2vw,22px); }
    .effort-heading,.readout,.choices { display:flex; flex-wrap:wrap; align-items:center; gap:8px 14px; }
    .effort-heading { padding:14px var(--inset) 0; justify-content:space-between; }
    .effort-heading h3 { margin:0; font-size:16px; font-weight:600; }
    .effort-heading p,.choices { font-size:13px; color:var(--muted); }
    .choices { gap:6px; }
    .choices label {
      position:relative; min-width:44px; min-height:40px; padding:4px 8px; display:grid; place-items:center;
      border:1px solid var(--control); color:var(--ink); font-weight:600; border-radius:8px;
    }
    .choices input { position:absolute; inset:0; width:100%; height:100%; opacity:0; cursor:pointer; margin:0; }
    .choices label:hover { background:var(--hover); }
    .choices label.selected { color:white; background:var(--navy); border-color:var(--navy); }
    .choices label:has(input:focus-visible) { outline:2px solid var(--blue); outline-offset:2px; }
    .readout {
      margin:0 var(--inset) 10px; padding:10px 14px; border-radius:9px; font-size:14px;
      background:var(--field); border:1px solid var(--line); border-inline-start:4px solid var(--blue);
    }
    .readout strong { margin-right:auto; }
    .readout .amount { font-variant-numeric:tabular-nums; font-weight:600; }
    .stamp { margin-inline:var(--inset); }
    @media (forced-colors:active) { .choices label.selected { border:3px solid Highlight; } }
  `,
  template: `
    @if (visible().length && !message()) {
      <div class="effort-heading">
        <div>
          <h3>Staff effort</h3>
          <p>{{ visible().length }} of {{ records().length }} records on this page have a value</p>
        </div>
        <div class="choices" role="radiogroup" aria-label="Inspect staff effort" aria-describedby="effort-help">
          @for (row of records(); track row.id) {
            <label [class.selected]="selected()?.id === row.id">
              <input type="radio" name="effort-record" [checked]="selected()?.id === row.id"
                [attr.aria-label]="row.id + ' · ' + row.label" (change)="selected.set(row)">
              {{ row.id }}
            </label>
          }
        </div>
      </div>
    }
    <div class="chart" #plot aria-hidden="true" [hidden]="!!message()" [style.height.px]="height()"></div>
    @if (message()) {
      <p class="empty" role="status">{{ message() }}</p>
    } @else {
      @if (selected(); as row) {
        <div role="status" aria-atomic="true" class="readout">
          <strong>{{ row.label }}</strong>
          <span class="amount">{{ row.staff_minutes | effort }}</span>
          <app-basis-label [basis]="row.basis" />
        </div>
      }
      <p class="stamp" id="effort-help">Staff-minutes by record. Point to a bar, tap it or use the arrow keys on the record numbers.
        Missing values are excluded. See Table for every value and its basis.</p>
    }
    <ul class="sr-only">@for (r of records(); track r.id) {
      <li>{{ r.label }} · {{ r.basis }} · {{ r.staff_minutes ?? 'Unknown' }} staff-minutes</li>
    }</ul>`,
})
export class EffortChartComponent {
  readonly records = input.required<Fixture[]>();
  readonly visible = computed(() => this.records().filter(
    (row): row is MeasuredFixture => row.staff_minutes !== null,
  ));
  // Keep the selected ID through a refresh, always reading the new page's value.
  readonly selected = linkedSignal<Fixture[], Fixture | undefined>({
    source: this.records,
    computation: (rows, prior) => rows.find(row => row.id === prior?.value?.id)
      ?? rows.find(row => row.staff_minutes !== null),
  });
  readonly height = computed(() => Math.max(200, this.visible().length * 48 + 48));
  private readonly plot = viewChild.required<ElementRef<HTMLDivElement>>('plot');
  readonly message = signal('');
  private chart?: ReturnType<typeof createPlot>;
  constructor() {
    const destroy = inject(DestroyRef);
    const observer = new ResizeObserver(() => this.chart?.resize());
    destroy.onDestroy(() => { observer.disconnect(); this.chart?.dispose(); });
    effect(() => {
      const id = this.selected()?.id;
      this.chart?.select(id);
    });
    effect((cleanup) => {
      const rows = this.visible();
      const target = this.plot().nativeElement;
      observer.disconnect();
      this.chart?.dispose();
      this.chart = undefined;
      this.message.set(rows.length ? '' : 'No recorded staff effort on this page. Select Table for the full list.');
      if (!rows.length) return;
      let obsolete = false;
      cleanup(() => { obsolete = true; });
      void import('./plot').then(({ createPlot }) => {
        if (obsolete || destroy.destroyed) return;
        this.chart = createPlot(target, rows, this.selected()?.id, row => this.selected.set(row));
        observer.observe(target);
      }).catch(() => {
        if (!obsolete && !destroy.destroyed) this.message.set('The chart is unavailable. Select Table for the full list.');
      });
    });
  }
}
