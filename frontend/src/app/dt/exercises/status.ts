import { Component, computed, inject, signal, ViewEncapsulation } from '@angular/core';
import { profile } from './catalogue';
import { UpdateQueueComponent } from '../update-queue/queue';
import { DatePipe } from '@angular/common';
import { ActivatedRoute, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { DtStreamService } from '../../core/stream';
import { ProblemPanelComponent } from '../../shared/primitives';
import { FeedControlComponent } from '../../shared/feed-control';
import { LabelPipe, XtPipe } from '../api';

@Component({
  selector:'app-exercise-status-bar',
  imports:[DatePipe, XtPipe, LabelPipe, FeedControlComponent, UpdateQueueComponent],
  template:`
    @if (stream.status.value(); as x) {
      <section class="panel status-strip" aria-label="Exercise status">
        <div class="strip-main">
          <div class="exercise-clock"><span>Exercise time</span><time class="clock">{{stream.clock() | xt:true}}</time></div>
          <span>{{x.stale}} stale · {{x.unreported}} unreported</span>
          <span class="status" [class.warning]="stream.connection()!=='online'">{{stream.connection()==='online' ? 'Live updates' : (stream.connection() | label)}}</span>
          <button class="quiet control-toggle" type="button" aria-controls="exercise-controls"
            [attr.aria-expanded]="controlsOpen()" (click)="controlsOpen.set(!controlsOpen())">
            {{controlsOpen() ? 'Hide' : 'Show'}} exercise controls · {{x.feed.state | label}}
          </button>
        </div>
        <div id="exercise-controls" [class.revealed]="controlsOpen()">
          <div class="exercise-detail">
            <strong>{{x.code}} · {{x.name}}</strong>
            <span>{{x.connectivity | label}}</span>
            <span>Last report {{x.latest_report_xt | xt:true}}</span>
            <span>Verified at {{stream.status.checked() | date:'HH:mm:ss'}} local</span>
            <span>Generation {{x.generation}}</span>
          </div>
          <app-feed-control [target]="x" [snapshot]="x.feed" [available]="stream.status.state()==='ready' && stream.connection()==='online'"
            (updated)="stream.refresh()"/>
          <app-update-queue/>
        </div>
      </section>
    }`,
})
export class ExerciseStatusBarComponent {
  readonly stream = inject(DtStreamService);
  readonly controlsOpen = signal(inject(ActivatedRoute).snapshot.queryParamMap.get('controls')==='open');
}

@Component({
  selector:'app-exercise-shell', providers:[DtStreamService],
  host:{'[style.--exercise-cover]':'cover()'},
  imports:[RouterOutlet, RouterLink, RouterLinkActive, ProblemPanelComponent],
  styleUrl:'../planning/planning.css',encapsulation:ViewEncapsulation.None,
  template:`
    @if (stream.status.problem(); as problem) {
      <app-problem-panel [problem]="problem" [stale]="!!stream.status.value()"/>
    }
    @if (stream.status.value(); as x) {
      @if (x.status==='open') {
        @if (stream.connection()==='retrying' || stream.connection()==='resync') {
          <div class="warning" role="status">Live updates interrupted. Showing the last verified snapshot.
            <button class="quiet" type="button" (click)="stream.sync()">Reconnect</button></div>
        }
        <router-outlet/>
        <nav class="exercise-tabs" aria-label="Exercise views">
          <a routerLink="twin" routerLinkActive="selected" ariaCurrentWhenActive="page" [queryParams]="{generation:x.generation}">Digital twin</a>
          <a routerLink="picture" routerLinkActive="selected" ariaCurrentWhenActive="page" queryParamsHandling="merge" [queryParams]="{generation:x.generation}">Site picture</a>
          @if (x.views.includes('geography')) {
            <a routerLink="geography" routerLinkActive="selected" ariaCurrentWhenActive="page" queryParamsHandling="merge" [queryParams]="{generation:x.generation}">{{x.views.includes('training_areas') ? 'Training areas' : 'Geography'}}</a>
          }
          <a routerLink="unresolved" routerLinkActive="selected" ariaCurrentWhenActive="page" queryParamsHandling="merge" [queryParams]="{generation:x.generation}">Unresolved reports</a>
          @for(tab of tabs;track tab.path) {
            <a [routerLink]="tab.path" routerLinkActive="selected" ariaCurrentWhenActive="page"
              [queryParams]="{generation:x.generation}">{{tab.name}}</a>
          }
          @if (x.code !== 'EX-LANTERN-01') {
            <a routerLink="analysis" routerLinkActive="selected" ariaCurrentWhenActive="page" [queryParams]="{generation:x.generation}">Analysis</a>
            <a routerLink="adversary" routerLinkActive="selected" ariaCurrentWhenActive="page" [queryParams]="{generation:x.generation}">Adversary model</a>
            <a routerLink="information" [queryParams]="{generation:x.generation}">Live information</a>
          }
        </nav>
      } @else { <p class="empty">This exercise is closed. <a routerLink="/dt/exercises">Return to exercises</a></p> }
    } @else if (stream.status.busy()) { <p class="empty" role="status">Checking exercise access…</p> }
    @else { <button class="quiet" (click)="stream.sync()" type="button">Retry exercise status</button> }`,
})
export class ExerciseShellComponent {
  readonly stream = inject(DtStreamService);
  // Never build a URL from the incoming exercise code. Only a matched catalogue
  // profile can select a local reference photo for the workspace header.
  readonly cover = computed(() => {
    const row=this.stream.status.value();
    const illustration=row && profile(row).illustration;
    return illustration && illustration!=='other' ? 'url("/exercise-photos/'+illustration+'.jpg")' : null;
  });
  readonly tabs=[
    {path:'baselines',name:'Baselines'},{path:'options',name:'Options'},
    {path:'runs',name:'Runs'},{path:'comparisons',name:'Comparisons'},
    {path:'decisions',name:'Decisions'},{path:'review',name:'Review'},
  ];
}
