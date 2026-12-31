import { test, expect } from '@playwright/test';
import { AxeBuilder } from '@axe-core/playwright';
import { button, link } from './planning-driver';
import { captureScreen } from './screen-capture';
import { openAssignedExercises } from './landing';

test.skip(!!process.env['AIMI_BASE_URL'] || process.env['AIMI_E2E_COLLECTION']!=='1',
  'Use the isolated collection and its read-only account.');
test.use({trace:'off',screenshot:'off',video:'off',reducedMotion:'reduce'});

const viewports=[
  [1920,1080],[1536,864],[1366,768],[1280,720],[1024,768],[768,1024],
  [1024,576],[853,480],[640,360],[360,800],[320,684]
] as const;

test('A numbered scene pin can be found by its visible name and operated by keyboard',async({page})=>{
  test.setTimeout(100_000);
  await page.goto('/login');
  await page.getByLabel('Username').fill('story-viewer');
  await page.getByLabel('Password').fill(process.env['AIMI_E2E_SECRET']!);
  await button(page,'Sign in').click();
  await openAssignedExercises(page);
  await expect(page.locator('.exercise-row')).toHaveCount(15);
  const exercise=page.locator('[data-exercise="EX-TRAIL-01"]');
  await button(exercise,'How to run').click();
  await expect(exercise.locator('.instructions')).toContainText('Inspect completed projections');
  await expect(exercise.locator('.instructions')).not.toContainText('After approval, choose Start');
  await button(exercise,'Close guide').click();
  await expect(button(exercise,'How to run')).toBeFocused();
  await link(exercise,'Explore in 3D').click();
  const scene=page.locator('app-exercise-scene[data-area="TRAIL"]');
  await expect(scene).toHaveAttribute('data-state','ready',{timeout:30_000});
  await expect(scene.locator('.pin')).toHaveCount(6);
  for(const pin of await scene.locator('.pin').all()){
    const number=(await pin.innerText()).trim();
    expect(number).toMatch(/^[1-6]$/);
    await expect(pin).toHaveAccessibleName(new RegExp('^'+number+' .*TRAIL-0'+number+' '));
  }
  const truck=scene.getByRole('button',{name:/^5 .*TRAIL-05 /});
  await truck.press('Enter');
  await expect(truck).toHaveAttribute('aria-pressed','true');
  await truck.hover();
  await expect(scene.locator('.caption')).toContainText('Army workshop truck');
  const report=await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa']).analyze();
  expect(report.violations.map(v=>[v.id,v.nodes.map(n=>n.target)])).toEqual([]);
});

test('Depot opens the globe from the populated scene and recovers from an empty area',async({page})=>{
  test.setTimeout(100_000);
  await page.goto('/login');
  await page.getByLabel('Username').fill('story-viewer');
  await page.getByLabel('Password').fill(process.env['AIMI_E2E_SECRET']!);
  await button(page,'Sign in').click();
  await openAssignedExercises(page);
  await link(page.locator('[data-exercise="EX-DEPOT-01"]'),'Explore in 3D').click();
  const area=page.locator('app-geography');
  const scene=area.locator('app-exercise-scene[data-area="DEPOT"]');
  const pin=scene.locator('.pin[data-key="DEPOT-05"]');
  await expect(pin).toBeVisible({timeout:30_000});
  await pin.press('Enter');
  await expect(page).toHaveURL(/[?&]selected=/);
  const address=page.url();
  await button(scene,'India globe').click();
  await button(scene,'Show 7 fictional camps').click();
  await button(scene,'Open Chennai fictional camp').click();
  await expect(scene.locator('.street-caption')).toContainText('Army motor pool');
  await captureScreen(page,'depot-globe',scene);
  await button(scene,'Exercise scene').click();
  await expect(pin).toHaveAttribute('aria-pressed','true',{timeout:30_000});
  await expect(page).toHaveURL(address);
  await area.locator('.areas button').filter({hasText:'Unspecified'}).click();
  const empty=area.locator('app-area-relief .empty');
  await expect(empty).toContainText('No records in Unspecified');
  await expect(area.locator('.marker')).toHaveCount(0);
  await captureScreen(page,'depot-empty',area.locator('app-area-relief'));
  await empty.getByRole('button',{name:/^View /}).click();
  await expect(pin).toBeVisible({timeout:30_000});
  await expect(area.locator('.areas button[aria-pressed=true]')).not.toContainText('Unspecified');
});

test('Directory, open instructions and all ten areas reflow and support keyboard inspection',async({page})=>{
  test.setTimeout(300_000);
  const errors:string[]=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto('/login');
  await page.getByLabel('Username').fill('collection-planner');
  await page.getByLabel('Password').fill(process.env['AIMI_E2E_SECRET']!);
  await button(page,'Sign in').click();
  await openAssignedExercises(page);
  const rows=page.locator('.exercise-row');
  await expect(rows).toHaveCount(10);
  const directory=page.url();

  async function inspect(name:string){
    for(const [width,height] of viewports){
      await page.setViewportSize({width,height});
      const layout=await page.evaluate(async()=>{
        await new Promise<void>(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done())));
        const controls=document.querySelectorAll<HTMLElement>(
          'main button, main a, main input:not([type=hidden]), main select, main textarea, main summary');
        return {
          overflow:document.documentElement.scrollWidth-innerWidth,
          duplicates:Array.from(document.querySelectorAll('[id]'),el=>el.id)
            .filter((id,index,all)=>id && all.indexOf(id)!==index),
          collapsed:Array.from(controls).filter(el=>{
            if(el.closest('[hidden], [inert]') || el.matches('input[type=checkbox],input[type=radio],input[type=range]'))return false;
            const rect=el.getBoundingClientRect();
            return rect.width>0 && rect.height>0 && (rect.width<4 || rect.height<4);
          }).map(el=>el.tagName+'.'+el.className)
        };
      });
      expect.soft(layout,name+' at '+width+' by '+height).toEqual({overflow:0,duplicates:[],collapsed:[]});
    }
    await page.setViewportSize({width:1366,height:768});
    const report=await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa']).analyze();
    expect.soft(report.violations.map(v=>[v.id,v.nodes.map(n=>n.target)]),name).toEqual([]);
  }

  await inspect('Directory');
  for(const code of ['TRAIL','BRIDGE','LIFT','RUNWAY','REEF','DOCK','DEPOT','FLOOD','FIRE','ISLAND']){
    if(page.url()!==directory)await page.goto(directory);
    await expect(rows).toHaveCount(10);
    const row=page.locator('[data-exercise="EX-'+code+'-01"]');
    const trigger=button(row,'How to run');
    await trigger.scrollIntoViewIfNeeded();
    const positions=()=>rows.evaluateAll(cards=>cards.map(node=>{
      const card=node as HTMLElement;
      return [card.offsetLeft,card.offsetTop,card.offsetHeight,card.offsetWidth];
    }));
    const before=await positions();
    const target=new URL(await link(row,'Explore in 3D').evaluate(el=>(el as HTMLAnchorElement).href));
    await trigger.press('Enter');
    await expect(row.getByRole('dialog')).toBeVisible();
    expect(await positions()).toEqual(before);
    await expect(row.locator('.instructions')).toContainText('Monte Carlo');
    const links=await row.locator('.instructions a').evaluateAll(nodes=>nodes.map(el=>(el as HTMLAnchorElement).href));
    expect(links.length).toBeGreaterThanOrEqual(8);
    expect(target.searchParams.get('generation')).toBeTruthy();
    for(const url of links){
      const step=new URL(url);
      expect(step.origin).toBe(new URL(directory).origin);
      expect(step.pathname.split('/').slice(0,4)).toEqual(target.pathname.split('/').slice(0,4));
      expect(step.searchParams.get('generation')).toBe(target.searchParams.get('generation'));
    }
    if(code==='TRAIL')await inspect('Instructions');
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
    await expect(row.locator('.instructions')).toHaveCount(0);
    expect(await positions()).toEqual(before);
    await link(row,'Explore in 3D').click();
    const scene=page.locator('app-exercise-scene[data-area="'+code+'"]');
    await expect(scene).toHaveAttribute('data-state','ready',{timeout:30_000});
    const canvas=scene.locator('canvas');
    await canvas.press('ArrowRight');
    await canvas.press('Home');
    await expect(scene.locator('.pin')).toHaveCount(6);
    await scene.locator('.pin').first().press('Enter');
    await expect(scene.locator('.position')).toBeVisible();
    await inspect(code);
  }
  expect(errors).toEqual([]);
});

test('Card and list layouts keep every assignment, scoped link, filter and guide accessible',async({page})=>{
  test.setTimeout(90_000);
  await page.goto('/login');
  await page.getByLabel('Username').fill('collection-planner');
  await page.getByLabel('Password').fill(process.env['AIMI_E2E_SECRET']!);
  await button(page,'Sign in').click();
  await openAssignedExercises(page);
  const cards=page.locator('.directory-cards .exercise-row');
  await expect(cards).toHaveCount(10);
  const heading=page.getByRole('heading',{level:2,name:'Assigned exercises'});
  const count=page.locator('.catalogue-summary').getByRole('status');
  await expect(heading).toBeVisible();
  await expect(cards.getByRole('heading',{level:3})).toHaveCount(10);
  const snapshot=()=>cards.evaluateAll(nodes=>nodes.map(node=>({
    code:node.getAttribute('data-exercise'), selected:node.matches('.current-exercise'),
    targets:Array.from(node.querySelectorAll('a'),link=>link.href),
  })));
  const initial=await snapshot();
  const layout=page.getByRole('group',{name:'Exercise layout'});
  for(const mode of ['List','Cards']){
    const choice=button(layout,mode);
    await choice.press('Enter');
    await expect(choice).toHaveAttribute('aria-pressed','true');
    await expect(layout.locator('[aria-pressed=true]')).toHaveCount(1);
    expect(await snapshot()).toEqual(initial);
    for(const [width,height] of [...viewports,[390,844] as const]){
      await page.setViewportSize({width,height});
      await page.evaluate(async()=>{
        await document.fonts.ready;
        await new Promise<void>(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done())));
      });
      const metrics=await cards.evaluateAll(nodes=>({
        columns:new Set(nodes.map(el=>el.getBoundingClientRect().left)).size,
        tallest:Math.max(...nodes.map(el=>el.getBoundingClientRect().height)),
        overflow:document.documentElement.scrollWidth-innerWidth,
        clipped:nodes.filter(node=>[node,...node.querySelectorAll('.card-heading,.card-meta,.brief,h3,.limits > span,.attention,.exercise-facts,.actions,a,button')]
          .some(el=>el.clientWidth && el.scrollWidth>el.clientWidth+1)).map(node=>node.getAttribute('data-exercise')),
        obscuredTitles:nodes.filter(node=>{
          const picture=node.querySelector('.exercise-identity')!.getBoundingClientRect();
          const title=node.querySelector('h3')!.getBoundingClientRect();
          return title.left<picture.right && title.top<picture.bottom;
        }).map(node=>node.getAttribute('data-exercise')),
        overlaps:nodes.filter(node=>{
          const regions=Array.from(node.querySelectorAll('.manage,.card-heading,.brief,.attention,.exercise-details,.exercise-facts,.card-controls'),
            el=>el.getBoundingClientRect()).filter(box=>box.width>0 && box.height>0);
          return regions.some((box,i)=>regions.slice(i+1).some(next=>
            box.left<next.right && next.left<box.right && box.top<next.bottom && next.top<box.bottom));
        }).map(node=>node.getAttribute('data-exercise')),
      }));
      const clear=button(page,'Clear filters');
      const clearance=await clear.evaluate(el=>{
        const bounds=el.getBoundingClientRect();
        return [...el.closest('.catalogue-filters')!.querySelectorAll('input,select')].map(field=>{
          const box=field.getBoundingClientRect();
          return Math.max(bounds.left-box.right,bounds.top-box.bottom);
        });
      });
      expect(Math.min(...clearance),'Clear filters is separate from each input at '+width).toBeGreaterThanOrEqual(6);
      expect(metrics.overflow).toBe(0);
      expect(metrics.clipped).toEqual([]);
      expect(metrics.obscuredTitles,`${mode} at ${width} × ${height}`).toEqual([]);
      expect(metrics.overlaps,`${mode} at ${width} × ${height}`).toEqual([]);
      if(mode==='List'||width<=480)expect(metrics.columns).toBe(1);
      if(mode==='List' && width===1536)expect(metrics.tallest).toBeLessThan(145);
      if(mode==='List' && width===390)expect(metrics.tallest).toBeLessThan(275);
      if(mode==='Cards' && width>=1366)expect(metrics.columns).toBeGreaterThanOrEqual(3);
      if(mode==='Cards' && metrics.columns>1){
        const offsets=await cards.evaluateAll(nodes=>{
          const rows=new Map<number,{details:number,actions:number}>();
          const differences:number[]=[];
          for(const card of nodes){
            const controls=card.querySelector('.card-controls a.cta');
            if(!controls)continue;
            const y=card.getBoundingClientRect().top;
            const details=card.querySelector('.exercise-details')!.getBoundingClientRect().top;
            const actions=controls.getBoundingClientRect().top;
            const first=rows.get(y);
            if(first)differences.push(Math.abs(details-first.details),Math.abs(actions-first.actions));
            else rows.set(y,{details,actions});
          }
          return differences;
        });
        expect(Math.max(0,...offsets),'Details and actions align within each row at '+width).toBeLessThanOrEqual(1);
      }
      if(width===1536||width===390)await captureScreen(page,'library-'+mode.toLowerCase());
    }
    await button(cards.first(),'How to run').press('Enter');
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(button(cards.first(),'How to run')).toBeFocused();
    const report=await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa']).analyze();
    expect(report.violations.map(v=>[v.id,v.nodes.map(n=>n.target)])).toEqual([]);
  }
  const domain=page.getByRole('combobox',{name:'Domain',exact:true});
  await domain.selectOption('air');
  await expect(cards).toHaveCount(2);
  await expect(heading).toBeVisible();
  await expect(count).toHaveText('Showing 2 of 10 exercises');
  const filtered=await snapshot();
  await button(layout,'List').click();
  await expect(domain).toHaveValue('air');
  expect(await snapshot()).toEqual(filtered);
  await button(page,'Clear filters').click();
  await expect(cards).toHaveCount(10);
  await expect(count).toHaveText('Showing 10 of 10 exercises');
  await expect(button(layout,'List')).toHaveAttribute('aria-pressed','true');
  expect(await snapshot()).toEqual(initial);
});

test('All ten dashboard assignments, pages, filters and report links',async({page})=>{
  test.setTimeout(90000);
  const failures:string[]=[];
  page.on('pageerror',e=>failures.push(e.message));
  page.on('response',r=>{if(r.status()>=400)failures.push(r.status()+' '+new URL(r.url()).pathname)});
  await page.goto('/login');
  await page.getByLabel('Username').fill('collection-planner');
  await page.getByLabel('Password').fill(process.env['AIMI_E2E_SECRET']!);
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await openAssignedExercises(page);
  const entries=page.locator('.exercise-row');
  await expect(entries).toHaveCount(10);
  const directory=await entries.evaluateAll(nodes=>nodes.map(node=>({
    code:node.getAttribute('data-exercise'),
    domain:node.querySelector('.domain-tag')?.getAttribute('data-domain'),
    href:(node.querySelector('a[href*="/twin?"]') as HTMLAnchorElement).href,
    picture:(node.querySelector('a[href*="/picture?"]') as HTMLAnchorElement).href
  })));
  await page.getByRole('link',{name:'Dashboard',exact:true}).click();
  const dash=page.locator('app-exercise-dashboard');
  const rows=dash.locator('li.activity-row');
  await expect(dash.locator('.metrics .all strong')).toHaveText('10');
  await expect(rows).toHaveCount(5);
  const seen=new Set<string>();
  const readClocks=()=>rows.locator('time').evaluateAll(times=>
    times.map(t=>Date.parse(t.getAttribute('datetime')!)));
  const clocks:number[]=[];
  for(let i=0;i<2;i++){
    await expect(dash.locator('.paging span')).toHaveText(i===0?/^1\u20135 of 10$/:/^6\u201310 of 10$/);
    await expect(rows).toHaveCount(5);
    clocks.push(...await readClocks());
    for(const row of await rows.all()){
      const dest=await row.locator('.identity a').evaluate((el:HTMLAnchorElement)=>el.href);
      const entry=directory.find(d=>d.href===dest)!;
      expect(entry).toBeDefined();
      expect(seen.has(dest)).toBe(false);
      seen.add(dest);
      await expect(row).toContainText(entry.code!);
      expect(await row.locator('.reports a').evaluate((el:HTMLAnchorElement)=>el.href)).toBe(entry.picture);
      await row.locator('img').scrollIntoViewIfNeeded();
      await row.locator('img').evaluate((el:HTMLImageElement)=>el.decode());
    }
    if(i===0)await dash.getByRole('button',{name:'Next',exact:true}).click();
  }
  expect(seen.size).toBe(10);
  expect(clocks).toHaveLength(10);
  expect(clocks.every(Number.isFinite)).toBe(true);
  await expect(dash.getByRole('button',{name:'Next',exact:true})).toBeDisabled();
  await dash.getByRole('button',{name:'Previous',exact:true}).click();
  await expect(dash.locator('.paging span')).toHaveText(/^1\u20135 of 10$/);
  for(const group of new Set(directory.map(d=>d.domain))){
    expect(group).toBeTruthy();
    const button=dash.locator('button.domain').filter({hasText:new RegExp('^'+group,'i')});
    await button.press('Enter');
    const filtered=directory.filter(d=>d.domain===group);
    await expect(rows).toHaveCount(filtered.length);
    for(const item of filtered)await expect(rows.filter({hasText:item.code!})).toHaveCount(1);
    await button.press('Enter');
    await expect(rows).toHaveCount(5);
  }
  await expect(rows).toHaveCount(5);
  const status=dash.getByRole('combobox',{name:'Filter by status'});
  await status.selectOption('running');
  await expect(rows).toHaveCount(0);
  await dash.locator('.metrics .all').click();
  await expect(status).toHaveValue('running');
  await expect(rows).toHaveCount(0);
  await status.selectOption('all');
  await expect(rows).toHaveCount(5);
  const search=dash.getByRole('searchbox',{name:'Search exercises'});
  const domain=dash.getByRole('combobox',{name:'Filter by domain'});
  const sort=dash.getByRole('combobox',{name:'Sort exercises'});
  await expect(dash.locator('.ring strong')).toHaveText('10');
  await expect(dash.getByRole('button',{name:/^[23]D$/})).toHaveCount(0);
  const slices=dash.locator('.ring .surface');
  const sides=dash.locator('.ring path[fill="url(#domain-side)"]');
  await expect(slices).toHaveCount(new Set(directory.map(d=>d.domain)).size);
  await expect(sides).toHaveCount(await slices.count());
  expect(await sides.evaluateAll(paths=>paths.every(p=>!!p.getAttribute('d')?.trim()))).toBe(true);
  expect(await slices.evaluateAll(paths=>paths.reduce((sum,p)=>sum+Number(p.getAttribute('data-count')),0))).toBe(10);
  await expect(dash.locator('.ring')).toHaveCSS('background-image','none');
  await expect(slices.first()).toBeVisible();
  await expect(dash.locator('.ring strong')).toHaveText('10');
  await expect(dash.locator('.health')).toContainText('10 of 10');
  await dash.getByRole('button',{name:'Next',exact:true}).click();
  // The first page's label can still be visible until the Next click renders.
  // Confirm the transition, then check both pages against all ten exercise times.
  await expect(dash.locator('.paging span')).toHaveText(/^6\u201310 of 10$/);
  await sort.selectOption('clock');
  await expect(dash.locator('.paging span')).toHaveText(/^1\u20135 of 10$/);
  const latest=[...clocks].sort((a,b)=>b-a);
  await expect.poll(readClocks).toEqual(latest.slice(0,5));
  await dash.getByRole('button',{name:'Next',exact:true}).click();
  await expect(dash.locator('.paging span')).toHaveText(/^6\u201310 of 10$/);
  await expect.poll(readClocks).toEqual(latest.slice(5));
  await sort.selectOption('name');
  await expect(dash.locator('.paging span')).toHaveText(/^1\u20135 of 10$/);
  await expect(rows.first()).toContainText('Alder pump readiness');
  await domain.selectOption('air');
  const air=dash.locator('button.domain').filter({hasText:'Air'});
  await expect(air).toHaveAttribute('aria-pressed','true');
  await expect(rows).toHaveCount(2);
  await search.fill('  EX_lift aircrew  ');
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('EX-LIFT-01');
  await status.selectOption('open');
  await expect(rows).toHaveCount(1);
  await dash.getByRole('button',{name:'Refresh',exact:true}).click();
  await expect(dash.getByRole('button',{name:'Refresh',exact:true})).toBeEnabled();
  await expect(rows).toHaveCount(1);
  await expect(domain).toHaveValue('air');
  await dash.locator('button.domain').filter({hasText:'Land'}).press('Enter');
  await expect(domain).toHaveValue('land');
  await expect(rows).toHaveCount(0);
  await expect(dash.getByRole('heading',{name:'No matching exercises'})).toBeVisible();
  await expect(dash.locator('.metrics .all strong')).toHaveText('10');
  await dash.getByRole('button',{name:'Clear filter'}).click();
  await expect(domain).toHaveValue('');
  await expect(status).toHaveValue('all');
  await expect(search).toHaveValue('');
  await expect(rows).toHaveCount(5);
  await sort.selectOption('priority');
  for (const [width,height] of [[1440,900],[390,844],...viewports]){
    await page.setViewportSize({width,height});
    await expect(dash.locator('h1')).toBeVisible();
    expect.soft(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),'Overflow at '+width).toEqual(0);
    if(width===1440||width===390){
      await captureScreen(page,'ten-exercise-dashboard');
      const report=await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa']).analyze();
      expect.soft(report.violations.map(v=>[v.id,v.nodes.map(n=>n.target)])).toEqual([]);
    }
  }
  expect(failures).toEqual([]);
});
