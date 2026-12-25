import { Component, DestroyRef, ElementRef, effect, inject, input, signal, viewChild } from '@angular/core';
import type { ECharts } from 'echarts/core';
import type { Fixture } from '../core/openapi';

@Component({
  selector: 'app-effort-chart',
  template: `
    <div class="chart" #plot aria-hidden="true" [hidden]="!!message()"></div>
    @if (message()) {
      <p class="empty" role="status">{{ message() }}</p>
    } @else {
      <p class="stamp">Staff-minutes by record. Missing values are excluded. See Table for every value and its basis.</p>
    }
    <ul class="sr-only">@for (r of records(); track r.id) {
      <li>{{ r.label }} · {{ r.basis }} · {{ r.staff_minutes ?? 'Unknown' }} staff-minutes</li>
    }</ul>`,
})
export class EffortChartComponent {
  readonly records = input.required<Fixture[]>();
  private readonly plot = viewChild.required<ElementRef<HTMLDivElement>>('plot');
  readonly message = signal('');
  private chart?: ECharts;
  constructor() {
    const destroy = inject(DestroyRef);
    const observer = new ResizeObserver(() => this.chart?.resize());
    destroy.onDestroy(() => { observer.disconnect(); this.chart?.dispose(); });
    effect((cleanup) => {
      const rows = this.records().filter((r) => r.staff_minutes !== null);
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
        this.chart = createPlot(target, rows);
        observer.observe(target);
      }).catch(() => {
        if (!obsolete && !destroy.destroyed) this.message.set('The chart is unavailable. Select Table for the full list.');
      });
    });
  }
}
