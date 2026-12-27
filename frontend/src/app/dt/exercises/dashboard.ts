import { Component, computed, inject, linkedSignal, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { LoadStatusComponent } from '../../admin/results';
import { ProblemHandler, Snapshot } from '../../core/api';
import { IconComponent } from '../../shared/icon';
import { DtExerciseService, XtPipe } from '../api';
import { domains, type DirectoryRow } from './catalogue';
import { overview } from './activity';
import { ExercisePreview } from './preview';

type Filter = 'all' | 'open' | 'running' | 'review';

@Component({
  selector:'app-exercise-dashboard',
  imports:[RouterLink, IconComponent, XtPipe, LoadStatusComponent, ExercisePreview],
  templateUrl:'./dashboard.html', styleUrl:'./dashboard.css',
})
export class ExerciseDashboardComponent {
  private readonly api = inject(DtExerciseService);
  readonly records = new Snapshot<DirectoryRow[]>(inject(ProblemHandler));
  readonly summary = computed(() => overview(this.records.value() ?? []));
  readonly domains = domains;
  readonly filter = signal<Filter>('all');
  readonly domain = signal('');
  readonly domainName = computed(() => this.summary().groups.find(g=>g.id===this.domain())?.label);
  readonly visible = computed(() => {
    const filter = this.filter(), domain = this.domain();
    return this.summary().entries.filter(entry =>
      (!domain || entry.brief.domain===domain) && (filter==='all' || entry[filter]))
      .sort((a,b) => Number(b.review)-Number(a.review) || Number(b.open)-Number(a.open) ||
        a.row.name.localeCompare(b.row.name));
  });
  readonly pageSize = 5;
  readonly page = linkedSignal<number>(() => { this.visible(); return 0; });
  readonly start = computed(() => this.page()*this.pageSize);
  readonly end = computed(() => Math.min(this.start()+this.pageSize,this.visible().length));
  readonly shown = computed(() => this.visible().slice(this.start(),this.end()));

  ngOnInit() { this.refresh(); }
  ngOnDestroy() { this.records.clear(); }
  refresh() { this.records.load(this.api.directory(false)); }

  choose(filter:Filter) {
    this.domain.set('');
    this.filter.set(filter);
  }
  chooseDomain(id:string) {
    this.filter.set('all');
    this.domain.update(current=>current===id?'':id);
  }
}
