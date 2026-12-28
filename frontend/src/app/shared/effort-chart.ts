import { Component, DestroyRef, ElementRef, computed, effect, inject, input, signal, viewChild } from '@angular/core';
import type { ECharts } from 'echarts/core';
import type { Fixture } from '../core/openapi';
import { ChartModeComponent } from './chart-mode';

@Component({
  selector: 'app-effort-chart',
  imports: [ChartModeComponent],
  styles: `
    .effort-heading {
      display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap;
      gap:8px 16px; padding:14px clamp(14px,2vw,22px) 0;
    }
    .effort-heading h3 { margin:0; font-size:16px; font-weight:600; }
    .effort-heading p { font-size:13px; color:var(--muted); }
    .stamp { margin-inline:clamp(14px,2vw,22px); }
  `,
  template: `
    @if (visible().length && !message()) {
      <div class="effort-heading">
        <div>
          <h3>Staff effort</h3>
          <p>{{ visible().length }} of {{ records().length }} records on this page have a value</p>
        </div>
        <app-chart-mode label="Staff effort view" [(flat)]="flatCharts"/>
      </div>
    }
    <div class="chart" #plot aria-hidden="true" [hidden]="!!message()" [style.height.px]="height()"></div>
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
  readonly flatCharts = signal(false);
  readonly visible = computed(() => this.records().filter(
    (row): row is Fixture & { staff_minutes: number } => row.staff_minutes !== null,
  ));
  readonly height = computed(() => Math.max(200, this.visible().length * 48 + 48));
  private readonly plot = viewChild.required<ElementRef<HTMLDivElement>>('plot');
  readonly message = signal('');
  private chart?: ECharts;
  constructor() {
    const destroy = inject(DestroyRef);
    const observer = new ResizeObserver(() => this.chart?.resize());
    destroy.onDestroy(() => { observer.disconnect(); this.chart?.dispose(); });
    effect((cleanup) => {
      const rows = this.visible();
      const depth = !this.flatCharts();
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
        this.chart = createPlot(target, rows, depth);
        observer.observe(target);
      }).catch(() => {
        if (!obsolete && !destroy.destroyed) this.message.set('The chart is unavailable. Select Table for the full list.');
      });
    });
  }
}
