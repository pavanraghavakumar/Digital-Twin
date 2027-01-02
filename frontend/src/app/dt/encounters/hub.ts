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
import { battles, extendedBattle, type Battle, type Domain } from './battles';
import { practiceBattle, practiceIssue } from './custom';
import { BattlePlayerComponent } from './player';

@Component({
  selector:'app-battle-hub',
  imports:[CombatComponent,BattlePlayerComponent,RouterLink,XtPipe,IconComponent],
  styleUrl:'./hub.css',
  template:`
    <section class="library" aria-labelledby="lib-heading">
      <header>
        <div>
          <small>3D COMBAT &nbsp; / &nbsp; {{battles.length}} SCENARIOS @if(generated()){ + 1 EXERCISE BATTLE}</small>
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
      <div class="source">
        <div class="source-bar">
          @if(ws && history){
            <div class="picker">
              <label for="scene-source">Scene source</label>
              <select id="scene-source" #source [value]="selected()?.id ?? (practising()?'practice':'missing')" (change)="choose(source.value)">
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
              <button type="button" class="refresh" [disabled]="history.busy()" (click)="refresh()"
                [attr.aria-label]="history.problem()?'Retry saved runs':'Refresh saved runs'"
                [title]="history.problem()?'Retry saved runs':'Refresh saved runs'">
                <app-icon name="refresh"/>
              </button>
            </div>
            @if(current();as exercise){
              <div class="exercise-summary">
                <app-icon name="history"/>
                <div>
                  <strong [title]="exercise.name">{{exercise.name}}</strong>
                  <span>
                    @if(history.problem()){Replays unavailable}
                    @else if(!history.value()){Checking saved runs…}
                    @else if(!available().length){No saved replays}
                    @else { {{available().length}} saved {{available().length===1?'replay':'replays'}} }
                  </span>
                </div>
              </div>
            }
          }
          <div class="library-links">
            @if(current();as x){
              <a [routerLink]="['/dt/exercises',x.id,'runs']" [queryParams]="{generation:x.generation}"
                [attr.aria-label]="'View simulations for '+x.name" [title]="'Open simulation runs for '+x.name"><app-icon name="layers"/>Simulations</a>
            } @else {<a routerLink="/dt/exercises"><app-icon name="layers"/>Choose exercise</a>}
            @if(practising()){
              <button type="button" class="help" aria-controls="scene-help" [attr.aria-expanded]="helpOpen()" (click)="helpOpen.set(!helpOpen())">
                <app-icon name="book"/>Quick guide
              </button>
              <button type="button" class="practice-link" aria-label="Go to six-turn practice" (click)="goToPractice(practiceTitle)">
                <app-icon name="package"/>Six-turn practice <app-icon name="right"/>
              </button>
            } @else if(selected()){
              <button type="button" class="to-practice" (click)="choose('practice')"><app-icon name="rotate"/>Back to battles</button>
            }
          </div>
        </div>
        @if(practising()){
          <div id="scene-help" class="library-guide" [hidden]="!helpOpen()">
            <p><strong>Play a battle</strong>Pick Land, Sea or Air and open a fictional training area. Press Play to watch all four phases, or use Next exchange to jump to the action.</p>
            <p><strong>Follow the action</strong>The blueprint tracks both teams. Select a unit to follow it in 3D. For a turn-based game, choose Six-turn practice.</p>
            @if(ws){
              <p><strong>Review a plan</strong>Choose a saved projection in Scene source to follow its activities. These replays are separate from fictional battles.
                <a [routerLink]="ws.link('runs')" [queryParams]="ws.query">Simulation runs <app-icon name="arrow"/></a></p>
            }
          </div>
        }
        @if(ws && history){
          @if(history.problem()){
            <p role="alert">Saved runs could not be verified.
              @if(!practising()){<button type="button" (click)="choose('practice')">Use practice scenarios</button>}
            </p>
          } @else if(!history.value()){<p role="status">Checking saved runs…</p>}
          @else if(selected();as r){
            <div class="projection">
              <p><strong>Projected · {{r.activities.length}} activities · {{r.baseline_xt|xt}}–{{r.horizon_xt|xt}}</strong>
              The 3D scene and blueprint show saved task progress. Choose practice for fictional battles.</p>
              <a [routerLink]="ws.link('runs',r.id)" [queryParams]="ws.query">Open simulation result</a>
            </div>
          } @else if(waiting() && !practising()){
            <p role="status">This simulation is still running. Its saved replay will appear here when ready.</p>
          } @else if(requested().length && !practising()){
            <p role="alert">This result has no available replay. Choose another run or practice mode.</p>
          }
        } @else if(!practising()){
          <p role="alert">A saved run needs its exercise. Open the result from Simulation runs, or choose practice explicitly.</p>
          <a routerLink="/dt/combat" [queryParams]="{mode:'practice'}">Use practice scenarios</a>
        }
        @if(player.failed()){<p role="alert">The saved replay could not open. Try again or open the simulation result.</p>}
      </div>
      @if(generated();as game){
        <section class="exercise-game" aria-label="Exercise combat practice">
          <img [src]="'/battles/'+game.id+'.webp'" alt="" width="840" height="420">
          <div>
            <small>EXERCISE PRACTICE &nbsp; / &nbsp; {{game.domain}} · {{environmentName()}} · {{game.light}} · {{game.seconds}}s</small>
            <h2>{{game.name}}</h2>
            <p><b>{{game.blue.length}} Blue · {{game.red.length}} Red</b> &nbsp; {{game.objective}}</p>
            <p>Play until one team has no active units. Fictional scores stay separate from decisions and reports.</p>
          </div>
          <button #startGame type="button" (click)="open(game,startGame)">
            <app-icon name="package"/>Play exercise battle
          </button>
        </section>
      } @else if(authored()){
        <p role="alert">The exercise battle could not be verified. Review the saved exercise brief.</p>
      }
      <div class="length">
        <div class="collection">
          <h2>{{domain()}} {{practising()?'scenarios':'environments'}}</h2>
          @if(practising()){
            <span class="summary" aria-live="polite">
              {{durationRange()}} base · 4 phases · Overtime until one team remains
              @if(extended()){<span>More exchanges, half damage per hit. Scores are separate.</span>}
            </span>
          }
        </div>
        @if(practising()){
          <div class="switch" role="group" aria-label="Library battle length">
            <button type="button" [attr.aria-pressed]="!extended()" (click)="extended.set(false)">
              <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M6 4.5 15 10l-9 5.5Z"/></svg>
              Standard
            </button>
            <button type="button" [attr.aria-pressed]="extended()" (click)="extended.set(true)"
              aria-label="Extended" title="Double the phase length with more exchanges at normal speed">
              <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M2 4.5 10 10l-8 5.5Zm8 0 8 5.5-8 5.5Z"/></svg>
              Extended <span aria-hidden="true">2×</span>
            </button>
          </div>
        }
      </div>
      <div class="cards">
        @for (b of visible(); track b.id) {
          <button #card type="button" class="scene" [disabled]="(!practising() && !selected()) || player.opening()"
            [attr.aria-label]="selected()?'Replay '+selected()?.option_name+' in '+b.name:'Open '+b.name"
            [attr.aria-describedby]="'conditions-'+b.id+' brief-'+b.id" (click)="launch(b,card)">
            <span class="cover">
              <img [src]="(practising()?'/battle-library/':'/battles/')+b.id+'.webp'" alt="" width="864" height="486"
                (error)="fallback($event,b.id)">
              <span class="conditions" [id]="'conditions-'+b.id">
                <span class="light">
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    @switch(b.light){
                      @case('Night'){<path d="M20.8 14a9 9 0 0 1-11-11 9.1 9.1 0 1 0 11 11Z"/>}
                      @case('Dusk'){<path d="M2 17h20M5 21h14M7 14a5 5 0 0 1 10 0M12 2v3M4 6l2 2m14-2-2 2M1 13h2m18 0h2"/>}
                      @default{<circle cx="12" cy="12" r="5"/><path d="M12 1v2m0 18v2M1 12h2m18 0h2M4 4l1.6 1.6m12.8 12.8L20 20M4 20l1.6-1.6M18.4 5.6 20 4"/>}
                    }
                  </svg>{{b.light}}
                </span>
                <span class="duration"><app-icon name="clock"/>{{practising()?b.seconds+'s':'Replay'}}</span>
              </span>
              <span class="scene-title">
                <strong>{{b.name}}</strong>
                <span class="play" aria-hidden="true">
                  <svg viewBox="0 0 20 20"><path d="M4 3.9Q4 2.1 5.6 3L17 9Q18.5 10 17 11L5.6 17Q4 17.9 4 16.1Z"/></svg>
                  {{practising()?'Play':'Replay'}}
                </span>
              </span>
            </span>
            <span class="details" [id]="'brief-'+b.id">
              @if(practising()){
                <span class="mission">{{b.objective.split('.')[0]}}.</span>
                <span class="teams">
                  <span class="blue">{{b.blue.length}} Blue</span>
                  <span class="roster" aria-hidden="true">
                    @for(unit of b.blue;track $index){<i></i>}
                    @for(unit of b.red;track $index){<i class="opponent"></i>}
                  </span>
                  <span class="red">{{b.red.length}} Red</span>
                </span>
              } @else {
                <span class="replay">{{selected()?.option_name ?? 'Awaiting a saved run'}}</span>
              }
            </span>
          </button>
        }
      </div>
    </section>
    <dialog #theater aria-label="3D battle simulation" (cancel)="$event.preventDefault(); close()">
      <div class="stage">
        @for (s of sessions(); track s) {
          <app-battle-player [battle]="s.battle" [run]="s.run" [soundSession]="s.sound"
            (leave)="close()" (variation)="open(s.battle)" (next)="advance(s.battle)"/>
        }
      </div>
    </dialog>
    <div class="practice" #practiceTitle tabindex="-1" role="region" aria-label="Six-turn practice" [hidden]="!practising()" [attr.inert]="sessions().length ? '' : null">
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
  // Never infer an exercise from the first directory row on the global practice route.
  readonly authored=computed(()=>{
    const row=this.current();
    return this.practising() && row && this.ws?.can('dt.exercise.read') &&
      row.id===this.ws.scope.exercise && row.generation===this.ws.scope.generation ? row.combat : null;
  });
  readonly generated=computed(()=>{
    const spec=this.authored();
    return spec && !practiceIssue(spec)?practiceBattle(spec):null;
  });
  readonly environmentName=computed(()=>battles.find(b=>b.id===this.generated()?.id)?.name);
  readonly waiting=computed(()=>this.requested().length===1 && this.history?.value()?.some(r=>
    r.id===this.requested()[0] && (r.status==='queued'||r.status==='running')));
  readonly player=new PlaybackDialog();
  readonly battles=battles;
  readonly helpOpen=signal(false);
  goToPractice(region:HTMLElement){
    region.focus({preventScroll:true});
    region.scrollIntoView({block:'start',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
  }
  readonly domains:Domain[]=['Land','Sea','Air'];
  // A directory refresh replaces every row object. Only a different source
  // should reset the operator's environment filter.
  private readonly sceneSource=computed(()=>this.selected()?.id??this.generated()?.practiceSeed);
  readonly domain=linkedSignal<Domain>(()=>{
    this.sceneSource();
    return untracked(()=>this.generated()?.domain??defaultScene(this.selected()?.scene_id??null).domain);
  });
  readonly extended=signal(false);
  readonly durationRange=computed(()=>{
    const seconds=this.visible().map(scene=>scene.seconds);
    return Math.min(...seconds)+'–'+Math.max(...seconds)+'s';
  });
  fallback(event:Event,id:string){
    const image=event.target as HTMLImageElement;
    // Keep the card usable when a library still is missing from an older installation.
    if(image.getAttribute('src')==='/battle-library/'+id+'.webp')image.src='/battles/'+id+'.webp';
  }
  readonly visible=computed(()=>{
    const originals=battles.filter(b=>b.domain===this.domain());
    return this.practising()&&this.extended()?originals.map(extendedBattle):originals;
  });
  readonly sessions=signal<{battle:Battle;run:number;sound:{enabled:boolean;volume:number}}[]>([]);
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
    effect(()=>{
      const game=this.sessions()[0]?.battle;
      if(game?.practiceSeed!==undefined && this.generated()?.practiceSeed!==game.practiceSeed)
        untracked(()=>this.close());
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
    const authored=battle.practiceSeed!==undefined;
    if(authored && this.generated()?.practiceSeed!==battle.practiceSeed)return;
    this.practice()?.playing.set(false);
    // Reopening a saved exercise starts its original seed. Only New variation
    // advances that game. Library variations are independent of this session.
    const run=authored ? (card?1:(this.sessions()[0]?.run??0)+1) : (this.runs.get(battle.id)??0)+1;
    if(!authored)this.runs.set(battle.id,run);
    // Replacing the player retires its audio graph. Retain only the user's
    // preferences while the dialog stays open; close() clears the owner.
    const sound=this.sessions()[0]?.sound??{enabled:false,volume:55};
    this.sessions.set([{battle,run,sound}]);
    const dialog=this.theater().nativeElement;
    if(!dialog.open){
      this.opener=card;
      // Opening a card fills the tab. Fullscreen is opt-in inside the player.
      dialog.showModal();
    }
  }
  advance(current:Battle){
    const list=this.visible();
    this.open(list[(list.findIndex(b=>b.id===current.id)+1)%list.length]!);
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
