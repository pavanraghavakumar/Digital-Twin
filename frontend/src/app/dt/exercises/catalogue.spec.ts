import { provideHttpClient } from '@angular/common/http';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA } from '@angular/material/dialog';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { ExerciseMenu } from '../../core/exercise-menu';
import { AuthService } from '../../core/session';
import { DtExerciseService, Exercise } from '../api';
import { exerciseDraft } from '../creator/draft.fixture';
import { directoryEntry, domains, matches, profile, searchTerms } from './catalogue';
import { ExerciseDashboardComponent } from './dashboard';
import { ExerciseListPageComponent } from './list';
import { SceneGalleryComponent } from './scene-gallery';

describe('Exercise gallery',()=>{
  it.each([
    ['EX-BRIDGE-01','EX-BRIDGE-01.jpg'],
    ['other','reference.jpg'],
  ])('starts with the bundled preview for %s and wraps through each source once',(code,file)=>{
    TestBed.configureTestingModule({providers:[{provide:MAT_DIALOG_DATA,useValue:code}]});
    const gallery=TestBed.createComponent(SceneGalleryComponent).componentInstance;
    const start=gallery.current();
    expect(start.src).toBe('/exercise-photos/'+file);
    const sources=new Set<string>();
    gallery.missing.set(true);
    for(let i=0;i<gallery.scenes.length;i++){
      gallery.navigate(1);
      expect(gallery.missing()).toBe(false);
      expect(gallery.current().source).toBeTruthy();
      sources.add(gallery.current().src);
    }
    expect(sources.size).toBe(gallery.scenes.length);
    expect(gallery.current()).toBe(start);
  });
});

const collection = [
  ['TRAIL','Ridge Pass convoy','land'],
  ['BRIDGE','River crossing','land'],
  ['LIFT','Alpine airlift','air'],
  ['RUNWAY','Runway recovery','air'],
  ['REEF','Reef passage','maritime'],
  ['DOCK','Tidal dock','maritime'],
  ['DEPOT','Cold-chain relay','logistics'],
  ['FLOOD','Flood evacuation','emergency'],
  ['FIRE','Wildfire relief','emergency'],
  ['ISLAND','Island lifeline','multi-domain'],
] as const;

const rows = collection.map(([short,name]) => ({
  id:short, generation:short+'-one', name, code:'EX-'+short+'-01', package_version:'1.0.0',
  status:'open', version:1, views:['picture','geography'], clock_xt:'2026-12-25T06:00:00Z',
} as Exercise));

const authored:Exercise = {
  ...rows[0]!, id:'created', generation:'fresh', name:exerciseDraft.title, code:'EX-AI-41B7A392',
  package_version:'1.2.0', brief:{...exerciseDraft,domain:'logistics'},
};

function screen(assignments: Exercise[],permissions: string[]=[],management=false) {
  const grants=assignments.map(e=>({exercise:e.id,generation:e.generation,permissions}));
  const session=signal({assignments:assignments.map(e=>({scope:e.id,roles:['viewer']})),grants});
  const directory=vi.fn(()=>of(assignments));
  TestBed.configureTestingModule({providers:[provideHttpClient(),provideRouter([]),
    {provide:AuthService,useValue:{allowed:(permission:string)=>permissions.includes(permission),store:{session}}},
    {provide:ExerciseMenu,useValue:{current:signal(assignments[0]),pages:signal([])}},
    {provide:DtExerciseService,useValue:{directory}},
  ]});
  const fixture=TestBed.createComponent(ExerciseListPageComponent);
  fixture.componentRef.setInput('management',management);
  fixture.detectChanges();
  const host=fixture.nativeElement as HTMLElement;
  const cards=()=>[...host.querySelectorAll<HTMLElement>('.exercise-row')];
  function fill(selector:string,value:string) {
    const input=host.querySelector<HTMLInputElement | HTMLSelectElement>(selector)!;
    input.value=value;
    input.dispatchEvent(new Event(input.tagName==='INPUT'?'input':'change',{bubbles:true}));
    fixture.detectChanges();
  }
  function expand(index=0){
    const card=cards()[index]!;
    const guide=card.querySelector('dialog')!;
    // jsdom has no native top layer. Real focus, dismissal and stacking run in Playwright.
    guide.showModal=vi.fn(()=>{guide.open=true;});
    card.querySelector<HTMLButtonElement>('.guide-link')!.click();
    fixture.detectChanges();
    expect(guide.showModal).toHaveBeenCalledOnce();
    return guide;
  }
  return {host,fixture,directory,cards,fill,expand,session};
}

describe('authorised exercise catalogue',()=>{
  it('offers the AI creator to an assigned decision owner without package import or administration',()=>{
    const {host,session,fixture}=screen([authored],['dt.exercise.read','dt.decision.record']);
    expect(host.querySelector('app-creator-launcher')?.textContent).toContain('Create Exercise with AI');
    expect(host.textContent).not.toContain('Import package');
    expect(host.querySelector('.exercise-admin')).toBeNull();
    session.update(s=>({...s,grants:s.grants.map(g=>({...g,permissions:['dt.exercise.read']}))}));
    fixture.detectChanges();
    expect(host.querySelector('app-creator-launcher')).toBeNull();
  });

  it('distinguishes staff limits from effort and shows the current feed when there is no schedule',()=>{
    const pump={...rows[7]!,name:'Alder pump readiness',package_version:'1.1.0'};
    const {cards,fill}=screen([authored,pump,rows[0]!]);
    const details=()=>cards().map(card=>Array.from(card.querySelectorAll('.limits strong'),value=>value.textContent));
    const expected=[['80 min','4 people'],['52 min','162 staff-min'],['Status unavailable']];
    expect(details()).toEqual(expected);
    for(const card of cards()){
      expect(card.querySelectorAll('h3')).toHaveLength(1);
      expect(card.querySelectorAll('time[datetime]')).toHaveLength(1);
    }
    fill('input[type=search]',authored.code);
    expect(cards()[0]!.querySelectorAll('time[datetime]')).toHaveLength(1);
    fill('input[type=search]','');
    expect(details()).toEqual(expected);
  });

  it('uses the saved training brief and limits in the directory and guide without borrowing the photo’s package',()=>{
    const {host,cards,fill,expand,directory}=screen([rows[0]!,authored],
      ['dt.baseline.create','dt.run.execute','dt.feed.control','dt.update.apply']);
    expect(host.querySelector('option[value=other]')).toBeNull();
    fill('select:first-of-type','logistics');
    for(const text of ['defence readiness','copper bay','rain arrives','load crates','cloudy','finish both deliveries']){
      fill('input[type=search]',text);
      expect(cards().map(el=>el.dataset['exercise'])).toEqual([authored.code]);
    }
    const card=cards()[0]!;
    expect(card.dataset['training']).toBe('logistics');
    expect(card.querySelector('.brief')?.textContent).toContain(exerciseDraft.objective);
    expect(card.querySelector('.limits')?.textContent).toContain('80 min deadline');
    expect(card.querySelector('.limits')?.textContent).toContain('4 concurrent staff');
    expect(card.querySelector('img')?.getAttribute('src')).toBe('/exercise-photos/EX-DEPOT-01.jpg');
    expect(card.querySelector('a[href*="/geography"]')).toBeTruthy();
    const guide=expand();
    for(const text of [exerciseDraft.description,exerciseDraft.instructions,...exerciseDraft.events,
      ...exerciseDraft.activities,...exerciseDraft.places,'Additional staff','+5 min','+10 min','Prepared updates',
      '10 minutes','80-minute deadline','before applying the update','paired Monte Carlo']){
      expect(guide.textContent).toContain(text);
    }
    for(const text of ['60-minute horizon','Recovery report','cooling cabinet','seal checks','confirm the decision']){
      expect(guide.textContent).not.toContain(text);
    }
    for(const link of card.querySelectorAll('a')){
      expect(new URL(link.href).pathname).toMatch(/^\/dt\/exercises\/created\//);
      expect(new URL(link.href).searchParams.get('generation')).toBe('fresh');
    }
    expect(directory).toHaveBeenCalledOnce();
  });

  it('keeps the authored guide read-only for a viewer and blocks controls for stale grants',()=>{
    const {expand,session,fixture}=screen([authored]);
    const guide=expand();
    session.update(value=>({...value,grants:[{exercise:authored.id,generation:'older',
      permissions:['dt.feed.control','dt.run.execute','dt.baseline.create','dt.decision.record','dt.update.apply']}]}));
    fixture.detectChanges();
    expect(guide.textContent).toContain('Review the planner');
    expect(guide.textContent).toContain('Inspect completed projections');
    expect(guide.querySelector('a[href*="controls="]')).toBeNull();
    expect(guide.textContent).not.toMatch(/choose Start|confirm the decision|varying staff|Capture the current|applying the update/);
  });

  it('uses the same domain, objective and search index in the dashboard chart and activity list',()=>{
    const directory=vi.fn(()=>of([rows[0]!,authored]));
    TestBed.configureTestingModule({providers:[provideHttpClient(),provideRouter([]),
      {provide:DtExerciseService,useValue:{directory}},
    ]});
    const fixture=TestBed.createComponent(ExerciseDashboardComponent);
    fixture.detectChanges();
    const host=fixture.nativeElement as HTMLElement;
    expect(host.querySelector('path[data-domain=logistics][data-count="1"]')).toBeTruthy();
    expect(host.querySelector('path[data-domain=other]')).toBeNull();
    fixture.componentInstance.chooseDomain('logistics');
    fixture.componentInstance.query.set('Cloudy copper');
    fixture.detectChanges();
    const shown=host.querySelectorAll('li.activity-row');
    expect(shown).toHaveLength(1);
    expect(shown[0]!.textContent).toContain(exerciseDraft.objective);
    expect(shown[0]!.textContent).toContain('Logistics');
    expect(shown[0]!.querySelector('.identity a')?.getAttribute('href')).toContain('created/twin?generation=fresh');
    expect(directory).toHaveBeenCalledOnce();
  });

  it('keeps verified legacy domains and excludes mismatched, replaced or unverified briefs from search',()=>{
    for(const domain of ['land','air','maritime','logistics','equipment','multi','emergency'] as const){
      const item={...authored,brief:{...exerciseDraft,domain},package_version:domain==='emergency'?'1.0.0':'1.1.0'};
      expect(profile(item).domain).toBe(domain==='multi'?'multi-domain':domain);
      expect(profile(item).historical).toBe(domain==='emergency');
    }
    for(const row of [{...authored,brief_unavailable:true},{...authored,name:'Renamed'}, {...authored,package_version:'2.0.0'},
      {...authored,code:'../path'},{...authored,brief:null}]){
      const entry=directoryEntry(row,undefined);
      expect(entry.brief.illustration).toBe('other');
      expect(entry.brief.training).toBeUndefined();
      expect(matches(entry,searchTerms('Copper Bay'),'','')).toBe(false);
    }
    const {cards}=screen([{...authored,brief:null,brief_unavailable:true}]);
    expect(cards()[0]!.textContent).toContain('could not be verified');
  });

  it('shows only assigned domains and keeps equipment training distinct from legacy emergency exercises',()=>{
    const current={...rows[7]!,id:'next',name:'Alder pump readiness',package_version:'1.1.0',generation:'new'};
    const {host,fill,cards,expand}=screen([rows[7]!,current],['dt.baseline.create','dt.feed.control']);
    expect(host.querySelector('option[value=equipment]')).toBeTruthy();
    expect(host.querySelector('option[value=emergency]')).toBeTruthy();
    expect(host.querySelector('option[value=air]')).toBeNull();
    fill('select:first-of-type','equipment');
    expect(cards()).toHaveLength(1);
    expect(cards()[0]!.textContent).toContain('52 min deadline');
    const guide=expand();
    expect(guide.textContent).toContain('Compare pump identifiers against drying and test logs');
    expect(guide.textContent).toContain('Parallel pump and drying checks');
    expect(guide.textContent).toContain('162 staff-minutes');
    expect(guide.textContent).not.toContain('riverside residents');
    expect([...guide.querySelectorAll('a')].every(a=>new URL(a.href).searchParams.get('generation')==='new')).toBe(true);
    fill('select:first-of-type','emergency');
    expect(cards()).toHaveLength(1);
    expect(cards()[0]!.textContent).toContain('Flood evacuation');
    expect(cards()[0]!.hasAttribute('data-training')).toBe(false);
  });

  it('keeps training imagery separate from the depot planning register and scripted muster scorecard',()=>{
    const records=[
      {...rows[0]!,id:'YARD',name:'Glass Yard depot inspection',code:'EX-YARD-01',package_version:'1.1.0',
        views:['picture','training_areas']},
      {...rows[1]!,id:'LANTERN',name:'Lantern Basin joint muster',code:'EX-LANTERN-01',package_version:'1.1.0'},
    ] as Exercise[];
    const {expand}=screen(records,['dt.feed.control','dt.baseline.create','dt.run.execute']);
    const depot=expand(0);
    expect(depot.textContent).toContain('90-second');
    expect(depot.textContent).toContain('09:00');
    expect(depot.textContent).toContain('Parallel depot sections');
    expect(depot.textContent).not.toContain('+5 min');
    const muster=expand(1);
    expect(muster.textContent).toContain('Compare endings');
    expect(muster.textContent).toContain('Luma and Vale');
    expect(muster.textContent).toContain('paired Monte Carlo');
    expect(muster.querySelector('a[href*="/analysis"]')?.textContent).toContain('Scenario analysis');
    expect(muster.querySelector('a[href*="/runs"]')?.textContent).toContain('Simulation runs');
  });

  it('does not advertise calculated analysis in the archived Lantern guide',()=>{
    const legacy={...rows[1]!,id:'LANTERN',name:'Lantern Basin',code:'EX-LANTERN-01',package_version:'1.0.0'};
    const {expand}=screen([legacy],['dt.run.execute']);
    expect(expand(0).querySelector('a[href*="/analysis"]')).toBeNull();
  });

  it('matches running and review filters to the header and excludes closed or obsolete feeds',()=>{
    const records=rows.slice(0,4).map((item,i)=>({
      ...item, stale:i===0 ? 1 : 0, unreported:0, status:i===3 ? 'closed' : 'open',
      feed:{generation:i===1 ? 'obsolete' : item.generation, state:i===2 ? 'paused' : 'running',
        error:null,not_responding:false},
    } as Exercise));
    const {cards,host,fill,fixture}=screen(records);
    const filter='.catalogue-filters label:nth-of-type(3) select';
    const counts=host.querySelector('.assignment-summary')!;
    expect(counts.textContent).toContain('1 feed running');
    expect(counts.textContent).toContain('2 need review');
    expect(host.querySelectorAll('.attention .running')).toHaveLength(1);
    expect(host.querySelectorAll('.attention .review')).toHaveLength(2);
    expect(cards()[3]!.querySelector('.attention')).toBeNull();
    fill(filter,'running');
    expect(cards().map(el=>el.dataset['exercise'])).toEqual(['EX-TRAIL-01']);
    fill(filter,'review');
    expect(cards().map(el=>el.dataset['exercise'])).toEqual(['EX-TRAIL-01','EX-BRIDGE-01']);
    fill('input[type=search]','river');
    expect(cards().map(el=>el.dataset['exercise'])).toEqual(['EX-BRIDGE-01']);
    host.querySelector<HTMLButtonElement>('.catalogue-filters button')!.click();
    fixture.detectChanges();
    expect(cards()).toHaveLength(4);
  });

  it('changes layout without replacing filtered cards, adding privileges or reloading data',()=>{
    const {host,fixture,directory,cards,fill}=screen(rows);
    const grid=host.querySelector('#exercise-results')!;
    const [tiles,list]=host.querySelectorAll<HTMLButtonElement>('.layout-switch button');
    expect(tiles!.getAttribute('aria-pressed')).toBe('true');
    // The shorter "Ridge" also matches the package code EX-BRIDGE-01.
    fill('input[type=search]','Ridge Pass');
    const row=cards()[0]!;
    const targets=()=>[...row.querySelectorAll('a')].map(a=>a.href);
    const expected=targets();
    expect(expected).toHaveLength(3);
    expect(row.classList.contains('current-exercise')).toBe(true);
    for(const toggle of [list!,tiles!]){
      toggle.click();
      fixture.detectChanges();
      expect(grid.classList.contains('list-view')).toBe(toggle===list);
      expect(toggle.getAttribute('aria-pressed')).toBe('true');
      expect(host.querySelectorAll('.layout-switch [aria-pressed=true]')).toHaveLength(1);
      expect(cards()).toHaveLength(1);
      expect(cards()[0]).toBe(row);
      expect(row.querySelector('.manage')).toBeNull();
      expect(targets()).toEqual(expected);
    }
    expect(directory).toHaveBeenCalledTimes(1);
  });

  it('matches the ten supplied profiles to independent objectives and event guidance',()=>{
    const briefs=rows.map(profile);
    expect(briefs.map(b=>b.domain)).toEqual(collection.map(([, ,domain])=>domain));
    expect(new Set(briefs.map(b=>b.objective)).size).toBe(10);
    expect(new Set(briefs.map(b=>b.change)).size).toBe(10);
    expect(briefs.every(b=>b.change && b.illustration!=='other')).toBe(true);
    for(const [i,row] of rows.entries()){
      const entry=directoryEntry(row,'planner');
      for(const term of [row.name, row.code, entry.brief.change!, domains[entry.brief.domain], 'PLANNER']){
        expect(matches(entry,searchTerms(term),collection[i]![2],'open')).toBe(true);
      }
      expect(matches(entry,[],'','closed')).toBe(false);
    }
  });

  it('uses a neutral illustration and no built-in events on unknown or replaced packages',()=>{
    for(const row of [{...rows[0]!,package_version:'2.0.0'},{...rows[0]!,name:'Other'}, {...rows[0]!,code:'constructor'}]){
      expect(profile(row).illustration).toBe('other');
      expect(profile(row).change).toBeUndefined();
      expect(matches(directoryEntry(row,undefined),['fog'],'','')).toBe(false);
    }
  });

  it('recognises both shipped North Hall packages and keeps replacement data separate',()=>{
    const row = {code:'EX-NORTH-01',name:'North Hall readiness'};
    for (const package_version of ['1.0.0','1.0.1']) {
      expect(profile({...row,package_version})).toMatchObject({domain:'logistics',illustration:row.code});
    }
    expect(profile({...row,package_version:'1.0.2'}).illustration).toBe('other');
    expect(profile({...row,name:'Custom',package_version:'1.0.0'}).illustration).toBe('other');
  });

  it('preserves the five original demo previews, scene entry points and distinct instructions',()=>{
    const originals = ([
      ['NORTH','North Hall readiness'], ['AIR','Cloud Field'], ['PORT','Blue Quay'],
      ['YARD','Glass Yard'], ['LANTERN','Lantern Basin'],
    ] as const).map(([id,name])=>({...rows[0]!,id,code:'EX-'+id+'-01',name,
      package_version:id==='NORTH' ? '1.0.1' : '1.0.0',
      views:['AIR','PORT','YARD'].includes(id) ? ['picture','training_areas'] : ['picture','geography'],
    } as Exercise));
    const {cards,expand}=screen(originals);
    for(const [i,card] of cards().entries()){
      const photo=card.querySelector<HTMLImageElement>('img.exercise-preview')!;
      expect(photo.getAttribute('data-scene')).toBe(originals[i]!.code);
      expect(photo.getAttribute('src')).toBe('/exercise-photos/'+originals[i]!.code+'.jpg');
      expect(card.textContent).toContain('Open digital twin');
      expect(card.textContent).toContain('Open picture');
      const guide=expand(i);
      expect(guide.textContent).not.toContain('+5 min');
      if(i===0) expect(guide.textContent).toContain('Plan options');
      else if(i===4) expect(guide.textContent).toContain('Compare endings');
      else {
        expect(card.querySelector('a[href*="/geography"]')?.textContent).toContain('Training areas');
        expect(guide.textContent).toContain('Linked items');
      }
    }
  });

  it('does not link to unsupported scenario analysis on a replaced Lantern package',()=>{
    const {expand}=screen([{...rows[0]!,code:'EX-LANTERN-01',package_version:'2.0.0'}]);
    const guide=expand();
    expect(guide.textContent).not.toContain('Compare endings');
    expect(guide.querySelector('a[href*="/analysis"]')).toBeNull();
  });

  it('uses one local image per assigned exercise and scopes all card and guide links by generation',()=>{
    const {cards,expand,fixture}=screen(rows,['dt.baseline.create','dt.run.execute','dt.feed.control']);
    expect(cards()).toHaveLength(10);
    for(const [i,card] of cards().entries()){
      const row=rows[i]!;
      const photo=card.querySelector<HTMLImageElement>('img.exercise-preview')!;
      expect(photo.getAttribute('src')).toBe('/exercise-photos/'+row.code+'.jpg');
      expect(photo.alt).toContain(row.name);
      expect(photo.getAttribute('data-scene')).toBe(row.code);
      photo.dispatchEvent(new Event('error'));
      fixture.detectChanges();
      const fallback=card.querySelector<HTMLImageElement>('img.exercise-preview')!;
      expect(fallback.getAttribute('src')).toBe('/exercise-photos/reference.jpg');
      fallback.dispatchEvent(new Event('error'));
      fixture.detectChanges();
      expect(card.querySelector('img.exercise-preview')).toBeNull();
      const preview=card.querySelector('svg.exercise-preview[role=img]')!;
      expect(preview.namespaceURI).toBe('http://www.w3.org/2000/svg');
      expect(preview.getAttribute('data-scene')).toBe(row.code);
      expect(preview.getAttribute('aria-label')).toContain(row.name);
      expect(preview.querySelector('path')).not.toBeNull();
      expect(preview.querySelector('[href],image,script')).toBeNull();
      expect(card.textContent).toContain('Explore in 3D');
      expect(card.querySelector('dialog a')).toBeNull();
      const guide=expand(i);
      expect(guide.textContent).toContain(profile(row).change);
      for(const step of ['4×','+5 min','+10 min','60-minute','Monte Carlo','local AI','independent','Play in 3D']){
        expect(guide.textContent).toContain(step);
      }
      const links=[...card.querySelectorAll('a')].map(a=>new URL(a.href));
      expect(links.every(l=>l.pathname.startsWith('/dt/exercises/'+row.id+'/') &&
        l.searchParams.get('generation')===row.generation)).toBe(true);
      expect(links.map(l=>l.pathname.split('/').at(-1))).toEqual(expect.arrayContaining([
        'twin','picture','geography','baselines','options','runs','analysis','comparisons','decisions','review',
      ]));
    }
  });

  it('never derives an image URL from a custom, renamed or replaced exercise',()=>{
    const {cards}=screen([{...rows[0]!,code:'../image.jpg'},{...rows[1]!,name:'Replacement'},
      {...rows[2]!,package_version:'3.0.0'}]);
    expect(cards()).toHaveLength(3);
    for(const card of cards()){
      const photo=card.querySelector('img.exercise-preview')!;
      expect(photo.getAttribute('src')).toBe('/exercise-photos/reference.jpg');
      expect(photo.getAttribute('data-scene')).toBe('other');
      expect(card.querySelector('svg.exercise-preview')).toBeNull();
    }
  });

  it('filters in memory without changing selection, exposing another scope or reloading the directory',()=>{
    const {host,directory,cards,fill,fixture}=screen([rows[0]!,rows[1]!,rows[6]!,{...rows[9]!,status:'closed'}]);
    expect(host.textContent).not.toContain('Alpine airlift');
    fill('input[type=search]','  cOLD chain  ');
    expect(cards().map(el=>el.dataset['exercise'])).toEqual(['EX-DEPOT-01']);
    fill('input[type=search]','');
    fill('select:first-of-type', 'land');
    expect(cards()).toHaveLength(2);
    fill('input[type=search]',' EX   bridge ');
    expect(cards()[0]!.textContent).toContain('River crossing');
    fill('input[type=search]','upper lay');
    expect(cards()[0]!.classList.contains('current-exercise')).toBe(true);
    fill('input[type=search]','Alpine');
    expect(cards()).toHaveLength(0);
    expect(host.textContent).toContain('No matching exercises');
    host.querySelector<HTMLButtonElement>('.catalogue-filters button')!.click();
    fixture.detectChanges();
    expect(cards()).toHaveLength(4);
    fill('.catalogue-filters label:nth-of-type(3) select','closed');
    expect(cards()).toHaveLength(1);
    expect(cards()[0]!.querySelector('a')).toBeNull();
    expect(directory).toHaveBeenCalledTimes(1);
  });

  it('limits guide instructions to the correct authorisation and generation',()=>{
    const {cards,expand,session,fixture}=screen([rows[0]!],['dt.decision.record']);
    const guide=expand();
    expect(guide.textContent).toContain('confirm the decision');
    expect(guide.textContent).not.toContain('4×');
    expect(cards()[0]!.querySelector('.exercise-admin')).toBeNull();
    session.update(s=>({...s,grants:s.grants.map(g=>({...g,generation:'old',permissions:['dt.exercise.manage','dt.feed.control']}))}));
    fixture.detectChanges();
    expect(guide.textContent).not.toContain('confirm the decision');
    expect(guide.textContent).not.toContain('4×');
    expect(cards()[0]!.querySelector('.exercise-admin')).toBeNull();
  });

  it('keeps management actions separate from the exercise directory',()=>{
    const {host,cards}=screen([rows[0]!],['dt.exercise.manage','dt.feed.control'],true);
    expect(host.textContent).toContain('Scenario management');
    expect(host.querySelector('.layout-switch')).toBeNull();
    expect(host.querySelector('option[value=review]')).toBeNull();
    expect(cards()[0]!.textContent).toContain('Replace package');
    expect(cards()[0]!.textContent).toContain('Feed controls');
    expect(cards()[0]!.querySelector('a')).toBeNull();
    expect(host.querySelector('app-exercise-guide')).toBeNull();
  });

  it('shows only the unassigned state when the authorised response is empty',()=>{
    const {host,cards}=screen([]);
    expect(host.textContent).toContain('No exercises are available');
    expect(host.querySelector('input[type=search]')).toBeNull();
    expect(cards()).toHaveLength(0);
  });
});
