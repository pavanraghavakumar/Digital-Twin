import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { NavigationEnd, Router, RouterLink, RouterOutlet } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatDialog } from '@angular/material/dialog';
import { AuthService } from './core/session';
import { SyntheticBannerComponent } from './shared/primitives';

@Component({
  selector: 'app-root', imports: [RouterOutlet, RouterLink, SyntheticBannerComponent],
  template: `
    <a class="skip" href="#workspace" (click)="skipToContent($event, workspace)">Skip to content</a>
    <header>
      <div class="mast">
        <a class="wordmark" routerLink="/"><img src="/brand.svg" alt="" width="34" height="34">
          <strong>AIMI Labs</strong><span>Digital Twin</span>
        </a>
        <app-synthetic-banner [fictional]="fictional()" />
      </div>
      @if (auth.store.warning()) { <p role="alert" class="warning">Your session expires in less than two minutes.</p> }
      @if (auth.store.links().length) {
        <nav aria-label="Exercise shortcuts">
          @for (link of auth.store.links(); track link.label) {
            <a [routerLink]="link.commands" [queryParams]="link.query">{{ link.label }}</a>
          }
        </nav>
      }
    </header>
    <main #workspace id="workspace" tabindex="-1"><router-outlet /></main>
    <footer><span>AIMI Labs · Digital Twin v2.4</span><span>Local demonstration</span></footer>`,
})
export class AppComponent {
  readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly route = signal(this.router.url);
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
      if (/^\/(dt|admin|account)(\/|$)/.test(this.route())) {
        void this.router.navigateByUrl(this.auth.store.session() ? '/dt/exercises' : '/login', { replaceUrl: true });
      }
    });
    const timer = setInterval(() => this.auth.store.tick(Date.now()), 1000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }
}
