import { Component, DestroyRef, inject, input, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { Observable, tap } from 'rxjs';
import { ProblemHandler, Snapshot } from '../core/api';
import { ProblemPanelComponent } from '../shared/primitives';
import type { Filters } from './api';

interface Page {
  total: number;
  next_cursor?: string | null;
  items: unknown[];
}

/** Commit filters and cursor together with verified results. A failed refresh keeps the old page coherent. */
export class Results<T extends Page> {
  readonly snapshot = new Snapshot<T>(inject(ProblemHandler));
  readonly previous = signal<string[]>([]);
  readonly filters = signal<Filters>({});
  private retryRequest = () => this.search({});

  constructor(private fetch: (params: Filters) => Observable<T>) {
    inject(DestroyRef).onDestroy(() => this.snapshot.clear());
  }

  retry() { this.retryRequest(); }
  refresh() { this.load(this.filters(), this.previous()); }
  search(params: Filters) { this.load(params, []); }
  back() { this.load(this.filters(), this.previous().slice(0,-1)); }
  next() {
    const cursor = this.snapshot.value()?.next_cursor;
    if (cursor) this.load(this.filters(), [...this.previous(), cursor]);
  }

  private load(filters: Filters, trail: string[]) {
    this.retryRequest = () => this.load(filters, trail);
    const cursor = trail.at(-1);
    const query = cursor ? {...filters, cursor} : filters;
    this.snapshot.load(this.fetch(query).pipe(tap(() => {
      this.previous.set(trail);
      this.filters.set(filters);
    })));
  }
}

@Component({
  selector: 'app-load-status',
  imports: [DatePipe, ProblemPanelComponent],
  template: `
    @if (state().busy()) { <p class="loading muted" role="status">{{ state().checked() ? 'Refreshing…' : 'Loading…' }}</p> }
    @if (state().problem(); as problem) {
      <app-problem-panel [problem]="problem" [stale]="state().state() === 'stale'" />
    }
    @if (state().checked(); as checked) {
      <p class="stamp">{{stamp()}} <time [attr.datetime]="checked | date:'yyyy-MM-ddTHH:mm:ssZZZZZ':'UTC'">{{ checked | date:'HH:mm:ss':'UTC' }} UTC</time>@if(label()){ · {{label()}}}</p>
    }`,
})
export class LoadStatusComponent {
  readonly stamp = input('Last verified');
  readonly label = input('');
  readonly state = input.required<Pick<Snapshot<unknown>, 'checked' | 'state' | 'problem' | 'busy'>>();
}

@Component({
  selector: 'app-pager',
  template: `
    <div class="paging">
      <span role="status">Page {{ results().previous().length + 1 }} · {{ results().snapshot.value()?.total }} {{results().snapshot.value()?.total===1?'result':'results'}}</span>
      <div>
        <button type="button" class="quiet" [disabled]="!results().previous().length || results().snapshot.busy()"
          (click)="results().back()">Previous</button>
        <button type="button" class="quiet" [disabled]="!results().snapshot.value()?.next_cursor || results().snapshot.busy()"
          (click)="results().next()">Next</button>
      </div>
    </div>`,
})
export class PagerComponent {
  readonly results = input.required<Pick<Results<Page>, 'next' | 'back' | 'previous'> & {
    snapshot: Pick<Snapshot<Page>,'value' | 'busy'>;
  }>();
}
