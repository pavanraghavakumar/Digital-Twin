import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatDialog } from '@angular/material/dialog';
import type { Observable } from 'rxjs';
import { AuthService } from './core/session';
import { ProblemHandler } from './core/api';
import { SyntheticBannerComponent } from './shared/primitives';

@Component({
  selector: 'app-root', imports: [RouterOutlet, RouterLink, RouterLinkActive, SyntheticBannerComponent],
  template: `
    <a class="skip" href="#workspace" (click)="skipToContent($event, workspace)">Skip to content</a>
    <header [class.signed-in]="auth.store.session()">
      <div class="mast">
        <a class="wordmark" routerLink="/"><img src="/brand.svg" alt="" width="34" height="34">
          <strong>AIMI Labs</strong><span>Digital Twin</span>
        </a>
        <app-synthetic-banner [fictional]="fictional()" />
        @if (!auth.store.session() && route() !== '/login') { <a class="sign-in" routerLink="/login">Sign in</a> }
      </div>
      @if (auth.store.session(); as user) {
        <nav class="areas" aria-label="Workspace">
          @for (link of areas; track link.url) {
            @if (auth.allowed(link.permission)) {
              <a [routerLink]="link.url" routerLinkActive="selected" ariaCurrentWhenActive="page">{{ link.label }}</a>
            }
          }
          <span class="who">{{ user.displayName }}</span>
          <a routerLink="/account/password" routerLinkActive="selected" ariaCurrentWhenActive="page">Change password</a>
          <button type="button" class="quiet" [disabled]="pending()" (click)="account(true)">Sign out</button>
        </nav>
        @if (auth.store.warning()) {
          <div role="alert" class="warning expiry">Your session expires in less than two minutes.
            <button class="quiet" type="button" [disabled]="pending()" (click)="account(false)">Keep working</button>
          </div>
        }
        @if (failure()) { <div role="alert" class="problem">{{ failure() }}</div> }
      }
      @if (auth.store.links().length) {
        <nav aria-label="Exercise shortcuts">
          @for (link of auth.store.links(); track link.label) {
            <a [routerLink]="link.commands" [queryParams]="link.query">{{ link.label }}</a>
          }
        </nav>
      }
    </header>
    <main #workspace id="workspace" tabindex="-1">
      @if (auth.store.session() || !protectedArea()) { <router-outlet /> }
    </main>
    <footer><span>AIMI Labs · Digital Twin v2.4</span><span>Local demonstration</span></footer>`,
})
export class AppComponent {
  readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  readonly route = signal(this.router.url);
  readonly protectedArea = computed(() => /^\/(dt|admin|account)(\/|$)/.test(this.route()));
  readonly areas = [
    {url:'/dt/exercises', label:'Exercises', permission:'dt.exercise.read'},
    {url:'/admin/users', label:'Users', permission:'core.user.manage'},
    {url:'/admin/settings', label:'Settings', permission:'core.config.manage'},
    {url:'/admin/audit', label:'Audit history', permission:'core.audit.read'},
  ];
  private readonly destroy = inject(DestroyRef);
  private readonly problems = inject(ProblemHandler);
  readonly pending = signal(false);
  readonly failure = signal('');

  account(signOut: boolean) {
    if (this.pending()) return;
    this.pending.set(true);
    this.failure.set('');
    const request: Observable<unknown> = signOut ? this.auth.logout() : this.auth.refresh();
    request.pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: () => {
        this.pending.set(false);
        if (signOut) void this.router.navigateByUrl('/login', {replaceUrl:true});
      },
      error: (err: unknown) => {
        this.pending.set(false);
        if (this.auth.store.session()) {
          this.failure.set((signOut ? 'Sign-out could not be confirmed. ' : 'Could not refresh your session. ') +
            this.problems.explain(err).message);
        }
      },
    });
  }
  readonly fictional = computed(() => this.route().startsWith('/dt/') || this.auth.store.links().length > 0);

  skipToContent(event: Event, workspace: HTMLElement) {
    // The document's base href is /, so a bare fragment would leave /login.
    event.preventDefault();
    workspace.focus();
    workspace.scrollIntoView();
  }

  constructor() {
    const dialogs = inject(MatDialog);
    this.router.events.pipe(takeUntilDestroyed()).subscribe((event) => {
      if (event instanceof NavigationEnd) this.route.set(event.urlAfterRedirects);
    });
    this.auth.store.accessLost.pipe(takeUntilDestroyed()).subscribe(() => {
      dialogs.closeAll();
      this.failure.set('');
      this.pending.set(false);
      if (!this.auth.store.session()) this.auth.notice.set('Your session ended. Sign in again to continue.');
      if (this.protectedArea() || !this.auth.store.session()) {
        void this.router.navigateByUrl(this.auth.landing(), { replaceUrl: true });
      }
    });
    const timer = setInterval(() => this.auth.store.tick(Date.now()), 1000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }
}
