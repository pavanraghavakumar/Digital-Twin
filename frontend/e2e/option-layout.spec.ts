import { AxeBuilder } from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { button, fits, link, prepare } from './planning-driver';

test.skip(!!process.env['AIMI_BASE_URL'],'Requires disposable plans and a real worker.');
test.use({trace:'off',screenshot:'off',video:'off'});

test('Saved options stay together with differing amounts of evidence',async({page})=>{
  test.setTimeout(180_000);
  const {fast,ready,url,get,comparison}=await prepare(page);
  await page.goto(url('/decisions'));
  const recent=page.getByRole('link',{name:'Frozen choices',exact:true});
  await expect(recent).toHaveAttribute('href',comparison);
  await recent.locator('.projections').click();
  await expect(page).toHaveURL(comparison);
  await page.goto(url('/options')+'&baseline='+ready.id);
  const panel=page.locator('app-option-list .saved-options');
  const cards=panel.locator('app-option-card');
  await expect(cards).toHaveCount(3);
  const totals=page.locator('app-option-list app-plan-totals');
  await expect(totals.locator('dt')).toHaveText(['Candidate plans','Generated plans','Revised plans','Dismissed plans']);
  await expect(totals.locator('a,button,[tabindex]')).toHaveCount(0);
  await expect(page.locator('app-option-list .saved .scale')).toContainText('Timeline scale');
  const option=cards.filter({has:link(page,'Inspect Fast')});
  const open=button(option,'Details for Fast v1');
  const source=await get('/options/'+fast.option_id);
  const details=option.locator('.breakdown');
  const result=link(option,'View results for Fast v1');
  const repeat=link(option,'Run again for Fast v1');
  const resultUrl=url('/runs/'+fast.id);
  const submissions:string[]=[];
  page.on('request',request=>{
    if(request.method()==='POST' && /\/runs(?:\/[^/]+\/repeat)?$/.test(request.url()))submissions.push(request.url());
  });
  await expect(result).toHaveAttribute('href',resultUrl);
  await expect(result).toHaveClass(/\bcta\b/);
  await expect(repeat).toHaveAttribute('href',resultUrl+'&repeat=1');
  await expect(link(option,'Evaluate Fast v1')).toHaveCount(0);
  await expect(option).toContainText('Run complete');
  await expect(option).toContainText('Objective met');
  const generator=page.locator('app-option-generator');
  await expect(button(generator,'Regenerate options')).toBeVisible();
  await expect(button(generator,'Generate options')).toHaveCount(0);
  const checkLayout=async()=>{
    await fits(page);
    // Each plan takes the full row. A long explanation must not reserve
    // unused space below a separate, shorter plan.
    const boxes=await cards.evaluateAll(els=>els.map(el=>{
      const {top,bottom,width}=el.getBoundingClientRect();
      return {top,bottom,unused:el.parentElement!.clientWidth-width,overflow:el.scrollWidth-el.clientWidth};
    }));
    expect(boxes).toHaveLength(3);
    for(const [i,box] of boxes.entries()){
      expect(Math.abs(box.unused)).toBeLessThan(2);
      expect(box.overflow).toBeLessThan(2);
      if(i)expect(Math.abs(box.top-boxes[i-1]!.bottom)).toBeLessThan(2);
    }
  };
  await expect(open).toHaveAttribute('aria-expanded','false');
  await expect(option).toContainText('Projected');
  await expect(details).toHaveCount(0);
  await checkLayout();
  await open.press('Enter');
  await expect(open).toHaveAttribute('aria-expanded','true');
  await expect(details.locator('.task-sequence p')).toHaveCount(source.head.plan.length);
  await expect(details).toContainText(source.head.rationale.reason);
  await expect(details).toContainText(source.head.evidence.baseline_sha256);
  await expect(link(details,'Frozen baseline')).toHaveAttribute('href',new RegExp('baseline='+ready.id));
  const current=button(panel,'Details for Current plan v1');
  await current.press('Space');
  await expect(panel.locator('.breakdown')).toHaveCount(2);
  await checkLayout();
  const scan=await new AxeBuilder({page}).include('.saved-options')
    .withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa']).analyze();
  expect(scan.violations.map(v=>[v.id,v.nodes.map(n=>n.target)])).toEqual([]);
  for(const width of [1024,768,390,320]){
    await page.setViewportSize({width,height:830});
    await checkLayout();
  }
  await current.click();
  await expect(details).toBeVisible();
  await open.click();
  await expect(panel.locator('.breakdown')).toHaveCount(0);
  await checkLayout();
  await repeat.click();
  const review=page.locator('app-run-result');
  await expect(review).toContainText('Repeat this plan?');
  await expect(review).toContainText(ready.name);
  await expect(button(review,'Run again')).toBeEnabled();
  await link(review,'Cancel').click();
  await expect(page).toHaveURL(resultUrl);
  await expect(review).not.toContainText('Repeat this plan?');
  await page.goto(url('/options')+'&baseline='+ready.id);
  await link(option,'Inspect Fast').click();
  const inspect=page.locator('app-option-editor');
  await expect(link(inspect,'View results for Fast v1')).toHaveAttribute('href',resultUrl);
  await expect(link(inspect,'Evaluate Fast v1')).toHaveCount(0);
  await expect(button(inspect,'Save new version')).toBeDisabled();
  await link(inspect,'Change run settings').click();
  const setup=page.locator('app-run-setup');
  await expect(setup.locator('select').nth(0)).toHaveValue(fast.option_id);
  await expect(setup.locator('select').nth(1)).toHaveValue(fast.option_version_id);
  await expect(setup.locator('[formcontrolname="baseline_id"]')).toHaveValue(ready.id);
  expect(submissions).toEqual([]);
});
