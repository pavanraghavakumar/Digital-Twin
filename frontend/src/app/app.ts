import { Component, DestroyRef, computed, inject, signal, viewChild, ElementRef } from '@angular/core';
import { NavigationEnd, NavigationError, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatDialog } from '@angular/material/dialog';
import { DatePipe, Location, NgTemplateOutlet } from '@angular/common';
import { CdkMenu, CdkMenuItem, CdkMenuTrigger } from '@angular/cdk/menu';
import type { ConnectedPosition } from '@angular/cdk/overlay';
import { IconComponent, initials } from './shared/icon';
import { timeout, type Observable, type Subscription } from 'rxjs';
import { AuthService } from './core/session';
import { ExerciseMenu } from './core/exercise-menu';
import { DtExerciseService } from './dt/api';
import { ProblemHandler } from './core/api';

@Component({
  selector: 'app-root', imports: [RouterOutlet, RouterLink, RouterLinkActive, IconComponent, NgTemplateOutlet,
    CdkMenu, CdkMenuItem, CdkMenuTrigger, DatePipe],
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class AppComponent {
  readonly auth = inject(AuthService);
  readonly menu = inject(ExerciseMenu);
  private readonly exercises = inject(DtExerciseService);
  private directoryRequest?: Subscription;
  readonly operator = computed(() => this.auth.allowed('dt.exercise.read'));
  readonly matchPage = {paths:'subset', queryParams:'ignored', matrixParams:'ignored', fragment:'ignored'} as const;
  private readonly router = inject(Router);
  // Router.url is still "/" while the initial lazy route loads. Paint the
  // requested shell immediately, then use NavigationEnd for resolved redirects.
  readonly route = signal(inject(Location).path(true) || '/');
  readonly loadFailed = signal(false);
  reload() { window.location.reload(); }
  readonly loginPage = computed(() => /^\/login\/?(?:[?#]|$)/.test(this.route()) && !this.auth.store.session());
  readonly protectedArea = computed(() => /^\/(dt|admin|account)(\/|$)/.test(this.route()));
  readonly exerciseLibrary = computed(() => /^\/dt\/exercises\/?(?:[?#]|$)/.test(this.route()));
  readonly dashboard = computed(() => /^\/dt\/dashboard\/?(?:[?#]|$)/.test(this.route()));
  readonly workspaceExercise = computed(() =>
    !this.exerciseLibrary() && this.route().startsWith('/dt/exercises/') ? this.menu.current() : undefined);
  readonly workspaceTitle = computed(() =>
    this.dashboard() ? 'Workspace overview' :
    this.exerciseLibrary() ? 'Exercise library' : this.workspaceExercise()?.name || 'Tactical Digital Twin');
  readonly initials = initials;
  readonly compact = signal(false);
  private readonly narrow = window.matchMedia('(max-width: 960px)');
  readonly mobile = signal(this.narrow.matches);
  readonly drawer = viewChild<ElementRef<HTMLDialogElement>>('drawer');
  readonly navigation = [
    {url:'/', label:'System overview', group:'Workspace', icon:'overview', permission:'core.config.manage'},
    {url:'/dt/dashboard', label:'Dashboard', group:'Workspace', icon:'overview', permission:'dt.exercise.read'},
    {url:'/dt/exercises', label:'Exercises', group:'Workspace', icon:'layers', permission:'dt.exercise.read'},
    {url:'/dt/combat', label:'3D Combat', group:'Workspace', icon:'package', permission:'dt.exercise.read'},
    {url:'/admin/users', label:'Users', group:'Administration', icon:'users', permission:'core.user.manage'},
    {url:'/admin/settings/demo', label:'Demo management', group:'Administration', icon:'package', permission:'core.config.manage'},
    {url:'/admin/settings', label:'Settings', group:'Administration', icon:'settings', permission:'core.config.manage'},
    {url:'/admin/audit', label:'Audit history', group:'Administration', icon:'history', permission:'core.audit.read'},
  ] as const;
  readonly areas = computed(() => this.navigation.filter(link => this.auth.allowed(link.permission)));
  private readonly profileTrigger = viewChild(CdkMenuTrigger);
  readonly profilePosition: ConnectedPosition[] = [
    {originX:'end', originY:'bottom', overlayX:'end', overlayY:'top', offsetY:8},
  ];

  toggleMenu() {
    if (this.mobile()) this.drawer()?.nativeElement.showModal();
    else this.compact.update(value => !value);
  }

  closeMenu() {
    this.profileTrigger()?.close();
    this.drawer()?.nativeElement.close();
  }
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
        const oldPath = this.route().split(/[?#]/)[0];
        const newPath = event.urlAfterRedirects.split(/[?#]/)[0];
        if (newPath?.startsWith('/dt/') && oldPath !== newPath && !event.urlAfterRedirects.includes('#')) {
          window.scrollTo({top:0, behavior:'instant'});
        }
        this.route.set(event.urlAfterRedirects);
        this.menu.rememberSelection();
        // The dashboard and exercise list both load the full authorised directory.
        this.directoryRequest?.unsubscribe();
        if (this.operator() && !this.menu.loaded() && !this.exerciseLibrary() && !this.dashboard()) {
          this.directoryRequest = this.exercises.directory(false).pipe(timeout(10_000), takeUntilDestroyed(this.destroy))
            .subscribe({error:() => { /* Exercises remains available for retry. */ }});
        }
      }
    });
    this.auth.store.accessLost.pipe(takeUntilDestroyed()).subscribe(() => {
      this.directoryRequest?.unsubscribe();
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
