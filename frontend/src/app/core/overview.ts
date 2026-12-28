import { IconComponent } from '../shared/icon';
import { DatePipe } from '@angular/common';
import { Component, DestroyRef, computed, effect, inject, signal } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { tap } from 'rxjs';
import { ApiClient, ProblemHandler, Snapshot } from './api';
import type { Fixture, Health, PageFixture } from './openapi';
import { DataTableComponent, ElapsedPipe, EmptyStateComponent, ProblemPanelComponent } from '../shared/primitives';
import { ReasonDialogComponent } from '../shared/reason-dialog';
import { EffortChartComponent } from '../shared/effort-chart';
import { ServiceMapComponent } from '../shared/service-map';

@Component({
  selector: 'app-overview',
  templateUrl: './overview.html',
  styleUrls: ['../admin/page-heading.css', './overview.css'],
  imports: [IconComponent, DataTableComponent, DatePipe, ElapsedPipe, EmptyStateComponent, ProblemPanelComponent,
    EffortChartComponent, ServiceMapComponent],
})
export class OverviewComponent {
  private readonly client = inject(ApiClient);
  private readonly dialogs = inject(MatDialog);
  private readonly problems = inject(ProblemHandler);
  readonly health = new Snapshot<Health>(this.problems);
  readonly examples = new Snapshot<PageFixture>(this.problems);
  readonly chart = signal(false);
  private readonly cursors = signal<(string | null)[]>([null]);
  readonly page = computed(() => this.cursors().length);
  readonly busy = computed(() => this.health.busy() || this.examples.busy());
  readonly announcement = computed(() => this.busy() ? 'Checking local services' :
    this.health.state() !== 'ready' || this.examples.state() !== 'ready' ? 'Service check interrupted' :
    this.health.value()?.status === 'ok' ? 'Local services ready' : 'Some services are unavailable');

  constructor() {
    this.refresh();
    effect(() => {
      if (this.examples.state() === 'denied') {
        this.dialogs.closeAll();
        this.cursors.set([null]);
        this.chart.set(false);
      }
    });
    inject(DestroyRef).onDestroy(() => {
      this.health.clear();
      this.examples.clear();
    });
  }

  refresh() {
    this.health.load(this.client.health());
    this.fetchPage();
  }
  move(forward: boolean) {
    const next = this.examples.value()?.next_cursor;
    if (this.examples.busy() || (forward && !next) || (!forward && this.page() === 1)) return;
    const pages = this.cursors();
    this.fetchPage(forward ? [...pages, next!] : pages.slice(0, -1));
  }
  firstPage() { this.fetchPage([null]); }

  private fetchPage(pages = this.cursors()) {
    // Do not replace the cursor or the permitted rows until the next page is verified.
    this.examples.load(this.client.fixture(pages.at(-1) ?? null).pipe(
      tap(() => this.cursors.set(pages)),
    ));
  }
  inspect(item: Fixture) {
    this.dialogs.open(ReasonDialogComponent, {
      width: '440px', maxWidth: '94vw', restoreFocus: true,
      data: { original: item, current: computed(() => this.examples.value()?.items.find((r) => r.id === item.id)) },
    });
  }
}
