import { NgTemplateOutlet } from '@angular/common';
import { Component, inject, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, RouterOutlet, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { WorkflowHeader } from '../../core/workflow-header';
import { ScopedApi } from '../api';
import { JourneyBarComponent } from './bar';

@Component({
  imports:[RouterOutlet,NgTemplateOutlet],
  template:`
    <header><ng-container [ngTemplateOutlet]="workflow.content()"/></header>
    <main tabindex="-1"><router-outlet/><h1>Digital twin</h1><ng-container [ngTemplateOutlet]="workflow.brief()"/></main>`,
})
class Shell {
  readonly workflow=inject(WorkflowHeader);
}

async function open(){
  const scope=signal({exercise:'x',generation:'g'});
  const get=vi.fn(()=>of({generation:'g',available:true,run_id:'12345678-test',run_status:'succeeded',
    baseline:{name:'Saved baseline',id:'b'},option:{id:'o',name:'Saved plan'},comparison_id:'pair',
    brief:{title:'Pier handover',places:['North','South'],activities:[],events:[]}}));
  TestBed.configureTestingModule({providers:[
    provideRouter([{path:'dt/exercises/:id/:page',component:JourneyBarComponent},{path:'',children:[]}]),
    {provide:ScopedApi,useValue:{store:{scope},get,allows:()=>false}},
  ]});
  const router=TestBed.inject(Router);
  const fixture=TestBed.createComponent(Shell);
  fixture.detectChanges();
  await router.navigateByUrl('/dt/exercises/x/runs?generation=g');
  await fixture.whenStable();
  const root:HTMLElement=fixture.nativeElement;
  const toggle=root.querySelector<HTMLButtonElement>('header .step-toggle')!;
  return {fixture,root,toggle,router,scope,get};
}

describe('exercise header',()=>{
  it('places the brief below the workspace heading and clears it on route or scope changes',async()=>{
    const {root,fixture,router,scope}=await open();
    expect(root.querySelector('.brief')).toBeNull();
    await router.navigateByUrl('/dt/exercises/x/twin?generation=g');
    await fixture.whenStable();
    expect(root.querySelector('main h1 + details.brief summary')?.textContent).toContain('Pier handover');
    expect(root.querySelector('header .brief')).toBeNull();
    await router.navigateByUrl('/dt/exercises/x/picture?generation=g');
    await fixture.whenStable();
    expect(root.querySelector('.brief')).toBeNull();
    await router.navigateByUrl('/dt/exercises/x/twin?generation=g');
    await fixture.whenStable();
    scope.set({exercise:'x',generation:'other'});
    await fixture.whenStable();
    expect(root.querySelector('.brief')).toBeNull();
    await router.navigateByUrl('/');
    await fixture.whenStable();
    expect(TestBed.inject(WorkflowHeader).brief()).toBeNull();
  });
  it('mounts only the current step, reveals all eight links on demand and restores keyboard focus',async()=>{
    const {root,toggle,fixture,get}=await open();
    expect(toggle.getAttribute('aria-label')).toContain('Step 5 of 8');
    expect(toggle.getAttribute('aria-label')).toMatch(/^5\/8 Simulation · /);
    expect(root.querySelector('main .journey')).toBeNull();
    expect(root.querySelector('#journey-steps')).toBeNull();
    toggle.click();
    await fixture.whenStable();
    expect(root.querySelectorAll('header nav a')).toHaveLength(8);
    expect(root.querySelector('[aria-current=step]')?.textContent).toContain('Simulation');
    expect(root.querySelector('header .context')?.textContent).toContain('Run 12345678');
    const link=root.querySelector<HTMLAnchorElement>('header nav a')!;
    link.focus();
    link.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
    await fixture.whenStable();
    expect(document.activeElement).toBe(toggle);
    expect(root.querySelector('#journey-menu')).toBeNull();
    toggle.click();
    await fixture.whenStable();
    root.querySelector('main')!.focus();
    await fixture.whenStable();
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(get).toHaveBeenCalledTimes(1);
  });
  it('closes on navigation and removes the header on lost exercise access and teardown',async()=>{
    const {root,fixture,toggle,router,scope}=await open();
    toggle.click();
    await fixture.whenStable();
    await router.navigateByUrl('/dt/exercises/x/review?generation=g');
    await fixture.whenStable();
    expect(root.querySelector('header button')?.getAttribute('aria-label')).toContain('Step 8 of 8');
    expect(root.querySelector('#journey-menu')).toBeNull();
    scope.set({exercise:'x',generation:'different'});
    await fixture.whenStable();
    expect(root.querySelector('header .journey')).toBeNull();
    await router.navigateByUrl('/');
    await fixture.whenStable();
    expect(TestBed.inject(WorkflowHeader).content()).toBeNull();
  });
});
