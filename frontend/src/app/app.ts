import { Component, DestroyRef, DOCUMENT, computed, effect, inject, signal, viewChild, ElementRef } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { NavigationEnd, NavigationError, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatDialog } from '@angular/material/dialog';
import { DatePipe, Location, NgTemplateOutlet } from '@angular/common';
import { CdkMenu, CdkMenuItem, CdkMenuTrigger } from '@angular/cdk/menu';
import type { ConnectedPosition } from '@angular/cdk/overlay';
import { IconComponent, initials } from './shared/icon';
import { timeout, type Observable, type Subscription } from 'rxjs';
import { AuthService } from './core/session';
import { accountPages, auditPages, managementPages, platformDashboards } from './core/pages';
import { ExerciseMenu } from './core/exercise-menu';
import { WorkspaceTools } from './core/workspace-tools';
import { WorkflowHeader } from './core/workflow-header';
import { DtExerciseService } from './dt/api';
import { ProblemHandler } from './core/api';

@Component({
  selector: 'app-root', imports: [RouterOutlet, RouterLink, RouterLinkActive, IconComponent, NgTemplateOutlet,
    CdkMenu, CdkMenuItem, CdkMenuTrigger, DatePipe, WorkspaceTools],
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class AppComponent {
  readonly auth = inject(AuthService);
  readonly menu = inject(ExerciseMenu);
  readonly workflow = inject(WorkflowHeader);
  private readonly exercises = inject(DtExerciseService);
  private directoryRequest?: Subscription;
  readonly operator = computed(() => this.auth.allowed('dt.exercise.read'));
  readonly matchPage = {paths:'subset', queryParams:'ignored', matrixParams:'ignored', fragment:'ignored'} as const;
  readonly exactPage={...this.matchPage, paths:'exact'} as const;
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
  readonly activeSection = computed(()=>{
    const segment=this.route().match(/^\/dt\/exercises\/[^/]+\/([^/?#]+)/)?.[1];
    return segment==='batches'||segment==='rehearsals'?'analysis':segment;
  });
  readonly workspaceTitle = computed(() =>
    this.route().startsWith('/admin/audit/dashboard') ? 'Audit overview' :
    this.route().startsWith('/admin/dashboard') ? 'Administration overview' :
    this.dashboard() ? 'Workspace overview' :
    this.exerciseLibrary() ? 'Exercise library' : this.workspaceExercise()?.name || 'Tactical Digital Twin');
  readonly initials = initials;
  keepSelection(next:string) {
    const related=['picture','geography','unresolved'];
    return related.includes(this.activeSection() ?? '') && related.includes(next);
  }
  readonly compact = signal(false);
  private readonly narrow = window.matchMedia('(max-width: 960px)');
  readonly mobile = signal(this.narrow.matches);
  readonly drawer = viewChild<ElementRef<HTMLDialogElement>>('drawer');
  readonly navigation = [
    ...platformDashboards.map(page=>({...page,url:'/admin/'+page.path})),
    {url:'/', label:'System overview', group:'Workspace', icon:'overview', permission:'core.config.manage'},
    {url:'/dt/dashboard', label:'Dashboard', group:'Workspace', icon:'overview', permission:'dt.exercise.read'},
    {url:'/dt/exercises', label:'Exercises', group:'Workspace', icon:'layers', permission:'dt.exercise.read'},
    {url:'/dt/combat', label:'3D Combat', group:'Workspace', icon:'package', permission:'dt.exercise.read'},
    {url:'/admin/users', label:'Users', group:'Administration', icon:'users', permission:'core.user.manage'},
    ...managementPages.map(page=>({...page,url:'/admin/'+page.path})),
    {url:'/admin/settings/scenarios', label:'Scenario management', group:'Administration', icon:'package', permission:'core.config.manage'},
    {url:'/admin/settings', label:'Settings', group:'Administration', icon:'settings', permission:'core.config.manage'},
    {url:'/admin/audit', label:'Audit history', group:'Audit', icon:'history', permission:'core.audit.read'},
    ...auditPages.map(page=>({...page,url:'/admin/'+page.path})),
    ...accountPages.map(page=>({...page,url:'/account/'+page.path})),
  ] as const;
  readonly areas = computed(() => {
    if (this.auth.store.session()?.forced) return [];
    const pages=this.navigation.filter(link => this.auth.allowed(link.permission));
    if (pages.filter(link=>link.label==='Dashboard').length<2) return pages;
    return pages.map(link=>link.label!=='Dashboard' ? link : {...link,
      label:link.url==='/dt/dashboard'?'Exercise dashboard':
        link.url==='/admin/dashboard'?'Admin dashboard':'Audit dashboard'});
  });
  readonly shortcuts = computed(()=>this.workspaceExercise() ?
    this.auth.store.links().filter(link=>link.label==='Compare' || link.label==='Run replay') : []);
  private readonly navigationList=viewChild<ElementRef<HTMLElement>>('navigationList');
  private readonly pageLabel=computed(()=>{
    const path=this.route().split(/[?#]/)[0];
    if(this.loginPage())return 'Sign in';
    if(path==='/account/password')return 'Change password';
    if(path==='/denied')return 'Access unavailable';
    if(this.activeSection()==='combat')return '3D Combat';
    return this.menu.pages().find(page=>page.route===this.activeSection())?.label ??
      this.areas().find(link=>link.url===path)?.label;
  });
  private readonly profileTrigger = viewChild(CdkMenuTrigger);
  readonly profilePosition: ConnectedPosition[] = [
    {originX:'end', originY:'bottom', overlayX:'end', overlayY:'top', offsetY:8},
  ];

  toggleMenu() {
    if (this.mobile()) {
      const drawer=this.drawer()?.nativeElement;
      drawer?.showModal();
      const list=drawer?.querySelector<HTMLElement>('.navigation-list');
      if(list)this.revealPage(list);
    } else this.compact.update(value => !value);
  }

  // Scroll only the navigation. Route changes must leave the content's scroll
  // position and the keyboard user's focus alone.
  revealPage(list:HTMLElement) {
    requestAnimationFrame(()=>{
      if (!list.isConnected || !list.clientHeight) return;
      const active=list.querySelector<HTMLElement>('[aria-current="page"]');
      if (!active) return;
      const bounds=list.getBoundingClientRect();
      const row=active.getBoundingClientRect();
      if (row.bottom>bounds.bottom-6) list.scrollTop+=row.bottom-bounds.bottom+6;
      else if (row.top<bounds.top+6) list.scrollTop+=row.top-bounds.top-6;
    });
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
    const title=inject(Title);
    // A native base-select picker dispatches Escape from its focused option.
    // Leave the browser's close action intact, but keep that first Escape
    // away from enclosing dialogs and document-level playback shortcuts.
    const doc=inject(DOCUMENT);
    // Native labels forward pointer clicks to their control, including clicks
    // in blank padding around a select. Keep label focus and accessible names
    // but reserve the popup for the actual field and keyboard activation.
    const focusSelect=(event:MouseEvent)=>{
      if(!event.detail||event.defaultPrevented||!(event.target instanceof Element))return;
      const label=event.target.closest('label');
      const control=label?.control;
      if(!(control instanceof HTMLSelectElement)||control.multiple||control.size>1||
        event.target.closest('select,a,button,input,textarea,summary,[role="button"]'))return;
      event.preventDefault();
      if(!control.matches(':disabled'))control.focus({preventScroll:true});
    };
    doc.addEventListener('click',focusSelect);
    this.destroy.onDestroy(()=>doc.removeEventListener('click',focusSelect));
    if(doc.defaultView?.CSS?.supports('selector(select:open)')){
      const dismissPicker=(event:KeyboardEvent)=>{
        if(event.key==='Escape' && event.target instanceof Element && event.target.closest('select:open')){
          event.stopPropagation();
        }
      };
      doc.addEventListener('keydown',dismissPicker,true);
      this.destroy.onDestroy(()=>doc.removeEventListener('keydown',dismissPicker,true));
    }
    effect(()=>{
      // Keep account names, exercise IDs and query parameters out of tab history.
      const label=this.pageLabel();
      title.setTitle((label ? label+' · ' : '')+'Digital Twin · AIMI Labs');
      const list=this.navigationList();
      if(list && label)this.revealPage(list.nativeElement);
    });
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
        if (oldPath !== newPath && !event.urlAfterRedirects.includes('#')) {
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
