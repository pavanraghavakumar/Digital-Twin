import { Component, computed, input, output } from '@angular/core';
import type { CombatBrief, CombatKind } from '../../core/openapi';
import { IconComponent } from '../../shared/icon';
import { battles, names } from '../encounters/battles';
import { invalidTeam, teams } from '../encounters/custom';
import { combatIssue, trainingIssue } from './model';

type Side='blue'|'red';
const inRange=(n:number,min:number,max:number)=>Number.isInteger(n) && n>=min && n<=max;
function invalidLabel(text:string,min:number,max:number){
  return !inRange([...text.trim()].length,min,max) || !!trainingIssue(text,false) || /[<>\\\p{Cc}\p{Cf}]/u.test(text);
}

@Component({
  selector:'app-practice-editor',imports:[IconComponent],
  templateUrl:'./practice-editor.html',styleUrls:['./editor.css','./practice-editor.css'],
})
export class PracticeEditorComponent {
  readonly game=input.required<CombatBrief>();
  readonly canGenerate=input.required<boolean>();
  readonly changed=output<CombatBrief>();
  readonly regenerate=output<void>();
  readonly names=names;
  readonly sides=['blue','red'] as const;
  readonly lights=['Day','Dusk','Night'] as const;
  readonly settings=(['Land','Sea','Air'] as const).map(domain=>({
    domain, choices:battles.filter(b=>b.domain===domain),
  }));
  readonly scene=computed(()=>battles.find(b=>b.id===this.game().setting)!);
  readonly kinds=computed(()=>teams[this.scene().domain]);
  readonly eligible=computed(()=>[...new Set(this.game().blue)].filter(unit=>this.kinds().includes(unit)));
  readonly isFinite=Number.isFinite;
  readonly errors=computed(()=>{
    const game=this.game(),domain=this.scene().domain;
    const phases=game.chapters.map(label=>label.normalize('NFC').trim().replace(/\s+/g,' ').toLowerCase());
    return {
      message:combatIssue(game),
      name:invalidLabel(game.name,3,60),
      seconds:!inRange(game.seconds,60,96),
      blue:invalidTeam(game.blue,domain),
      red:invalidTeam(game.red,domain),
      key:!this.eligible().includes(game.key),
      bonus:!inRange(game.bonus,1,6),
      chapters:phases.map((label,i)=>invalidLabel(game.chapters[i]!,2,42) || phases.indexOf(label)!==i),
    };
  });

  update(patch:Partial<CombatBrief>){
    this.changed.emit({...this.game(),...patch});
  }

  chooseSetting(value:string){
    // Keep the two rosters intact. Mark incompatible models for explicit
    // replacement rather than silently switching a tank to a ship or plane.
    const setting=battles.find(b=>b.id===value);
    if(setting)this.update({setting:setting.id});
  }

  light(value:string){
    const light=this.lights.find(l=>l===value);
    if(light)this.update({light});
  }

  scoreFor(value:string){
    const key=this.eligible().find(unit=>unit===value);
    if(key)this.update({key});
  }

  unit(side:Side,index:number,value?:string){
    const list:CombatKind[]=[...this.game()[side]];
    if(value===undefined)list.splice(index,1);
    else {
      const kind=this.kinds().find(k=>k===value);
      if(!kind)return;
      list[index]=kind;
    }
    if(list.length>=2 && list.length<=5)this.update({[side]:list});
  }

  phase(index:number,value:string){
    const chapters:CombatBrief['chapters']=[...this.game().chapters];
    chapters[index]=value;
    this.update({chapters});
  }
}
