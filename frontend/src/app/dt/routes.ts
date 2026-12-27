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
  {path:'dashboard',pathMatch:'full',...access,
    loadComponent:() => import('./exercises/dashboard').then(m => m.ExerciseDashboardComponent)},
  {path:'exercises',pathMatch:'full',...access,
    loadComponent:() => import('./exercises/list').then(m => m.ExerciseListPageComponent)},
  {path:'combat',pathMatch:'full',...access,
    loadComponent:() => import('./encounters/hub').then(m => m.BattleHubComponent)},
  {path:'exercises/:xid/information',...access,
    loadComponent:()=>import('./information/information').then(m=>m.InformationPageComponent)},
  {path:'exercises/:xid',...access,
    loadComponent:() => import('./exercises/status').then(m => m.ExerciseShellComponent),
    children:[
      {path:'',pathMatch:'full',redirectTo:'twin'},
      {path:'twin',loadComponent:()=>import('./twin/twin').then(m=>m.DigitalTwinPageComponent)},
      {path:'combat',loadComponent:()=>import('./encounters/hub').then(m=>m.BattleHubComponent)},
      {path:'picture',loadComponent:() => import('./picture/picture').then(m => m.PicturePageComponent)},
      {path:'unresolved',loadComponent:() => import('./fusion/unresolved').then(m => m.UnresolvedReportsPageComponent)},
      {path:'geography',loadComponent:() => import('./geography/geography').then(m => m.Geography)},
      {path:'baselines',loadComponent:()=>import('./baselines/baselines').then(m=>m.BaselineListPageComponent)},
      {path:'options',loadComponent:()=>import('./options/list').then(m=>m.OptionListPageComponent)},
      {path:'options/:oid',loadComponent:()=>import('./options/editor').then(m=>m.OptionEditorPageComponent)},
      {path:'runs',loadComponent:()=>import('./runs/runs').then(m=>m.RunListPageComponent)},
      {path:'runs/:id',loadComponent:()=>import('./runs/result').then(m=>m.RunResultPageComponent)},
      {path:'comparisons',loadComponent:()=>import('./comparisons/list').then(m=>m.ComparisonListPageComponent)},
      {path:'comparisons/:id',loadComponent:()=>import('./comparisons/comparison').then(m=>m.ComparisonPageComponent)},
      {path:'decisions',loadComponent:()=>import('./decisions/decisions').then(m=>m.DecisionListPageComponent)},
      {path:'decisions/:id',loadComponent:()=>import('./decisions/decisions').then(m=>m.DecisionDetailPageComponent)},
      {path:'review',loadComponent:()=>import('./review/review').then(m=>m.ReviewPageComponent)},
      {path:'adversary',loadComponent:()=>import('./adversary/adversary').then(m=>m.AdversaryPageComponent)},
      ...['analysis','batches/:id','rehearsals/:id'].map(path=>({
        path,loadComponent:()=>import('./analysis/analysis').then(m=>m.AnalysisPageComponent),
      })),
    ]},
];
