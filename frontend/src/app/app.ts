import { Component, DestroyRef, computed, inject, signal, viewChild, ElementRef } from '@angular/core';
import { NavigationEnd, NavigationError, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatDialog } from '@angular/material/dialog';
import { NgTemplateOutlet } from '@angular/common';
import { IconComponent, initials } from './shared/icon';
import type { Observable } from 'rxjs';
import { AuthService } from './core/session';
import { ProblemHandler } from './core/api';
import { SyntheticBannerComponent } from './shared/primitives';

@Component({
  selector: 'app-root', imports: [RouterOutlet, RouterLink, RouterLinkActive, SyntheticBannerComponent, IconComponent, NgTemplateOutlet],
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class AppComponent {
  readonly auth = inject(AuthService);
  readonly operator = computed(() => this.auth.allowed('dt.exercise.read'));
  private readonly router = inject(Router);
  readonly route = signal(this.router.url);
  readonly loadFailed = signal(false);
  reload() { window.location.reload(); }
  readonly loginPage = computed(() => this.route().split(/[?#]/)[0] === '/login' && !this.auth.store.session());
  readonly protectedArea = computed(() => /^\/(dt|admin|account)(\/|$)/.test(this.route()));
  readonly initials = initials;
  readonly compact = signal(false);
  private readonly narrow = window.matchMedia('(max-width: 960px)');
  readonly mobile = signal(this.narrow.matches);
  readonly drawer = viewChild<ElementRef<HTMLDialogElement>>('drawer');
  readonly navigation = [
    {url:'/', label:'System overview', group:'Workspace', icon:'overview', permission:'core.config.manage'},
    {url:'/dt/exercises', label:'Exercises', group:'Workspace', icon:'layers', permission:'dt.exercise.read'},
    {url:'/admin/users', label:'Users', group:'Administration', icon:'users', permission:'core.user.manage'},
    {url:'/admin/settings/demo', label:'Demo management', group:'Administration', icon:'package', permission:'core.config.manage'},
    {url:'/admin/settings', label:'Settings', group:'Administration', icon:'settings', permission:'core.config.manage'},
    {url:'/admin/audit', label:'Audit history', group:'Administration', icon:'history', permission:'core.audit.read'},
    {url:'/account/password', label:'Change password', group:'Account', icon:'key', permission:'signed-in'},
  ] as const;
  readonly areas = computed(() => this.navigation.filter(link => this.auth.allowed(link.permission)));
  readonly location = computed(() => {
    const path = this.route().split(/[?#]/)[0];
    if (this.informationPage()) return {group:'Information', label:'Live records'};
    const section = path?.match(/^\/dt\/exercises\/[^/]+\/([^/]+)/)?.[1];
    const views:Record<string,string> = {
      picture:'Site picture', unresolved:'Unresolved reports', geography:'Geography',
      baselines:'Baselines', options:'Options', runs:'Runs', comparisons:'Comparisons',
      decisions:'Decisions', review:'Decision review', analysis:'Scenario analysis',
      batches:'Batch results', rehearsals:'Rehearsal', adversary:'Adversary model',
    };
    if (section && views[section]) return {group:'Exercises',label:views[section]};
    return this.navigation.find(link => link.url === path || (link.url === '/dt/exercises' && path?.startsWith('/dt/exercises/')))
      ?? {group:'Account', label:'Access unavailable'};
  });

  toggleMenu() {
    if (this.mobile()) this.drawer()?.nativeElement.showModal();
    else this.compact.update(value => !value);
  }

  closeMenu() { this.drawer()?.nativeElement.close(); }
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
  readonly informationPage = computed(() => /^\/dt\/exercises\/[^/]+\/information\/?$/.test(this.route().split(/[?#]/)[0] ?? ''));
  readonly fictional = computed(() => this.route().startsWith('/dt/') || this.auth.store.links().length > 0);

  skipToContent(event: Event, workspace: HTMLElement) {
    // The document's base href is /, so a bare fragment would leave /login.
    event.preventDefault();
    workspace.focus();
    workspace.scrollIntoView();
  }

  constructor() {
    const dialogs = inject(MatDialog);
    const resize = () => {
      this.closeMenu();
      this.mobile.set(this.narrow.matches);
    };
    this.narrow.addEventListener('change', resize);
    this.destroy.onDestroy(() => this.narrow.removeEventListener('change', resize));
    this.router.events.pipe(takeUntilDestroyed()).subscribe((event) => {
      if (event instanceof NavigationError) {
        this.closeMenu();
        this.loadFailed.set(true);
      }
      if (event instanceof NavigationEnd) {
        this.loadFailed.set(false);
        this.closeMenu();
        this.route.set(event.urlAfterRedirects);
      }
    });
    this.auth.store.accessLost.pipe(takeUntilDestroyed()).subscribe(() => {
      this.closeMenu();
      this.compact.set(false);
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
