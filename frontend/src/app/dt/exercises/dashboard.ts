import { Component, computed, inject, linkedSignal, signal } from '@angular/core';
import { DecimalPipe, PercentPipe } from '@angular/common';
import { DomainChartComponent } from './domain-chart';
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
  emergency:'#dc4776', equipment:'#9e6100', 'multi-domain':'#36a0e1', other:'#657894',
};

@Component({
  selector:'app-exercise-dashboard',
  imports:[DomainChartComponent, DepthBarComponent, FormsModule, RouterLink, IconComponent, XtPipe, LoadStatusComponent, ExercisePreview, PercentPipe, DecimalPipe],
  templateUrl:'./dashboard.html', styleUrl:'./dashboard.css',
})
export class ExerciseDashboardComponent {
  private readonly api = inject(DtExerciseService);
  readonly records = new Snapshot<DirectoryRow[]>(inject(ProblemHandler));
  readonly summary = computed(() => overview(this.records.value() ?? []));
  readonly domains = domains;
  readonly colors = colors;
  readonly slices=computed(()=>this.summary().groups.map(({id,count})=>({id,count,color:colors[id]})));
  readonly filterLabels = {all:'All exercises', open:'Open exercises', running:'Running feeds', review:'Needs review'};
  readonly filter = signal<ActivityFilter>('all');
  readonly domain = signal('');
  readonly inspecting = signal('');
  // Filtering reflows the list and can put the pointer over another legend
  // item without a move. Keep the selection, label and ring in sync.
  readonly inspected = computed(() => this.summary().groups.find(g=>g.id===(this.domain() || this.inspecting())));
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
