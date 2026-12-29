import { Component, computed, inject, signal, ViewEncapsulation } from '@angular/core';
import { profile } from './catalogue';
import { UpdateQueueComponent } from '../update-queue/queue';
import { DatePipe } from '@angular/common';
import { ActivatedRoute, RouterLink, RouterOutlet } from '@angular/router';
import { DtStreamService } from '../../core/stream';
import { ProblemPanelComponent } from '../../shared/primitives';
import { FeedControlComponent } from '../../shared/feed-control';
import { LabelPipe, XtPipe } from '../api';
import { JourneyBarComponent } from '../journey/bar';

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
            [refreshingOnline]="stream.connection()==='online' && stream.status.state()==='refreshing'"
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
  imports:[RouterOutlet, RouterLink, ProblemPanelComponent,JourneyBarComponent],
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
        <app-journey-bar/>
        <router-outlet/>
      } @else { <p class="empty">This exercise is closed. <a routerLink="/dt/exercises">Return to exercises</a></p> }
    } @else if (stream.status.busy()) { <p class="empty" role="status">Checking exercise access…</p> }
    @else { <button class="quiet" (click)="stream.sync()" type="button">Retry exercise status</button> }`,
})
export class ExerciseShellComponent {
  readonly stream = inject(DtStreamService);
  // Never build a URL from the incoming exercise code. Only a matched catalogue
  // profile can select a local training scene for the workspace header.
  readonly cover = computed(() => {
    const row=this.stream.status.value();
    const illustration=row && profile(row).illustration;
    return illustration && illustration!=='other' ? 'url("/exercise-photos/'+illustration+'.jpg")' : null;
  });
}
