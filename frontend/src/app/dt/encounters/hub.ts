import { Component, ElementRef, computed, effect, inject, linkedSignal, signal, untracked, viewChild } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { takeUntilDestroyed, toObservable, toSignal } from '@angular/core/rxjs-interop';
import { auditTime, skip } from 'rxjs';
import { ExerciseMenu } from '../../core/exercise-menu';
import { DtStreamService } from '../../core/stream';
import { IconComponent } from '../../shared/icon';
import { CombatComponent } from '../combat/combat';
import { View, Workspace } from '../planning/state';
import { PlaybackDialog } from '../run-playback/launcher';
import { defaultScene } from '../run-playback/scene';
import { DtSimulationService } from '../runs/service';
import { matchingPlans, newestFirst, selectedRun } from '../runs/selection';
import { XtPipe } from '../api';
import { battles, type Battle, type Domain } from './battles';
import { BattlePlayerComponent } from './player';

@Component({
  selector:'app-battle-hub',
  imports:[CombatComponent,BattlePlayerComponent,RouterLink,XtPipe,IconComponent],
  styleUrl:'./hub.css',
  template:`
    <section class="library" aria-labelledby="lib-heading">
      <header>
        <div>
          <small>3D COMBAT &nbsp; / &nbsp; {{battles.length}} SCENARIOS</small>
          <h1 id="lib-heading">Battle library</h1>
          <span class="mode">{{selected()?'Saved projection':practising()?'Fictional practice':'Select a source'}} · {{visible().length}} {{domain().toLowerCase()}} scenes</span>
        </div>
        <div class="filters" role="group" aria-label="Battle environment">
          @for (d of domains; track d) {
            <button type="button" [attr.aria-pressed]="domain()===d" (click)="domain.set(d)">
              <svg aria-hidden="true" viewBox="0 0 24 24">
                @switch(d){
                  @case('Land'){<path d="M2 19 9 5l4 8 3-6 6 12H2ZM7 9l2 1 2-1M13 13l1.5 3"/>}
                  @case('Sea'){<path d="M3 6q2-3 5 0t5 0 5 0 4 0M3 12q2-3 5 0t5 0 5 0 4 0M3 18q2-3 5 0t5 0 5 0 4 0"/>}
                  @case('Air'){<path d="M10 9V5q2-6 4 0v4l8 5v2l-8-2v4l2 2v1l-4-1-4 1v-1l2-2v-4l-8 2v-2Z"/>}
                }
              </svg>
              {{d}} <span>{{count(d)}}</span>
            </button>
          }
        </div>
      </header>
      @if(ws && history){
        <div class="source">
          <label>Scene source
            <select #source [value]="selected()?.id ?? (practising()?'practice':'missing')" (change)="choose(source.value)">
              @if(!practising() && !selected()){
                <option value="missing" selected disabled>{{history.busy()?'Checking saved runs…':waiting()?'Run in progress':'Saved run unavailable'}}</option>
              }
              <option value="practice" [selected]="practising()">Practice scenarios</option>
              @if(available().length){
                <optgroup label="Saved projections · activity timelines">
                  @for(r of available();track r.id){
                    <option [value]="r.id" [selected]="r.id===selected()?.id">{{r.option_name}} v{{r.version_no}} · {{r.baseline_name}} · {{r.id.slice(0,8)}}</option>
                  }
                </optgroup>
              }
            </select>
          </label>
          @if(history.problem()){
            <p role="alert">Saved runs could not be verified.
              @if(!practising()){<button type="button" (click)="choose('practice')">Use practice scenarios</button>}
            </p>
          } @else if(!history.value()){<p role="status">Checking saved runs…</p>}
          @else if(selected();as r){
            <div>
              <strong>Projected · {{r.activities.length}} activities · {{r.baseline_xt|xt}}–{{r.horizon_xt|xt}}</strong>
              <p>These vehicles show saved task progress. Choose practice for battles and the blueprint.</p>
              <a [routerLink]="ws.link('runs',r.id)" [queryParams]="ws.query">Open simulation result</a>
            </div>
          } @else if(waiting() && !practising()){
            <p role="status">This simulation is still running. Its saved replay will appear here when ready.</p>
          } @else if(requested().length && !practising()){
            <p role="alert">This result has no available replay. Choose another run or practice mode.</p>
          } @else {
            <p>Choose a card to play a fictional battle. Select a saved projection to review a plan from
              <a [routerLink]="ws.link('runs')" [queryParams]="ws.query">Simulation runs</a></p>
          }
          @if(selected()){
            <button type="button" class="to-practice" (click)="choose('practice')"><app-icon name="package"/>Back to battles</button>
          }
          <button type="button" class="refresh" [disabled]="history.busy()" (click)="refresh()">
            <app-icon name="refresh"/>
            {{history.problem()?'Retry saved runs':'Refresh saved runs'}}
          </button>
        </div>
      } @else if(!practising()){
        <div class="source">
          <p role="alert">A saved run needs its exercise. Open the result from Simulation runs, or choose practice explicitly.</p>
          <a routerLink="/dt/exercises">Choose an exercise</a>
          <a routerLink="/dt/combat" [queryParams]="{mode:'practice'}">Use practice scenarios</a>
        </div>
      }
      @if(player.failed()){<p role="alert">The saved replay could not open. Try again or open the simulation result.</p>}
      <div class="library-guide">
        @if(practising()){
          <p class="start">Play through four phases or use <b>Next exchange</b> to see the action. The blueprint tracks both teams.</p>
        }
        <div class="library-links">
          @if(current();as x){
            <a [routerLink]="['/dt/exercises',x.id,'twin']" [queryParams]="{generation:x.generation,run:selected()?.id}"><app-icon name="layers"/>View simulations for {{x.name}}</a>
          } @else {<a routerLink="/dt/exercises"><app-icon name="layers"/>Choose an exercise for saved simulations</a>}
          @if(practising()){
            <button type="button" class="practice-link" (click)="practiceTitle.focus()">Go to six-turn practice ↓</button>
          }
        </div>
      </div>
      <div class="cards">
        @for (b of visible(); track b.id) {
          <button #card type="button" class="scene" [disabled]="(!practising() && !selected()) || player.opening()"
            [attr.aria-label]="selected()?'Replay '+selected()?.option_name+' in '+b.name:'Open '+b.name" (click)="launch(b,card)">
            <img [src]="'/battles/'+b.id+'.webp'" alt="" width="720" height="360">
            <span class="duration"><app-icon name="clock"/>{{practising()?b.seconds+'s':'Replay'}}</span>
            <span class="details">
              <strong>{{b.name}} <app-icon name="arrow"/></strong>
              @if(practising()){<span class="teams">{{b.light}} <span>{{b.blue.length}} Blue</span><span>{{b.red.length}} Red</span></span>}
              @else {<span>{{b.domain}} · {{b.light}} · {{selected()?.option_name}}</span>}
            </span>
          </button>
        }
      </div>
    </section>
    <dialog #theater aria-label="3D battle simulation" (cancel)="$event.preventDefault(); close()">
      <div class="stage">
        @for (s of sessions(); track s) {
          <app-battle-player [battle]="s.battle" [run]="s.run" (leave)="close()" (variation)="open(s.battle)" (next)="advance(s.battle)"/>
        }
      </div>
    </dialog>
    <div #practiceTitle tabindex="-1" role="region" aria-label="Six-turn practice" [hidden]="!practising()" [inert]="sessions().length>0">
      @if(practising()){<app-combat/>}
    </div>
  `,
})
export class BattleHubComponent {
  readonly current=inject(ExerciseMenu).current;
  private readonly stream=inject(DtStreamService,{optional:true});
  readonly ws=this.stream ? new Workspace() : null;
  private readonly api=inject(DtSimulationService);
  private readonly query=toSignal(inject(ActivatedRoute).queryParamMap,{requireSync:true});
  readonly history=this.ws ? new View(()=>this.api.runs()) : null;
  readonly requested=computed(()=>this.query().getAll('run'));
  readonly available=computed(()=>newestFirst(this.history?.value()??[]).filter(r=>r.status==='succeeded' && r.activities.length>0));
  private readonly implicitPractice=linkedSignal(()=>{this.query();return false;});
  private readonly pendingRefresh=signal(false);
  private readonly verified=computed(()=>this.history?.state()==='ready'||this.history?.state()==='refreshing');
  readonly practising=computed(()=>this.query().get('mode')==='practice' || (!this.requested().length &&
    (!this.ws || this.implicitPractice() || this.verified())));
  // A saved result is opt-in. Populating the exercise with new projections
  // must never turn the battle cards into a task replay.
  readonly selected=computed(()=>this.requested().length===1 && this.verified() && !this.practising()
    ? selectedRun(this.available(),this.requested()) : undefined);
  readonly waiting=computed(()=>this.requested().length===1 && this.history?.value()?.some(r=>
    r.id===this.requested()[0] && (r.status==='queued'||r.status==='running')));
  readonly player=new PlaybackDialog();
  readonly battles=battles;
  readonly domains:Domain[]=['Land','Sea','Air'];
  // A directory refresh replaces every row object. Only a different source
  // should reset the operator's environment filter.
  private readonly sceneSource=computed(()=>this.selected()?.id);
  readonly domain=linkedSignal<Domain>(()=>{
    this.sceneSource();
    return defaultScene(untracked(()=>this.selected()?.scene_id??null)).domain;
  });
  readonly visible=computed(()=>battles.filter(b=>b.domain===this.domain()));
  readonly sessions=signal<{battle:Battle;run:number}[]>([]);
  private readonly runs=new Map<string,number>();
  private readonly theater=viewChild.required<ElementRef<HTMLDialogElement>>('theater');
  private readonly practice=viewChild(CombatComponent);
  private opener?:HTMLButtonElement;
  constructor(){
    // Angular reuses this component on query-only Back/Forward. A native
    // practice dialog must not cover a newly requested saved projection.
    effect(()=>{
      this.query();
      untracked(()=>{if(this.sessions().length)this.close();});
    });
    const stream=this.stream,history=this.history;
    if(!stream || !history)return;
    // Keep an established practice session available through refresh failures.
    // A failed first read still requires an explicit choice of practice.
    effect(()=>{
      if(!this.requested().length && history.state()==='ready')
        this.implicitPractice.set(true);
    });
    // The last packet of a burst need not be a run. Observe the committed
    // revision, including reconnects, and keep one trailing read when busy.
    toObservable(stream.changed).pipe(skip(1),auditTime(600),takeUntilDestroyed())
      .subscribe(()=>this.pendingRefresh.set(true));
    effect(cleanup=>{
      if(history.busy())return;
      if(this.pendingRefresh()){
        untracked(()=>this.refresh());
        return;
      }
      if(history.state()!=='ready')return;
      const unfinished=history.value()?.some(r=>r.status==='running'||r.status==='queued');
      // Reconcile even if a proxy silently holds the stream open. Avoid
      // refreshing a hidden tab until the operator returns to it.
      const reconcile=()=>{if(!document.hidden)this.refresh();};
      const timer=setInterval(reconcile,unfinished||stream.connection()!=='online'?5000:30000);
      document.addEventListener('visibilitychange',reconcile);
      cleanup(()=>{
        clearInterval(timer);
        document.removeEventListener('visibilitychange',reconcile);
      });
    });
  }
  refresh(){
    this.pendingRefresh.set(false);
    if(this.history && !this.history.busy() && this.ws?.can('dt.exercise.read'))this.history.refresh();
  }
  count(d:Domain){return battles.filter(b=>b.domain===d).length;}
  choose(value:string){
    if(value==='practice')this.ws?.go(['combat'],{mode:'practice'});
    else if(this.available().some(r=>r.id===value))this.ws?.go(['combat'],{run:value});
  }
  launch(battle:Battle,card:HTMLButtonElement){
    const run=this.selected();
    if(run){
      const choices=matchingPlans(this.available(),run).slice(0,100).map(r=>r.id);
      void this.player.open({id:run.id,choices,scene:battle.id},card,()=>this.selected()?.id);
    } else if(this.practising())this.open(battle,card);
  }
  open(battle:Battle,card?:HTMLButtonElement){
    this.practice()?.playing.set(false);
    const run=(this.runs.get(battle.id)??0)+1;
    this.runs.set(battle.id,run);
    this.sessions.set([{battle,run}]);
    const dialog=this.theater().nativeElement;
    if(!dialog.open){
      this.opener=card;
      // Opening a card fills the tab. Fullscreen is opt-in inside the player.
      dialog.showModal();
    }
  }
  advance(current:Battle){
    const list=this.visible();
    this.open(list[(list.indexOf(current)+1)%list.length]!);
  }
  close(){
    const dialog=this.theater().nativeElement;
    if(!dialog.open)return;
    const card=this.opener;
    this.opener=undefined;
    if(document.fullscreenElement&&dialog.contains(document.fullscreenElement))void document.exitFullscreen().catch(()=>{});
    dialog.close();
    this.sessions.set([]);
    if(card?.isConnected)card.focus({preventScroll:true});
  }
}
