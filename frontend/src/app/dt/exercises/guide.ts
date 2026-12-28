import { Component, computed, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { IconComponent } from '../../shared/icon';
import type { DirectoryRow, Profile } from './catalogue';

@Component({
  selector:'app-exercise-guide',
  imports:[RouterLink, IconComponent],
  templateUrl:'./guide.html',
  styleUrl:'./guide.css',
})
export class ExerciseGuide {
  readonly row = input.required<DirectoryRow>();
  readonly profile = input.required<Profile>();
  readonly canPlan = input(false);
  readonly canRun = input(false);
  readonly canDecide = input(false);
  readonly canFeed = input(false);
  readonly canApply = input(false);
  readonly hasArea = computed(()=>{
    const row=this.row();
    return 'views' in row && Array.isArray(row.views) &&
      (row.views.includes('geography') || row.views.includes('training_areas'));
  });
  readonly expanded = signal(false);
  readonly reserveScrollbar = signal(false);
  show(panel:HTMLDialogElement) {
    // Keep the grid stationary on systems with a permanent scrollbar. Overlay
    // scrollbars occupy no space, including on phones.
    this.reserveScrollbar.set(window.innerWidth>document.documentElement.clientWidth);
    this.expanded.set(true);
    panel.showModal();
  }
}
