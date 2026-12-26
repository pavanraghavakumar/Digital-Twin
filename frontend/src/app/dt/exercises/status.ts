import { Component, inject, signal, ViewEncapsulation } from '@angular/core';
import { UpdateQueueComponent } from '../update-queue/queue';
import { DatePipe } from '@angular/common';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { DtStreamService } from '../../core/stream';
import { ProblemPanelComponent } from '../../shared/primitives';
import { FeedControlComponent } from '../../shared/feed-control';
import { LabelPipe, XtPipe } from '../api';

@Component({
  selector:'app-exercise-status-bar',
  imports:[DatePipe, XtPipe, LabelPipe, RouterLink, RouterLinkActive, FeedControlComponent, ProblemPanelComponent],
  template:`
    @if (stream.status.problem(); as problem) {
      <app-problem-panel [problem]="problem" [stale]="!!stream.status.value()"/>
    }
    @if (stream.status.value(); as x) {
      <section class="panel status-strip" aria-label="Exercise status">
        <div class="strip-main">
          <div>
            <span class="eyebrow">{{x.code}}</span>
            <strong>{{x.name}}</strong>
            <div class="secondary code">Generation {{x.generation}}</div>
          </div>
          <div><span class="secondary">Exercise time</span><time class="clock">{{stream.clock() | xt:true}}</time></div>
          <div><strong>{{x.connectivity | label}}</strong><span class="secondary">Last report {{x.latest_report_xt | xt:true}}</span></div>
          <div><strong>{{x.stale}} stale · {{x.unreported}} unreported</strong>
            <span class="secondary">Verified at {{stream.status.checked() | date:'HH:mm:ss'}} local</span></div>
          <span class="status" [class.warning]="stream.connection()!=='online'">{{stream.connection()==='online' ? 'Live updates' : (stream.connection() | label)}}</span>
        </div>
        @if (stream.connection()==='retrying' || stream.connection()==='resync') {
          <div class="warning" role="status">Live updates interrupted. Showing the last verified snapshot.
            <button class="quiet" type="button" (click)="stream.sync()">Reconnect</button></div>
        }
        <button class="quiet control-toggle" type="button" aria-controls="exercise-controls"
          [attr.aria-expanded]="controlsOpen()" (click)="controlsOpen.set(!controlsOpen())">
          {{controlsOpen() ? 'Hide' : 'Show'}} exercise controls · {{x.feed.state | label}}
        </button>
        <div id="exercise-controls" [class.revealed]="controlsOpen()">
          <app-feed-control [target]="x" [snapshot]="x.feed" [available]="stream.status.state()==='ready' && stream.connection()==='online'"
            (updated)="stream.refresh()"/>
          <ng-content select="[update-queue]"/>
        </div>
      </section>
      @if (x.status==='open') {
        <nav class="exercise-tabs" aria-label="Exercise views">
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
export class ExerciseStatusBarComponent {
  readonly stream = inject(DtStreamService);
  readonly controlsOpen = signal(false);
  readonly tabs=[
    {path:'baselines',name:'Baselines'},{path:'options',name:'Options'},
    {path:'runs',name:'Runs'},{path:'comparisons',name:'Comparisons'},
    {path:'decisions',name:'Decisions'},{path:'review',name:'Review'},
  ];
}

@Component({
  selector:'app-exercise-shell', providers:[DtStreamService],
  imports:[ExerciseStatusBarComponent, RouterOutlet, UpdateQueueComponent],
  styleUrl:'../planning/planning.css',encapsulation:ViewEncapsulation.None,
  template:`<app-exercise-status-bar>
      @if (stream.status.value()?.status==='open') { <app-update-queue update-queue/> }
    </app-exercise-status-bar>
    @if (stream.status.value()?.status==='open') { <router-outlet/> }`,
})
export class ExerciseShellComponent { readonly stream = inject(DtStreamService); }
