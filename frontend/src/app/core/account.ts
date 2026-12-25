import { Component, DestroyRef, inject } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { DatePipe } from '@angular/common';
import { ApiClient, ProblemHandler, Snapshot } from './api';
import type { Health } from './openapi';
import { ServiceMapComponent } from '../shared/service-map';
import { ProblemPanelComponent } from '../shared/primitives';

@Component({
  selector: 'app-account',
  imports: [RouterLink, ServiceMapComponent, ProblemPanelComponent, DatePipe],
  template: `
    @if (title === 'Sign in') {
      <div class="entry">
        <div class="intro">
          <div>
            <div class="eyebrow">AIMI Labs · Local workspace</div>
            <h1>Digital Twin</h1>
          </div>
          @if (health.checked(); as checked) {
            <span class="muted">Last checked <time>{{ checked | date:'HH:mm:ss' }}</time></span>
          }
        </div>
        <div class="split">
          <section class="panel topology" aria-labelledby="service-title">
            <div class="panel-heading">
              <h2 id="service-title">Local services</h2>
              @if (health.value(); as h) {
                <span class="status" [class.warning]="h.status !== 'ok' || health.state() === 'stale'">
                  {{ health.state() === 'stale' ? 'Last known' : h.status === 'ok' ? 'Operational' : 'Degraded' }}
                </span>
              }
            </div>
            @if (health.problem(); as p) {
              <app-problem-panel [problem]="p" [stale]="health.state() === 'stale'" />
            }
            @if (health.value(); as h) { <app-service-map [health]="h" /> }
            @else if (health.busy()) { <p role="status" class="empty">Checking local services…</p> }
            @if (health.problem() || health.value()?.status === 'degraded') {
              <button class="quiet" type="button" [disabled]="health.busy()" (click)="refresh()">Check again</button>
            }
          </section>
          <section class="panel welcome" aria-labelledby="sign-in">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 10V7a6 6 0 0 1 12 0v3M4 10h16v12H4zM12 15v2"/></svg>
            <h2 id="sign-in">Sign in</h2>
            <p>Account sign-in becomes available in the access phase. You can check local services and inspect synthetic API examples now.</p>
            <a class="primary" routerLink="/">Open system overview <span aria-hidden="true">→</span></a>
          </section>
        </div>
      </div>
    } @else {
      <section class="panel account">
        <h1>{{ title }}</h1>
        <p>{{ title === 'Access unavailable' ? 'This page is unavailable for your account.' : 'Account services are unavailable on this build.' }}</p>
        <a routerLink="/">Open system overview</a>
      </section>
    }`,
})
export class AccountComponent {
  readonly title = inject(ActivatedRoute).snapshot.data['title'];
  private readonly api = inject(ApiClient);
  readonly health = new Snapshot<Health>(inject(ProblemHandler));

  constructor() {
    if (this.title === 'Sign in') this.refresh();
    inject(DestroyRef).onDestroy(() => this.health.clear());
  }
  refresh() { this.health.load(this.api.health()); }
}
