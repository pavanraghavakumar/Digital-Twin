import { Component, computed, inject, linkedSignal, signal } from '@angular/core';
import { DomainChartComponent } from './domain-chart';
import { ChartModeComponent } from '../../shared/chart-mode';
import { DepthBarComponent } from '../../shared/depth-bar';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { LoadStatusComponent } from '../../admin/results';
import { ProblemHandler, Snapshot } from '../../core/api';
import { IconComponent } from '../../shared/icon';
import { DtExerciseService, XtPipe } from '../api';
import { domains, type DirectoryRow, type Domain } from './catalogue';
import { overview, selectActivity, type ActivityFilter, type ActivityOrder } from './activity';
import { ExercisePreview } from './preview';

const colors:Record<Domain,string> = {
  land:'#1470df', air:'#0dada7', maritime:'#7155de', logistics:'#db6b37',
  emergency:'#dc4776', 'multi-domain':'#36a0e1', other:'#657894',
};

@Component({
  selector:'app-exercise-dashboard',
  imports:[ChartModeComponent, DomainChartComponent, DepthBarComponent, FormsModule, RouterLink, IconComponent, XtPipe, LoadStatusComponent, ExercisePreview],
  templateUrl:'./dashboard.html', styleUrl:'./dashboard.css',
})
export class ExerciseDashboardComponent {
  private readonly api = inject(DtExerciseService);
  readonly records = new Snapshot<DirectoryRow[]>(inject(ProblemHandler));
  readonly summary = computed(() => overview(this.records.value() ?? []));
  readonly domains = domains;
  readonly colors = colors;
  readonly flatCharts=signal(false);
  readonly slices=computed(()=>this.summary().groups.map(({id,count})=>({id,count,color:colors[id]})));
  readonly filterLabels = {all:'All exercises', open:'Open exercises', running:'Running feeds', review:'Needs review'};
  readonly filter = signal<ActivityFilter>('all');
  readonly domain = signal('');
  readonly query = signal('');
  readonly order = signal<ActivityOrder>('priority');
  readonly filtered = computed(() => this.filter()!=='all' || !!this.domain() || !!this.query().trim());
  readonly domainName = computed(() => this.summary().groups.find(g=>g.id===this.domain())?.label);
  readonly visible = computed(() => selectActivity(
    this.summary().entries, this.filter(), this.domain(), this.query(), this.order()));
  readonly pageSize = 5;
  readonly page = linkedSignal<number>(() => { this.visible(); return 0; });
  readonly start = computed(() => this.page()*this.pageSize);
  readonly end = computed(() => Math.min(this.start()+this.pageSize,this.visible().length));
  readonly shown = computed(() => this.visible().slice(this.start(),this.end()));

  // The ring and its keyboard-accessible legend always describe the same full directory.
  readonly ring = computed(() => {
    const {total,groups} = this.summary();
    if (!total) return 'none';
    let count = 0;
    const stops = groups.map(group => {
      const start = count * 360 / total;
      count += group.count;
      const end = count * 360 / total;
      const gap = groups.length===1 ? 0 : Math.min(1.5,(end-start)/8);
      return colors[group.id]+' '+start+'deg '+(end-gap)+'deg, transparent '+(end-gap)+'deg '+end+'deg';
    });
    return 'conic-gradient('+stops.join(',')+')';
  });

  ngOnInit() { this.refresh(); }
  ngOnDestroy() { this.records.clear(); }
  refresh() { this.records.load(this.api.directory(false)); }

  clearFilters() {
    this.domain.set('');
    this.query.set('');
    this.filter.set('all');
  }
  chooseDomain(id:string) {
    this.domain.update(current=>current===id?'':id);
  }
}
