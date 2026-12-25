import { Component, inject } from '@angular/core';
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
        <app-feed-control [target]="x" [snapshot]="x.feed" [available]="stream.status.state()==='ready' && stream.connection()==='online'"
          (updated)="stream.refresh()"/>
        <ng-content select="[update-queue]"/>
      </section>
      @if (x.status==='open') {
        <nav class="exercise-tabs" aria-label="Exercise views">
          <a routerLink="picture" routerLinkActive="selected" ariaCurrentWhenActive="page" queryParamsHandling="merge" [queryParams]="{generation:x.generation}">Site picture</a>
          @if (x.views.includes('geography')) {
            <a routerLink="geography" routerLinkActive="selected" ariaCurrentWhenActive="page" queryParamsHandling="merge" [queryParams]="{generation:x.generation}">{{x.views.includes('training_areas') ? 'Training areas' : 'Geography'}}</a>
          }
          <a routerLink="unresolved" routerLinkActive="selected" ariaCurrentWhenActive="page" queryParamsHandling="merge" [queryParams]="{generation:x.generation}">Unresolved reports</a>
        </nav>
      } @else { <p class="empty">This exercise is closed. <a routerLink="/dt/exercises">Return to exercises</a></p> }
    } @else if (stream.status.busy()) { <p class="empty" role="status">Checking exercise access…</p> }
    @else { <button class="quiet" (click)="stream.sync()" type="button">Retry exercise status</button> }`,
})
export class ExerciseStatusBarComponent { readonly stream = inject(DtStreamService); }

@Component({
  selector:'app-exercise-shell', providers:[DtStreamService],
  imports:[ExerciseStatusBarComponent, RouterOutlet],
  template:`<app-exercise-status-bar/>
    @if (stream.status.value()?.status==='open') { <router-outlet/> }`,
})
export class ExerciseShellComponent { readonly stream = inject(DtStreamService); }
