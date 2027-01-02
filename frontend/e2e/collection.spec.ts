import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { button, dialog, field, link, openVersions } from './planning-driver';
import { captureScreen } from './screen-capture';
import { openAssignedExercises } from './landing';

test.skip(!!process.env['AIMI_BASE_URL'] || process.env['AIMI_E2E_COLLECTION']!=='1',
  'Requires the disposable collection database and the real local worker.');
test.use({trace:'off',screenshot:'off',video:'off',actionTimeout:15_000});

const scenarios=[
  ['TRAIL','land'],['BRIDGE','land'],['LIFT','air'],['RUNWAY','air'],
  ['REEF','maritime'],['DOCK','maritime'],['DEPOT','logistics'],
  ['FLOOD','equipment'],['FIRE','equipment'],['ISLAND','multi-domain']
] as const;

for(const [index,[slug,domain]] of scenarios.entries()){
  test('Collection '+slug+' - live terrain, paired trials, advice, saved playback, approval and review',async({page,browser})=>{
    test.setTimeout(150_000);
    const code='EX-'+slug+'-01';
    const errors:string[]=[];
    let baselineLoads=0,pinned='unselected';
    page.on('pageerror',e=>errors.push(e.message));
    page.on('request',r=>{
      const u=new URL(r.url());
      if(u.pathname.endsWith('/baselines/'+pinned))baselineLoads++;
      if(u.protocol.startsWith('http')&&u.hostname!=='127.0.0.1')errors.push(u.hostname);
    });
    page.on('response',r=>{if(r.status()>=400)errors.push(r.status()+' '+new URL(r.url()).pathname);});
    await page.goto('/login');
    await page.getByLabel('Username').fill('collection-planner');
    await page.getByLabel('Password').fill(process.env['AIMI_E2E_SECRET']!);
    await button(page,'Sign in').click();
    await openAssignedExercises(page);
    const rows=page.locator('.exercise-row');
    await expect(rows).toHaveCount(10);
    await expect(rows.locator('img.exercise-preview[alt]')).toHaveCount(10);
    const search=page.getByRole('searchbox',{name:'Search exercises'});
    if(!index){
      // Scroll like a reader. A full-page capture alone never requests off-screen lazy images.
      const inspectDirectory=async()=>{
        const photos=rows.locator('img.exercise-preview');
        await expect(photos).toHaveCount(scenarios.length);
        for(const photo of await photos.all()){
          await photo.scrollIntoViewIfNeeded();
          await photo.evaluate((image:HTMLImageElement)=>image.decode());
        }
        await page.evaluate(()=>window.scrollTo(0,0));
        await captureScreen(page,'exercise-directory');
      };
      const credits=page.getByRole('button',{name:'Exercise gallery and photo credits'});
      await credits.click();
      const gallery=page.getByRole('dialog',{name:'Exercise gallery'});
      await expect(gallery).toBeVisible();
      await gallery.getByRole('button',{name:/EX-BRIDGE-01/}).click();
      const preview=gallery.locator('figure img');
      await expect(preview).toHaveAttribute('src','/exercise-photos/EX-BRIDGE-01.jpg');
      await preview.evaluate((image:HTMLImageElement)=>image.decode());
      await gallery.getByRole('button',{name:'Next image'}).click();
      await expect(preview).not.toHaveAttribute('src','/exercise-photos/EX-BRIDGE-01.jpg');
      await page.keyboard.press('ArrowLeft');
      await expect(preview).toHaveAttribute('src','/exercise-photos/EX-BRIDGE-01.jpg');
      await page.keyboard.press('Escape');
      await expect(gallery).toHaveCount(0);
      await expect(credits).toBeFocused();
      const sources=await page.request.get('/exercise-photos/credits.txt');
      expect(sources.ok()).toBe(true);
      const attribution=await sources.text();
      for(const [key] of scenarios)expect(attribution).toContain('EX-'+key+'-01.jpg');
      await inspectDirectory();
      await page.setViewportSize({width:375,height:820});
      await search.fill('no matching scenario');
      await expect(page.getByText('No matching exercises')).toBeVisible();
      await button(page,'Clear filters').click();
      await expect(rows).toHaveCount(10);
      expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
      await inspectDirectory();
      await page.setViewportSize({width:1440,height:900});
    }
    await page.getByRole('combobox',{name:'Domain',exact:true}).selectOption(domain);
    await expect(rows).toHaveCount(scenarios.filter(r=>r[1]===domain).length);
    await page.getByRole('combobox',{name:'Status',exact:true}).selectOption('open');
    await search.fill(code.toLowerCase());
    await expect(rows).toHaveCount(1);
    const photo=rows.locator('img.exercise-preview');
    await expect(photo).toHaveAttribute('data-scene',code);
    await expect(photo).toHaveAttribute('src','/exercise-photos/'+code+'.jpg');
    await expect.poll(()=>photo.evaluate((el:HTMLImageElement)=>el.naturalWidth)).toBeGreaterThan(0);
    await button(rows,'How to run').click();
    await expect(rows.getByRole('dialog')).toBeVisible();
    await expect(rows).toContainText('Monte Carlo');
    await expect(rows).toContainText('After approval');
    if(!index)await captureScreen(page,'exercise-directions');
    await button(rows,'Back to exercises').click();
    await expect(button(rows,'How to run')).toBeFocused();
    await link(rows,'Explore in 3D').click();
    const scene=page.locator('app-exercise-scene[data-area="'+slug+'"]');
    await expect(scene).toHaveAttribute('data-state','ready',{timeout:30_000});
    await expect(scene.locator('.pin')).toHaveCount(6);
    await scene.locator('[data-key="'+slug+'-05"]').click();
    await expect(scene.locator('.caption')).toContainText('E ');
    await captureScreen(page,'terrain-'+slug);
    await button(scene,'Overhead').click();
    await button(scene,'Fit area').click();
    // The fallback relief has a separate horizontal coordinate readout.
    // Keep checking the same selected site and altitude across context loss.
    const caption=scene.locator(':scope > .caption > .position');
    await expect(caption).toBeVisible();
    const position=await caption.innerText();
    expect(position).toMatch(/^E .+ · N .+ · Z .+ m$/);
    if(!index){
      await scene.locator('canvas').evaluate((canvas:HTMLCanvasElement)=>{
        const loss=canvas.getContext('webgl2')?.getExtension('WEBGL_lose_context');
        if(loss)loss.loseContext();
        else canvas.dispatchEvent(new Event('webglcontextlost',{cancelable:true}));
      });
      await expect(scene).toHaveAttribute('data-state','fallback');
      await expect(caption).toHaveText(position);
      const fallback=scene.locator('app-area-relief .record-summary .position strong');
      await expect(fallback).toBeVisible();
      await expect(fallback).toHaveText(position.replace(/ · Z .+ m$/, ' m'));
      await button(scene,'Retry 3D').click();
      await expect(scene).toHaveAttribute('data-state','ready',{timeout:30_000});
      await expect(fallback).toHaveCount(0);
      await expect(caption).toHaveText(position);
    }

    const current=new URL(page.url());
    const root='/dt/exercises/'+current.pathname.split('/')[3];
    const generation=current.searchParams.get('generation')!;
    const route=(path:string)=>root+path+'?generation='+generation;
    const session=await (await page.request.get('/api/v1/auth/me')).json();
    const api=async(path:string,data?:object,version?:number)=>{
      const result=await page.request.fetch('/api/v1'+root+path,{
        method:data?(path==='/feed/speed'?'PUT':'POST'):'GET',data,
        headers:{'X-Generation':generation,...(data?{'X-CSRF-Token':session.csrf_token,
          'Idempotency-Key':randomUUID()}:{}),...(version===undefined?{}:{'If-Match':'"'+version+'"'})}
      });
      expect(result.ok(),path+' returned '+result.status()).toBe(true);
      return result.json();
    };
    await api('/feed/speed',{speed:4},(await api('/feed')).version);
    await api('/feed/start',{},(await api('/feed')).version);
    await expect.poll(async()=>(await api('/feed')).state,{timeout:45_000}).toBe('paused');
    await expect(caption).toBeVisible();
    await expect(caption).not.toHaveText(position);
    await expect(scene.locator('[data-key="'+slug+'-06"]')).toHaveAttribute('data-tone','warning');
    const snapshot=await api('/baselines',{name:slug+' checkpoint',assumption_ids:[],
      committed_seq:(await api('/baselines/preview')).committed_seq});
    expect(snapshot.baseline_xt.slice(14,19)).toBe('05:00');
    const options=await api('/options');
    const plan=options.items.find((p:{is_reference:boolean})=>p.is_reference);
    const run=await api('/runs',{baseline_id:snapshot.id,objective_id:(await api('/objectives')).items[0].id,
      option_version_id:plan.head.id,horizon_xt:new Date(Date.parse(snapshot.baseline_xt)+3600000).toISOString()});
    await expect.poll(async()=>(await api('/runs/'+run.id)).status,{timeout:45_000}).toBe('succeeded');
    await page.goto(route('/runs/'+run.id));
    pinned=snapshot.id;
    await page.getByRole('button',{name:/^Plan timeline/}).first().click();
    const replay=dialog(page);
    const mode=replay.getByRole('combobox',{name:'3D scene',exact:true});
    await expect(mode).toHaveValue('area');
    await expect(replay.locator('app-exercise-scene')).toHaveAttribute('data-area',slug);
    await expect(replay.locator('app-exercise-scene')).toHaveAttribute('data-state','ready',{timeout:30_000});
    await button(replay,'Play').click();
    await expect.poll(async()=>Number(await replay.getByLabel('Replay time').inputValue())).toBeGreaterThan(0);
    await button(replay,'Pause').click();
    await button(replay,'Next event').click();
    await captureScreen(page,'projection-'+slug);
    expect(baselineLoads).toBe(1);
    await mode.selectOption('stations');
    await expect(replay.locator('app-exercise-scene')).toHaveCount(0);
    await mode.selectOption('area');
    await expect(replay.locator('app-exercise-scene')).toHaveAttribute('data-state','ready',{timeout:30_000});

    await page.goto(route('/analysis'));
    const study=page.locator('app-analysis');
    const choose=async()=>{
      await field(study,'baseline_id').selectOption(snapshot.id);
      const picker=await openVersions(page);
      const options=picker.locator('label.picker-choice');
      await expect(options).toHaveCount(2);
      await options.filter({hasText:plan.name}).getByRole('checkbox').check();
      await options.filter({hasNotText:plan.name}).getByRole('checkbox').check();
      await button(picker,'Done').click();
      await expect(study.locator('.version-summary strong')).toContainText(plan.name);
    };
    await choose();
    await study.locator('summary').filter({hasText:'Create a fixed'}).click();
    await study.getByLabel('Set name').fill(slug+' uncertainty');
    await study.getByRole('combobox',{name:'Method',exact:true}).selectOption('sample');
    await study.getByRole('combobox',{name:'Activity',exact:true}).selectOption({index:1});
    await study.getByLabel('Number of cases').fill('5');
    await study.getByLabel('Seed',{exact:true}).fill(String(700+index));
    await button(study,'Save case set').click();
    await expect(study).toContainText('Case set saved');
    const selection=study.getByLabel('Shared case set');
    await expect(selection.locator('option:checked')).toContainText(slug+' uncertainty');
    const cases=await selection.inputValue();
    expect(cases).toBeTruthy();
    await button(study,'Run paired cases').click();
    await expect(study).toContainText('5 sampled readiness cases',{timeout:50_000});
    await expect(study).toContainText('95% interval');
    if(!index){
      await expect(study.getByRole('button',{name:/^[23]D$/})).toHaveCount(0);
      const graph=study.locator('app-depth-bar.frequency').first();
      await expect(graph).toBeVisible();
      await study.locator('details summary').filter({hasText:'Completion minutes'}).first().click();
      const bucket=study.locator('.bucket app-depth-bar .measure').first();
      await expect(bucket).toBeVisible();
      expect(await bucket.evaluate(el=>['::before','::after'].every(face=>getComputedStyle(el,face).clipPath.startsWith('polygon(')))).toBe(true);
      const distribution=study.locator('app-distribution').first();
      await expect(distribution.locator('svg .column.current polygon')).toHaveCount(3);
      await expect(distribution.locator('img, svg image')).toHaveCount(0);
      const columns=distribution.locator('button.inspect');
      await columns.first().press('End');
      await expect(columns.last()).toBeFocused();
      await expect(columns.last()).toHaveAttribute('aria-pressed','true');
      const measured=distribution.locator('.bucket meter');
      await expect(measured).toHaveAttribute('aria-label','Count at '+await columns.last().innerText());
      await expect(measured).toHaveJSProperty('value',Number(await distribution.locator('.column.current .count').textContent()));
      await columns.first().click();
      await expect(columns.first()).toHaveAttribute('aria-pressed','true');
      await expect(measured).toHaveAttribute('aria-label','Count at '+await columns.first().innerText());
      await captureScreen(page,'collection-monte-carlo');
      await expect(study.locator('.bucket meter').first()).toHaveAttribute('value',/.+/);
      await expect(graph).toBeVisible();
    }
    await link(study,'New study').click();
    await choose();
    await study.getByLabel('Shared case set').selectOption(cases);
    await button(study,'Get local AI recommendation').click();
    await expect(study).toContainText('Independent approval required',{timeout:30_000});
    await expect(study.getByRole('heading',{name:'Service schedule'})).toHaveCount(2);
    if(!index)await captureScreen(page,'collection-advice');
    // A recommendation is advisory. Approve a comparison in a separate
    // authenticated context, then hand control back to the planner.
    const second=options.items.find((p:{is_reference:boolean})=>!p.is_reference);
    const alternative=await api('/runs',{baseline_id:snapshot.id,objective_id:(await api('/objectives')).items[0].id,
      option_version_id:second.head.id,horizon_xt:new Date(Date.parse(snapshot.baseline_xt)+3600000).toISOString()});
    await expect.poll(async()=>(await api('/runs/'+alternative.id)).status,{timeout:45_000}).toBe('succeeded');
    const pair=await api('/comparisons',{name:slug+' handover',reference_run_id:run.id,run_ids:[run.id,alternative.id]});
    expect((await api('/decisions')).items).toHaveLength(0);
    const queue=page.locator('app-update-queue');
    const controls=page.locator('app-feed-control');
    const apply=/^Apply update \d+$/;
    if(slug==='DEPOT'){
      // The planner advanced one stop too early. Retain the same comparison,
      // clock and pending reports while the other session records approval.
      await page.goto(route('/picture'));
      await button(controls,'Resume').click();
      await expect(controls).toContainText('Batch 2 confirmed',{timeout:45_000});
      await expect(button(controls,'Resume')).toBeEnabled();
      await queue.locator('summary').click();
      await expect(queue).toContainText('Awaiting approval');
      await expect(queue.getByRole('button',{name:apply})).toHaveCount(0);
      await expect(queue.getByRole('link',{name:/Compare results/})).toHaveAttribute('href',route('/comparisons'));
      await captureScreen(page,'depot-before-approval',page.locator('app-exercise-status-bar'));
      const pending=(await api('/updates')).items[0];
      expect(pending).toMatchObject({apply_blocker:'approval_required',applied_at:null});
    }
    const visit=async(username:string,path:string)=>{
      const actor=await browser.newPage();
      actor.on('pageerror',e=>errors.push(e.message));
      try{
        await actor.goto(new URL('/login',page.url()).href);
        await actor.getByLabel('Username').fill(username);
        await actor.getByLabel('Password').fill(process.env['AIMI_E2E_SECRET']!);
        await button(actor,'Sign in').click();
        await openAssignedExercises(actor);
        await expect(actor.locator('.exercise-row')).toHaveCount(10);
        await actor.goto(new URL(route(path),page.url()).href);
        return actor;
      }catch(error){await actor.close();throw error;}
    };
    const owner=await visit('collection-owner','/comparisons/'+pair.id);
    try{
      const form=owner.locator('app-decision-form');
      await field(form,'primary_run_id').selectOption(alternative.id);
      await field(form,'rationale').fill('Approve the faster plan for '+code+' after checking the staff budget.');
      await field(form,'reconsider_condition').fill('Recheck if the route or staff availability changes.');
      await button(owner,'Review decision').click();
      await expect(dialog(owner)).toContainText(alternative.id);
      if(!index)await captureScreen(owner,'collection-approval');
      await button(dialog(owner),'Record decision').click();
      await expect(owner.locator('app-decision-detail')).toContainText('Approve the faster plan for '+code);
    }finally{await owner.close();}
    const choice=(await api('/decisions')).items[0];
    expect(choice.primary_run_id).toBe(alternative.id);
    if(slug==='DEPOT'){
      await expect(queue).toContainText('Plan approved',{timeout:30_000});
      await expect(queue.getByRole('button',{name:apply})).toHaveCount(0);
      await button(controls,'Resume').click();
      await button(controls,'Pause').click();
      await expect(button(controls,'Resume')).toBeEnabled();
      await expect(queue.getByRole('button',{name:apply})).toBeEnabled();
      await captureScreen(page,'depot-ready-to-apply',page.locator('app-exercise-status-bar'));
    }else await api('/feed/start',{},(await api('/feed')).version);
    await expect.poll(async()=>(await api('/feed')).state,{timeout:45_000}).toBe('paused');
    await page.goto(route('/picture'));
    await queue.locator('summary').click();
    await queue.getByRole('button',{name:/^Apply update \d+$/}).click();
    await expect(dialog(page)).toContainText(code);
    await dialog(page).getByRole('button',{name:/^Apply update \d+$/}).click();
    await expect(queue).toContainText('5 reports imported');
    const outcome=await api('/decisions/'+choice.id+'/review');
    expect(outcome.execution.run_id).toBe(alternative.id);
    expect(outcome.execution.state).toBe('completed');
    const reviewer=await visit('collection-reviewer','/review');
    try{
      const review=reviewer.locator('app-review-page');
      await expect(review).toContainText(outcome.actual_staff_min+' staff-minutes');
      await expect(review).toContainText(outcome.objective_met?'Objective met':'Objective missed');
      await expect(button(reviewer,'Record decision')).toHaveCount(0);
      if(!index)await captureScreen(reviewer,'collection-review');
    }finally{await reviewer.close();}
    expect(errors).toEqual([]);
  });
}
