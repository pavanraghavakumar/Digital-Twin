import { Component } from '@angular/core';
import { RouterLink, type Routes } from '@angular/router';
import { legacyRedirect, requireAccess } from '../core/session';

@Component({
  selector:'app-exercise-outlet', imports:[RouterLink],
  template:`<section class="panel account"><h1>View unavailable</h1>
    <p>No verified exercise data is available for this view.</p>
    <a routerLink="/dt/exercises">Return to exercises</a></section>`,
})
export class ExerciseOutletComponent {}

const access = {
  data:{permission:'dt.exercise.read'}, canActivate:[requireAccess],
  runGuardsAndResolvers:'paramsOrQueryParamsChange' as const,
};

export const dtRoutes: Routes = [
  ...['options','decisions'].map(kind => ({
    path:kind+'/:id',component:ExerciseOutletComponent,data:{kind},canActivate:[legacyRedirect],
  })),
  {path:'exercises',pathMatch:'full',...access,
    loadComponent:() => import('./exercises/list').then(m => m.ExerciseListPageComponent)},
  {path:'exercises/:xid',...access,
    loadComponent:() => import('./exercises/status').then(m => m.ExerciseShellComponent),
    children:[
      {path:'',pathMatch:'full',redirectTo:'picture'},
      {path:'picture',loadComponent:() => import('./picture/picture').then(m => m.PicturePageComponent)},
      {path:'unresolved',loadComponent:() => import('./fusion/unresolved').then(m => m.UnresolvedReportsPageComponent)},
      {path:'geography',loadComponent:() => import('./geography/geography').then(m => m.Geography)},
      ...['baselines','options','options/:oid','runs/:id','comparisons/:id','decisions','decisions/:id',
        'batches/:id','rehearsals/:id','review'].map(path => ({path,component:ExerciseOutletComponent})),
    ]},
];
