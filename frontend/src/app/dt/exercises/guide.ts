import { Component, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { DirectoryRow, Profile } from './catalogue';

@Component({
  selector:'app-exercise-guide',
  imports:[RouterLink],
  templateUrl:'./guide.html',
  styles:`
    :host { display:block; border-top:1px solid var(--line); }
    summary { cursor:pointer; padding:12px var(--inset); color:var(--blue); font-size:14px; font-weight:600; }
    summary:hover { background:var(--hover); }
    summary:focus-visible { outline-offset:-4px; }
    .instructions { padding:0 var(--inset) 16px; font-size:14px; line-height:1.5; }
    p { margin:0 0 10px; }
    ol { margin:0; padding-left:20px; }
    li { margin-bottom:12px; }
    li::marker { color:var(--aqua); font-weight:650; }
    li a { display:inline; min-height:auto; color:var(--blue); font-weight:600; }
    .package { display:grid; gap:4px; padding-top:10px; border-top:1px solid var(--line); color:var(--muted); font-size:13px; }
    .generation { overflow-wrap:anywhere; user-select:all; }
  `,
})
export class ExerciseGuide {
  readonly row = input.required<DirectoryRow>();
  readonly profile = input.required<Profile>();
  readonly canPlan = input(false);
  readonly canRun = input(false);
  readonly canDecide = input(false);
  readonly canFeed = input(false);
  readonly expanded = signal(false);
}
