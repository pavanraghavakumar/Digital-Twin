import { IconComponent, type IconName } from '../../shared/icon';
import { CdkMenu, CdkMenuItem, CdkMenuTrigger } from '@angular/cdk/menu';
import type { ConnectedPosition } from '@angular/cdk/overlay';
import { Component, DestroyRef, OnInit, computed, inject, input, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { tap } from 'rxjs';
import { MatDialog } from '@angular/material/dialog';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ExerciseMenu } from '../../core/exercise-menu';
import { ProblemHandler, Snapshot } from '../../core/api';
import { AuthService } from '../../core/session';
import { LoadStatusComponent } from '../../admin/results';
import { confirmTarget } from '../../shared/confirm';
import { ProblemPanelComponent } from '../../shared/primitives';
import { FeedControlComponent } from '../../shared/feed-control';
import { DtExerciseService, Exercise, Management, Target, XtPipe, LabelPipe } from '../api';
import { PackageImportDialogComponent } from './import-dialog';
import { domains, matches, searchTerms, type Domain } from './catalogue';
import { overview } from './activity';
import { ExercisePreview } from './preview';
import { ExerciseGuide } from './guide';
import { SceneGalleryComponent } from './scene-gallery';
import { CreatorLauncherComponent } from '../creator/launcher';
import { canCreateExercise } from '../creator/access';
import type { ImportPackageResponse } from '../../core/openapi';

type Row = Exercise | Management;

@Component({
  selector:'app-exercises',
  imports:[IconComponent, CdkMenu, CdkMenuItem, CdkMenuTrigger, RouterLink, LoadStatusComponent, ProblemPanelComponent, XtPipe, LabelPipe, FeedControlComponent,
    ExercisePreview, ExerciseGuide, CreatorLauncherComponent],
  templateUrl:'./list.html',
  styleUrl:'./list.css',
})
export class ExerciseListPageComponent implements OnInit {
  readonly management = input(false);
  private readonly api = inject(DtExerciseService);
  readonly auth = inject(AuthService);
  private readonly dialogs = inject(MatDialog);
  private readonly router = inject(Router);
  private readonly destroy = inject(DestroyRef);
  private readonly errors = inject(ProblemHandler);
  readonly records = new Snapshot<Row[]>(this.errors);
  private readonly menu = inject(ExerciseMenu);
  private readonly route = inject(ActivatedRoute);
  readonly selected = this.menu.current;
  readonly message = signal('');
  readonly problem = signal<ReturnType<ProblemHandler['explain']>|null>(null);
  readonly pending = signal('');
  readonly focused = signal('');
  readonly canImport = computed(() => this.auth.allowed('dt.exercise.manage'));
  readonly canCreate = computed(() => canCreateExercise(this.auth));
  readonly domains = domains;
  readonly domainIcons: Record<Domain,IconName> = {
    land:'mountains', air:'plane', maritime:'waves', logistics:'vehicle',
    equipment:'settings', emergency:'medical', 'multi-domain':'layers', other:'package',
  };
  readonly layout = signal<'cards' | 'list'>('cards');
  readonly search = signal('');
  readonly domain = signal('');
  readonly status = signal('');
  readonly filtered = computed(() => !!(this.search() || this.domain() || this.status()));
  // Filter the same authorised snapshot used for the header totals and feed badges.
  readonly summary = computed(() => overview(this.records.value() ?? [],
    this.management() ? undefined : id=>this.roles(id)));
  readonly trainingCount = computed(()=>this.summary().entries.filter(e=>e.brief.training && !e.brief.historical).length);
  readonly filters = computed(()=>Object.entries(domains).filter(([id])=>
    id===this.domain() || this.summary().groups.some(group=>group.id===id)));
  readonly visible = computed(() => {
    const terms = searchTerms(this.search());
    const status = this.status();
    const flag = status==='running' || status==='review' ? status : undefined;
    return this.summary().entries.filter(entry =>
      (!flag || entry[flag]) && matches(entry,terms,this.domain(),flag ? '' : status));
  });
  readonly managementPosition:ConnectedPosition[] = [
    {originX:'end',originY:'bottom',overlayX:'end',overlayY:'top',offsetY:6},
    {originX:'end',originY:'top',overlayX:'end',overlayY:'bottom',offsetY:-6},
  ];

  clearFilters() {
    this.search.set('');
    this.domain.set('');
    this.status.set('');
  }

  openGallery() {
    const active=this.selected();
    const entry=this.summary().entries.find(({row})=>row.id===active?.id&&row.generation===active.generation);
    this.dialogs.open(SceneGalleryComponent,{
      data:entry?.brief.illustration,width:'1040px',maxWidth:'94vw',maxHeight:'92dvh',
      ariaLabelledBy:'gallery-title',autoFocus:'.dismiss',restoreFocus:true,
    });
  }

  ngOnInit() {
    this.refresh();
    this.destroy.onDestroy(() => this.records.clear());
  }

  refresh() {
    this.records.load(this.api.directory(this.management()).pipe(tap(() => {
      // Old sidebar bookmarks pointed at the directory. Resolve only an allowed
      // destination once the server has confirmed the assignment and generation.
      if (this.management()) return;
      const views = this.route.snapshot.queryParamMap.getAll('view');
      if (views.length !== 1) return;
      const row = this.selected();
      const page = this.menu.pages().find(item => item.path === views[0]);
      if (row && page) {
        void this.router.navigate(['/dt/exercises',row.id,page.route], {
          queryParams:{generation:row.generation}, replaceUrl:true,
        });
      }
    })));
  }

  roles(id:string) {
    return this.auth.store.session()?.assignments?.find(item=>item.scope===id)?.roles.join(' · ');
  }
  can(row:Row,permission:string) {
    if (this.management()) return this.auth.allowed(permission);
    return this.auth.store.session()?.grants.some(g => g.exercise===row.id && g.generation===row.generation &&
      g.permissions.includes(permission));
  }
  has(row:Row,view:string) {return 'views' in row && Array.isArray(row.views) && row.views.includes(view);}

  upload(target?:Target) {
    this.message.set('');
    this.dialogs.open<PackageImportDialogComponent,Target|null,ImportPackageResponse>(PackageImportDialogComponent,{
      data:target ?? null,width:'530px',maxWidth:'96vw',restoreFocus:true,
    }).afterClosed().pipe(takeUntilDestroyed(this.destroy)).subscribe(result => {
      if (!result) return;
      if (target && !this.management() && !result.duplicate && result.generation!==target.generation) {
        window.location.replace('/dt/exercises');
        return;
      }
      this.message.set((result.duplicate ? 'Already installed ' : 'Published ') + result.code + ' · Package ' + result.package_version + ' · ' + result.imported_count + ' imported.');
      this.refresh();
    });
  }

  change(row:Row,action:'open'|'close') {
    if (!this.can(row,'dt.exercise.manage') || this.pending()) return;
    const current = computed(() => this.records.state()==='ready' && !!this.records.value()?.some(item =>
      item.id===row.id && item.generation===row.generation && item.version===row.version && item.name===row.name));
    if (action==='close') {
      confirmTarget(this.dialogs, {title:'Close ' + row.name + '?',action:'Close exercise',current,
        detail:'The exercise will close with its saved time and evidence. Reopening leaves the feed paused.'})
        .pipe(takeUntilDestroyed(this.destroy)).subscribe(yes => {if (yes && current()) this.apply(row,action);});
    } else if (current()) this.apply(row,action);
  }

  private apply(row:Row,action:'open'|'close') {
    this.pending.set(row.id);
    this.message.set('');
    this.problem.set(null);
    this.api.open(row,action).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: () => {
        this.pending.set('');
        this.message.set(row.name + (action==='open' ? ' opened.' : ' closed.'));
        if (action==='open' && !this.management()) {
          void this.router.navigate(['/dt/exercises',row.id,'picture'],{queryParams:{generation:row.generation}});
        } else this.refresh();
      },
      error: (err:unknown) => {
        this.pending.set('');
        this.problem.set(this.errors.explain(err));
        this.refresh();
      },
    });
  }
}
