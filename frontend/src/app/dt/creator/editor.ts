import { Component, input, output } from '@angular/core';
import type { Draft } from '../../core/openapi';
import { IconComponent } from '../../shared/icon';
import { Field, groups, issue } from './model';

@Component({
  selector:'app-draft-editor',imports:[IconComponent],
  templateUrl:'./editor.html',styleUrl:'./editor.css',
})
export class DraftEditorComponent {
  readonly draft=input.required<Draft>();
  readonly canGenerate=input.required<boolean>();
  readonly changed=output<Draft>();
  readonly regenerate=output<Field>();
  readonly groups=groups;
  readonly issue=issue;
  readonly isFinite=Number.isFinite;

  update(field:Field,value:string|number|string[]){
    this.changed.emit({...this.draft(),[field.key]:value});
  }

  items(field:Field){
    const items=this.draft()[field.key];
    return Array.isArray(items) ? items : [];
  }

  item(field:Field,index:number,value?:string){
    const items=[...this.items(field)];
    if(value!==undefined)items[index]=value;
    else items.splice(index,1);
    if(items.length>=field.min! && items.length<=field.max!)this.update(field,items);
  }
}
