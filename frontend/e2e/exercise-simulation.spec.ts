import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { openAssignedExercises, openExercisePage } from './landing';
import { button, prepare } from './planning-driver';
import { captureScreen } from './screen-capture';
import { exerciseDraft } from '../src/app/dt/creator/draft.fixture';
import type { ListObjectivesResponse, ListExercisesResponse } from '../src/app/core/openapi';

test.skip(!!process.env['AIMI_BASE_URL'],'Disposable exercises and test logins only.');
test.use({trace:'off',video:'off',screenshot:'off'});

test('Only the active exercise supplies the map and review simulation',async({page})=>{
  test.setTimeout(360_000);
  const errors:string[]=[],writes:string[]=[],stories:string[]=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('request',request=>{
    const path=new URL(request.url()).pathname;
    if(path.startsWith('/api/v1/dt/') && request.method()!=='GET')writes.push(path);
    if(path.includes('/lantern-basin/'))stories.push(path);
  });
  await page.goto('/login');
  const listing=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/v1/dt/exercises' && r.ok());
  await page.getByLabel('Username').fill('story-viewer');
  await page.getByLabel('Password').fill(process.env['AIMI_E2E_SECRET']!);
  await button(page,'Sign in').click();
  await openAssignedExercises(page);
  const directory:ListExercisesResponse=await (await listing).json();
  const exercises=directory.items.filter(x=>x.code!=='EX-LANTERN-01' && x.status==='open');
  expect(directory.items.some(x=>x.code==='EX-LANTERN-01')).toBe(true);
  expect(exercises.length).toBeGreaterThanOrEqual(process.env['AIMI_E2E_COLLECTION']==='1'?14:4);
  for(const x of exercises){
    await test.step(x.code,async()=>{
      const root='/dt/exercises/'+x.id;
      const address=(part:string)=>root+'/'+part+'?generation='+x.generation;
      await page.goto(address('geography'));
      const entry=page.locator('app-exercise-simulation');
      const launch=button(entry,'View 3D simulation');
      await expect(entry).toContainText(x.name);
      await expect(button(page,'Lantern Basin')).toHaveCount(0);
      const source=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/v1'+root+'/objectives' && r.ok());
      await launch.click();
      const library:ListObjectivesResponse=await (await source).json();
      const objective=library.items.find(o=>o.current)!;
      const preview=page.locator('app-exercise-preview');
      await expect(preview.locator('h2')).toContainText(x.name);
      await expect(preview.locator('.goal')).toContainText(objective.name);
      for(const code of objective.completion){
        await expect(preview.locator('aside')).toContainText(library.activity_templates.find(t=>t.code===code)!.name);
      }
      const area=preview.locator('app-exercise-scene');
      if(['EX-NORTH-01','EX-AIR-01','EX-PORT-01','EX-YARD-01'].includes(x.code)){
        await expect(preview.locator('canvas[data-ready]')).toHaveAttribute('data-ready','true');
      }else{
        await expect(area).toHaveAttribute('data-area',x.code.split('-')[1]!);
        await expect(area).toHaveAttribute('data-state','ready');
      }
      await expect(preview.locator('canvas:visible').first()).toBeVisible();
      expect(await preview.locator('section').evaluate(el=>{
        const canvas=el.querySelector('canvas')!.getBoundingClientRect();
        return canvas.width/el.clientWidth;
      })).toBeGreaterThan(.95);
      await expect(button(preview,'Play')).toBeInViewport({ratio:.95});
      if(['EX-AIR-01','EX-BRIDGE-01','EX-NORTH-01'].includes(x.code))await captureScreen(page,'preview-'+x.code,preview);
      await button(preview,'Play').click();
      await expect.poll(()=>preview.locator('progress').evaluate((e:HTMLProgressElement)=>e.value)).toBeGreaterThan(0);
      await button(preview,'Pause').click();
      await preview.locator('aside button').last().click();
      await expect(preview.locator('aside button').last()).toHaveAttribute('aria-current','step');
      await button(preview,'Reset').click();
      await expect(preview.locator('aside button').first()).toHaveAttribute('aria-current','step');
      await button(preview,'Close').click();
      await expect(launch).toBeFocused();
      await openExercisePage(page,'Decision review');
      await expect(page.getByRole('heading',{level:1,name:'Decision review'})).toBeVisible();
      await expect(launch).toBeVisible();
      await expect(button(page,'Lantern Basin')).toHaveCount(0);
      if(x.code==='EX-NORTH-01'){
        await launch.click();
        await expect(preview.locator('.goal')).toContainText(objective.name);
        await button(preview,'Close').click();
      }
    });
  }
  expect(stories).toEqual([]);
  expect(writes).toEqual([]);
  expect(errors).toEqual([]);
});

test('A completed projection replays its saved tasks instead of a practice battle',async({page})=>{
  test.setTimeout(180_000);
  const {plans,url}=await prepare(page);
  const latest=plans.at(-1)!;
  await page.goto(url('/geography'));
  const launch=button(page,'View 3D simulation');
  const request=page.waitForResponse(r=>r.url().endsWith('/runs/'+latest.id+'/playback') && r.ok());
  await launch.click();
  await request;
  const replay=page.locator('app-run-playback');
  await expect(replay.locator('.goal')).toContainText(latest.objective_name);
  await expect(replay.locator('article.phase')).toHaveCount(latest.activities.length);
  await expect(replay.locator('canvas').first()).toBeVisible();
  await expect(replay.locator('.scene-select,app-battle-player')).toHaveCount(0);
  await button(replay,'Next event').click();
  await button(replay,'Return to results').click();
  await expect(launch).toBeFocused();
});

test('A custom exercise follows its own three work sites and saved objective',async({page,browser})=>{
  test.skip(process.env['AIMI_E2E_SIMULATION_DRAFT']!=='1','Dedicated disposable creator store only.');
  test.setTimeout(120_000);
  const login=async(target:Page,account:string)=>{
    await target.goto('/login');
    await target.getByLabel('Username').fill(account);
    await target.getByLabel('Password').fill(process.env['AIMI_E2E_SECRET']!);
    await button(target,'Sign in').click();
    await expect(target.getByRole('button',{name:/Profile menu for/})).toBeVisible();
  };
  await login(page,'manager');
  const creator='/api/v1/dt/creator';
  const info=await (await page.request.get(creator)).json();
  const team=info.scopes.find((s:{code:string})=>s.code==='EX-NORTH-01');
  const session=await (await page.request.get('/api/v1/auth/me')).json();
  const submit=async(action:string,extra:object={})=>{
    const response=await page.request.post(creator+'/'+action,{headers:{
      'X-CSRF-Token':session.csrf_token,'Idempotency-Key':randomUUID()},
      data:{draft:exerciseDraft,scope_id:team.id,generation:team.generation,...extra}});
    expect(response.status(),action).toBe(200);
    return response.json();
  };
  const {token,code}=await submit('validate');
  const exercise=await submit('save',{confirmed:true,token,code});
  const planner=await browser.newPage();
  try{
    await login(planner,'planning-planner');
    await planner.goto('/dt/exercises/'+exercise.id+'/geography?generation='+exercise.generation);
    await button(planner,'View 3D simulation').click();
    const preview=planner.locator('app-exercise-preview');
    await expect(preview.locator('h2')).toHaveText(exerciseDraft.title);
    await expect(preview.locator('.goal')).toContainText(exerciseDraft.objective);
    await expect(preview.locator('app-exercise-scene')).toHaveAttribute('data-state','ready');
    for(const [i,name] of exerciseDraft.activities.entries()){
      await preview.locator('aside button').nth(i).click();
      await expect(preview.locator('.caption')).toContainText(name);
      await expect(preview.locator('.caption .number')).toHaveText(String(i+1));
    }
    await expect(button(planner,'Lantern Basin')).toHaveCount(0);
    await captureScreen(planner,'custom-simulation',preview);
  }finally{await planner.close();}
});
