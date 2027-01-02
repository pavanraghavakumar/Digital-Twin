import { AfterViewInit, Component, ElementRef, computed, inject, signal, viewChildren } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogClose } from '@angular/material/dialog';
import { IconComponent } from '../../shared/icon';
import { sceneGallery, type Illustration } from './catalogue';

@Component({
  selector:'app-scene-gallery',
  imports:[IconComponent,MatDialogClose],
  templateUrl:'./scene-gallery.html',
  styleUrl:'./scene-gallery.css',
  host:{
    '(keydown.arrowleft)':'navigate(-1,$event)',
    '(keydown.arrowright)':'navigate(1,$event)',
  },
})
export class SceneGalleryComponent implements AfterViewInit {
  private readonly illustration=inject<Illustration|undefined>(MAT_DIALOG_DATA);
  private readonly initial=this.illustration==='other'?'Reference':this.illustration;
  private readonly thumbs=viewChildren<ElementRef<HTMLButtonElement>>('thumb');
  readonly scenes=sceneGallery;
  readonly index=signal(Math.max(0,this.scenes.findIndex(scene=>scene.code===this.initial)));
  readonly current=computed(()=>this.scenes[this.index()]!);
  readonly missing=signal(false);

  ngAfterViewInit(){
    this.reveal(false);
  }

  private reveal(focus:boolean){
    const button=this.thumbs()[this.index()]?.nativeElement;
    if(focus)button?.focus({preventScroll:true});
    button?.scrollIntoView({block:'nearest',inline:'nearest'});
  }

  select(i:number,focus=false){
    if(i!==this.index())this.missing.set(false);
    this.index.set(i);
    this.reveal(focus);
  }

  navigate(step:number,event?:Event){
    event?.preventDefault();
    const inList=this.thumbs().some(t=>t.nativeElement===event?.target);
    this.select((this.index()+step+this.scenes.length)%this.scenes.length,inList);
  }
}
