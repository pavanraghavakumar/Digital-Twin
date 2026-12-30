import { expect, test, type Page } from '@playwright/test';
import { AxeBuilder } from '@axe-core/playwright';
import { captureScreen } from './screen-capture';
import { expectPlatformDashboard, openAssignedExercises } from './landing';
import type { ListRunsResponse } from '../src/app/core/openapi';

test.skip(!!process.env['AIMI_BASE_URL'], 'Requires disposable identities and exercise packages.');
test.use({ trace:'off', screenshot:'off', video:'off', reducedMotion:'reduce' });
const viewports = [
  [1920,1080],[1536,864],[1366,768],[1280,720],[1024,768],[768,1024],
  // CSS viewport equivalents of a 1280 × 720 display at 125%, 150% and 200%.
  [1024,576],[853,480],[640,360],[360,800],
] as const;

async function checkComparisonReadiness(page: Page) {
  // North Hall may be fresh or already contain runs from the planning workflow.
  // Determine eligibility independently from the signed-in user's paged API data.
  const current = new URL(page.url());
  const generation = current.searchParams.get('generation');
  if (!generation) throw new Error('Comparison route has no exercise generation');
  const path = '/api/v1' + current.pathname.replace(/\/comparisons$/, '/runs');
  const rows: ListRunsResponse['items'] = [];
  const cursors = new Set<string>();
  let cursor: string | null = null;
  do {
    const response = await page.request.get(path, {
      headers: { 'X-Generation': generation }, params: cursor ? {cursor} : {},
    });
    expect(response.status()).toBe(200);
    const data: ListRunsResponse = await response.json();
    expect(data.generation).toBe(generation);
    rows.push(...data.items);
    cursor = data.next_cursor ?? null;
    if (cursor) {
      expect(cursors.has(cursor)).toBe(false);
      cursors.add(cursor);
    } else expect(rows).toHaveLength(data.total);
  } while (cursor);
  const choices = page.getByRole('region', {name:'Available projections'});
  const picker = page.getByRole('button',{name:/^Include runs/});
  await expect(picker).toHaveAttribute('aria-expanded','false');
  await expect(choices).toBeHidden();
  if(rows.length){
    await picker.click();
    await expect(choices).toBeVisible();
  }else{
    await expect(picker).toBeDisabled();
    await expect(page.getByText('Submit at least two runs before saving a comparison.')).toBeVisible();
  }
  const completed = rows.filter(row=>row.status==='succeeded'||row.status==='failed');
  await expect(choices.getByRole('checkbox')).toHaveCount(rows.length);
  await expect(choices.getByRole('checkbox',{disabled:false})).toHaveCount(completed.length);
  if(rows.length)await page.getByRole('button',{name:'Done',exact:true}).click();
  const save = page.getByRole('button',{name:'Save comparison'});
  const review = page.getByRole('link',{name:'Review simulation runs'});
  if (completed.length < 2 || !completed.some(row=>row.status==='succeeded')) {
    await expect(save).toBeDisabled();
    await expect(review).toBeVisible();
    await expect(review).toHaveAttribute('href',/\/runs\?generation=/);
  } else {
    await expect(save).toBeEnabled();
    await expect(review).toHaveCount(0);
    await expect(page.getByRole('link',{name:'All runs',exact:true})).toBeVisible();
  }
}

async function inspect(page:Page, name:string) {
  if(name==='overview') {
    await expect.poll(async()=> (await (await page.request.get('/api/v1/health')).json()).worker)
      .toBe('running');
    await expect(page.locator('app-service-map')).toContainText(/Running/i);
  }
  await expect(page.locator('main h1,main h2').first()).toBeVisible();
  await expect.soft(page.locator('main h1')).toHaveCount(1,{timeout:2000});
  await expect(page.locator('main app-problem-panel [role="alert"]')).toHaveCount(0);
  if(name==='information') await expect(page.locator('[data-information-seq]')).toBeVisible();
  await expect(page.locator('main app-load-status .loading')).toHaveCount(0);
  if(name==='analysis') await expect(page.getByRole('button',{name:'Refresh history'})).toBeEnabled();
  if(name==='admin-settings-scenarios') {
    await expect(page.locator('app-exercises .exercise-row').first()).toBeVisible();
    await expect(page.locator('.archives table')).toBeVisible();
  }
  if(name==='runs') await expect(page.locator('app-runs .run-row,app-runs .empty').first()).toBeVisible();
  if(name==='comparisons') await checkComparisonReadiness(page);
  if(name==='adversary') {
    await expect(page.locator('main .provenance')).toBeVisible();
  }
  if(name==='decisions') await expect(page.locator('app-decision-list app-load-status time')).toBeVisible();
  await page.evaluate(()=>window.scrollTo(0,0));
  await page.evaluate(() => document.fonts.ready.then(() => true));
  const styles=await page.evaluate(()=>{
    const visible=(selector:string)=>Array.from(document.querySelectorAll<HTMLElement>(selector))
      .filter(node=>node.getClientRects().length);
    const controls=visible('h1, h2, nav a, input, select, textarea, button, label, td, time, code');
    const actions=visible('button.primary:enabled, a.cta');
    const underlinedLinks=visible('a, a strong, .text-link')
      .filter(node=>getComputedStyle(node).textDecorationLine.includes('underline'))
      .map(node=>node.textContent?.trim().slice(0,60));
    return {
      underlinedLinks,
      fonts:[...new Set(controls.map(node=>getComputedStyle(node).fontFamily))],
      otherFills:actions.filter(node=>getComputedStyle(node).backgroundColor!=='rgb(24, 49, 72)')
        .map(node=>node.className),
    };
  });
  expect.soft(styles,name+' uses the sign-in typography and primary button colour')
    .toEqual({fonts:['"IBM Plex Sans"'],otherFills:[],underlinedLinks:[]});
  await expect(page.locator('.page > footer')).toHaveCount(0);
  await expect(page.locator('main h1, nav.areas').filter({hasText:/\bdemo(?:nstration)?s?\b/i})).toHaveCount(0);
  await expect(page.locator('app-exercise-shell .exercise-tabs')).toHaveCount(0);
  await expect(page.locator('app-exercise-status-bar')).toHaveCount(name==='picture' ? 1 : 0);
  await expect(page.locator('.status-strip')).toHaveCount(name==='picture' ? 1 : 0);
  await expect(page.locator('.page > header')).not.toContainText('SYNTHETIC DATA');
  if(name!=='sign-in') {
    await expect(page.locator('.topbar .crumbs, nav.areas select')).toHaveCount(0);
    await expect(page.locator('.topbar .profile-trigger')).toBeVisible();
    if(name==='exercises') {
      await expect(page.locator('.workspace-title')).toHaveText('Exercise library');
      await expect(page.locator('.current-exercise')).toContainText('North Hall garrison readiness');
      await expect(page.locator('.current-exercise .selected-exercise')).toHaveText('Selected');
      await expect(page.locator('.current-exercise')).toHaveCSS('border-top-color','rgb(223, 227, 232)');
      const banner=page.locator('.directory-heading');
      const filters=page.getByRole('search',{name:'Exercise filters'});
      await expect(banner.getByRole('link',{name:/Photo credits/})).toHaveAttribute('href','/exercise-photos/credits.txt');
      await expect(page.locator('.photo-note')).toHaveCount(0);
      const [header,toolbar]=await Promise.all([banner.boundingBox(),filters.boundingBox()]);
      expect(toolbar!.y).toBeGreaterThan(header!.y+header!.height);
      await expect(page.locator('.results-title h2')).toHaveCSS('content','none',{pseudo:'before'});
      await expect(page.locator('.catalogue-summary')).toHaveCSS('content','none',{pseudo:'after'});
    }
    await expect(page.locator('.page')).toHaveCSS('background-color','rgb(247, 248, 250)');
    await expect(page.locator('body')).toHaveCSS('background-color','rgb(247, 248, 250)');
    await expect(page.locator('.page > main')).toHaveCSS('background-color','rgba(0, 0, 0, 0)');
    await expect(page.locator('.topbar app-workspace-tools')).toBeVisible();
    await expect(page.locator('.page > header')).toHaveCSS('background-color','rgb(255, 255, 255)');
    await expect(page.locator('aside.side')).toHaveCSS('background-color','rgb(0, 24, 49)');
    await expect(page.locator('aside.side .skyline')).toHaveCount(0);
    await expect(page.locator('aside.side .brand img')).toBeVisible();
    await expect(page.locator('aside.side .navigation-list a app-icon').first()).toBeVisible();
    await expect(page.locator('nav.areas a[href="/account/password"]')).toHaveCount(0);
  }
  for (const [width,height] of viewports) {
    await page.setViewportSize({width,height});
    if(name==='overview' && width===360) {
      const runtime=page.locator('.details dl');
      const rows=await runtime.locator('div').evaluateAll(els=>els.map(el=>el.getBoundingClientRect().top));
      expect(new Set(rows).size).toBe(rows.length);
    }
    if(name==='exercises' && width===1366) {
      const card=page.locator('.exercise-row:only-child');
      const [preview,actions]=await Promise.all([card.locator('.exercise-identity').boundingBox(),card.locator('.card-controls').boundingBox()]);
      expect(actions!.x).toBeGreaterThanOrEqual(preview!.x+preview!.width-1);
    }
    const result = await page.evaluate(async () => {
      await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      const controls = Array.from(document.querySelectorAll<HTMLElement>(
        'main button, main a, main input:not([type=hidden]), main select, main textarea, main summary'));
      return {
        overflow:document.documentElement.scrollWidth - innerWidth,
        duplicates: Array.from(document.querySelectorAll('[id]'),node=>node.id)
          .filter((id,i,all)=>id && all.indexOf(id)!==i),
        clipped:controls.filter(node=>{
          const rect=node.getBoundingClientRect();
          if (!rect.width || !rect.height || node.closest('table, [role=grid], [inert]')) return false;
          if(node.closest('[hidden]') || node.matches('input[type=checkbox],input[type=radio],input[type=range]')) return false;
          return rect.width < 4 || rect.height < 4;
        }).map(node=>node.tagName+'.'+node.className)
      };
    });
    expect.soft(result,name+' at '+width+'px').toEqual({overflow:0,duplicates:[],clipped:[]});
    if ([360,1366].includes(width)) await captureScreen(page,name);
  }
  await page.setViewportSize({width:1366,height:800});
  const report=await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa']).analyze();
  expect.soft(report.violations.map(v=>[v.id,v.nodes.map(n=>n.target)]),name).toEqual([]);
}

for(const [actor, screens] of [
  ['north-planner', ['picture','unresolved','baselines','options','runs','comparisons','decisions','review','analysis','adversary','information']],
  ['manager',['/','/admin/users','/admin/settings','/admin/settings/scenarios']],
  ['auditor',['/admin/audit']],
] as const) {
  test('R5 · accessible responsive workspace · '+actor,async({page})=>{
    test.setTimeout(240_000);
    const errors:string[]=[];
    page.on('pageerror',error=>errors.push(error.message));
    page.on('console',message=>{if(message.type()==='error')errors.push(message.text().slice(0,160));});
    page.on('response',res=>{
      if (res.status() >= 400) errors.push(res.status()+' '+new URL(res.url()).pathname);
    });
    page.on('requestfailed',request=>{
      if (request.failure()?.errorText!=='net::ERR_ABORTED') errors.push(new URL(request.url()).pathname);
    });
    await page.goto('/login');
    if(actor==='north-planner') await inspect(page,'sign-in');
    await page.getByLabel('Username').fill(actor);
    await page.getByLabel('Password').fill(process.env['AIMI_E2E_SECRET']!);
    await page.getByRole('button',{name:'Sign in',exact:true}).click();
    await expect(page.locator('main h1').first()).toBeVisible();
    await expect(page).not.toHaveURL(/\/login/);
    if(actor==='north-planner'){
      await expect(page).toHaveURL('/dt/dashboard');
      await expect(page.locator('nav.areas a[aria-current=page]')).toHaveAttribute('href','/dt/dashboard');
      await expect(page.locator('app-exercise-dashboard .metrics li')).toHaveCount(4);
      await inspect(page,'dashboard');
      await openAssignedExercises(page);
      await expect(page.locator('.exercise-row')).toHaveCount(1);
      await inspect(page,'exercises');
      await page.getByRole('link',{name:'Open picture',exact:true}).click();
      await expect(page.locator('.picture-table tbody tr')).toHaveCount(10);
    }else{
      await expectPlatformDashboard(page,actor);
      await inspect(page,actor+'-dashboard');
    }
    for(const path of screens) {
      if(path.startsWith('/')) await page.goto(path);
      else if(path!=='picture') {
        await page.locator('nav.areas a[href*="/'+path+'?"]').click();
      }
      await expect(page).toHaveURL(new RegExp('/'+path.replace(/^\//,'')+'([?]|$)'));
      await inspect(page,path==='/'?'overview':path.replace(/^\//,'').replaceAll('/','-'));
      if (path==='picture') {
        const changes=page.locator('app-area-changes');
        await changes.locator('summary').press('Enter');
        await expect(changes.getByRole('status')).toContainText(/No area changes|of \d+ area changes/);
        await captureScreen(page,'area-changes');
        await changes.locator('summary').press('Enter');
        await page.setViewportSize({width:360,height:800});
        await page.getByRole('button',{name:/Show exercise controls/}).click();
        await expect(page.locator('app-feed-control')).toBeVisible();
        await page.getByRole('button',{name:/Hide exercise controls/}).click();
        await expect(page.locator('app-feed-control')).not.toBeVisible();
        await page.setViewportSize({width:1366,height:768});
      }
    }
    if(actor==='manager'){
      await page.goto('/admin/settings/demo');
      await expect(page).toHaveURL('/admin/settings/scenarios');
      await expect(page.locator('app-exercises .exercise-row').first()).toBeVisible();
      await expect(page.locator('nav.areas a[aria-current=page]')).toHaveText('Scenario management');
    }
    expect(errors).toEqual([]);
  });
}
