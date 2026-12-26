import { Component, ElementRef, computed, signal, viewChild } from '@angular/core';
import { CombatComponent } from '../combat/combat';
import { battles, type Battle, type Domain } from './battles';
import { BattlePlayerComponent } from './player';

@Component({
  selector:'app-battle-hub',
  imports:[CombatComponent,BattlePlayerComponent],
  styleUrl:'./hub.css',
  template:`
    <section class="library" aria-labelledby="lib-heading">
      <header>
        <div>
          <small>3D COMBAT &nbsp; / &nbsp; {{battles.length}} SCENARIOS</small>
          <h1 id="lib-heading">Battle library</h1>
        </div>
        <div class="filters" role="group" aria-label="Battle environment">
          @for (d of domains; track d) {
            <button [attr.aria-pressed]="domain()===d" (click)="domain.set(d)">{{d}} <span>{{count(d)}}</span></button>
          }
        </div>
      </header>
      <p class="start">Choose Land, Sea or Air, then open a scenario. Follow the four phases or pause to try a different choice. With reduced motion, press Play to begin.</p>
      <button type="button" class="practice-link" (click)="practiceTitle.focus()">Go to six-turn practice ↓</button>
      <div class="cards">
        @for (b of visible(); track b.id) {
          <button #card class="scene" [attr.aria-label]="'Open '+b.name" (click)="open(b,card)">
            <img [src]="'/battles/'+b.id+'.webp'" alt="" width="720" height="360">
            <span class="duration">{{b.seconds}}s</span>
            <span class="details">
              <strong>{{b.name}} <span aria-hidden="true">↗</span></strong>
              <span>{{b.light}} · {{b.blue.length}} Blue / {{b.red.length}} Red</span>
            </span>
          </button>
        }
      </div>
    </section>
    <dialog #theater aria-label="3D battle simulation" (cancel)="$event.preventDefault(); close()">
      <div #stage class="stage">
        @for (s of sessions(); track s) {
          <app-battle-player [battle]="s.battle" [run]="s.run" (leave)="close()" (variation)="open(s.battle)" (next)="advance(s.battle)"/>
        }
      </div>
    </dialog>
    <div #practiceTitle tabindex="-1" role="region" aria-label="Six-turn practice" [inert]="sessions().length>0"><app-combat/></div>
  `,
})
export class BattleHubComponent {
  readonly battles=battles;
  readonly domains:Domain[]=['Land','Sea','Air'];
  readonly domain=signal<Domain>('Land');
  readonly visible=computed(()=>battles.filter(b=>b.domain===this.domain()));
  readonly sessions=signal<{battle:Battle;run:number}[]>([]);
  private readonly runs=new Map<string,number>();
  private readonly theater=viewChild.required<ElementRef<HTMLDialogElement>>('theater');
  private readonly stage=viewChild.required<ElementRef<HTMLDivElement>>('stage');
  private readonly practice=viewChild.required(CombatComponent);
  private opener?:HTMLButtonElement;
  private closing=false;
  count(d:Domain){return battles.filter(b=>b.domain===d).length;}
  open(battle:Battle,card?:HTMLButtonElement){
    this.practice().playing.set(false);
    const run=(this.runs.get(battle.id)??0)+1;
    this.runs.set(battle.id,run);
    this.sessions.set([{battle,run}]);
    const dialog=this.theater().nativeElement;
    if(!dialog.open){
      this.opener=card;
      dialog.showModal();
      // The viewport-sized dialog remains usable wherever native fullscreen is unavailable.
      void this.stage().nativeElement.requestFullscreen?.().catch(()=>{});
    }
  }
  advance(current:Battle){
    const list=this.visible();
    this.open(list[(list.indexOf(current)+1)%list.length]!);
  }
  async close(){
    const dialog=this.theater().nativeElement;
    if(!dialog.open || this.closing)return;
    this.closing=true;
    const card=this.opener;
    this.opener=undefined;
    // The rest of the document is inert until the fullscreen stage is gone.
    // Keep the modal in place until the browser finishes leaving fullscreen.
    if(document.fullscreenElement===this.stage().nativeElement){
      await document.exitFullscreen().catch(()=>{});
    }
    this.closing=false;
    if(!dialog.isConnected)return;
    dialog.close();
    this.sessions.set([]);
    if(card?.isConnected)card.focus({preventScroll:true});
  }
}
