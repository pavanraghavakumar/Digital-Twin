import { DatePipe } from '@angular/common';
import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { tap } from 'rxjs';
import { VirtualRecordsComponent } from './virtual-records';
import { AreaChangesComponent } from './area-changes';
import { ExerciseStatusBarComponent } from '../exercises/status';
import { BusinessBridgeComponent } from '../information/business-bridge';
import type { PictureRecord } from './service';
import { ProblemHandler, Snapshot } from '../../core/api';
import { DtStreamService } from '../../core/stream';
import { ProblemPanelComponent } from '../../shared/primitives';
import { Query, ScopedApi, XtPipe } from '../api';
import { DtPictureService, Picture, availability, filterKeys, queryFilters } from './service';
import { RecordFilterComponent, RecordTableComponent, RecordDetailDrawerComponent, AvailabilityTotalsComponent, SiteOverviewComponent } from './components';

@Component({
  selector:'app-picture',
  imports:[DatePipe, XtPipe, RouterLink, ProblemPanelComponent, ExerciseStatusBarComponent, RecordFilterComponent, AvailabilityTotalsComponent,
    RecordTableComponent, VirtualRecordsComponent, SiteOverviewComponent, RecordDetailDrawerComponent, AreaChangesComponent,BusinessBridgeComponent],
  templateUrl:'./picture.html',
})
export class PicturePageComponent {
  readonly availability=availability;
  private readonly api = inject(DtPictureService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly scoped = inject(ScopedApi);
  readonly stream = inject(DtStreamService);
  private readonly query = toSignal(this.route.queryParamMap,{requireSync:true});
  readonly selected = computed(() => this.query().get('selected'));
  readonly filters = computed(() => queryFilters(Object.fromEntries(filterKeys.map(k => [k,this.query().get(k) ?? '']))),
    {equal:(a,b) => JSON.stringify(a)===JSON.stringify(b)});
  readonly page = new Snapshot<Picture>(inject(ProblemHandler));
  readonly loaded=signal<PictureRecord[]>([]);
  readonly selectedVisible = computed(() => {
    const response=this.page.value()?.rows;
    return !!(response && (response.total>50 ? this.loaded():response.items).some(item=>item.id===this.selected()));
  });
  readonly comparison = computed(() => this.scoped.store.scope()?.links.compare);
  readonly cursor = computed(() => this.query().get('cursor'));
  readonly highlight = signal<ReadonlySet<string>>(new Set());
  private markerTimer?:ReturnType<typeof setTimeout>;
  private priorFocus?:HTMLElement;

  constructor() {
    effect(() => {
      const filters = this.filters();
      const cursor = this.cursor();
      this.stream.changed();
      untracked(() => this.load(filters,cursor));
    });
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(this.markerTimer);
      this.stream.transition.set(null);
      this.page.clear();
    });
  }

  load(filters=this.filters(), cursor=this.cursor()) {
    this.page.load(this.api.load(filters,cursor).pipe(tap(result=> {
      this.stream.transition.set(result.summary.next_transition_xt);
      // A confirmed feed batch may change several rows and carry only the batch ID.
      const prior=this.page.value();
      if (!prior || window.matchMedia('(prefers-reduced-motion:reduce)').matches) return;
      const before=new Map(prior.rows.items.map(row=>[row.id,row]));
      const changed=new Set<string>();
      for(const row of result.rows.items) {
        const last=before.get(row.id);
        if (last && (last.projection_seq!==row.projection_seq || last.freshness!==row.freshness ||
            last.has_conflict!==row.has_conflict || last.availability!==row.availability)) changed.add(row.id);
      }
      if (changed.size) {
        clearTimeout(this.markerTimer);
        this.highlight.set(changed);
        this.markerTimer=setTimeout(()=>this.highlight.set(new Set()),1500);
      }
    })));
  }

  apply(filters:Query) {
    const query = queryFilters(filters);
    void this.router.navigate([], {relativeTo:this.route,queryParams:{
      ...query, generation:this.scoped.current().generation, selected:this.selected(),
    }});
  }

  select(id:string|null) {
    if (id) this.priorFocus = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
    void this.router.navigate([], {relativeTo:this.route,queryParamsHandling:'merge',
      queryParams:{selected:id,generation:this.scoped.current().generation}}).then(() => {
        if (!id) { this.priorFocus?.focus(); return; }
        const drawer=document.getElementById('evidence-view');
        if (!drawer) return;
        drawer.focus({preventScroll:true});
        if (getComputedStyle(drawer).position!=='sticky' || drawer.getBoundingClientRect().top>window.innerHeight-150) {
          drawer.scrollIntoView({block:'start'});
        }
      });
  }
}
