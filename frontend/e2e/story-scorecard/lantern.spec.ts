import { expect, test } from '@playwright/test';
import { btn, dialog, disableGraphics, exit, launch, seek, start, step, trigger } from '../lantern/actions';

test.skip(!!process.env['AIMI_BASE_URL'],'Use only a local disposable exercise and synthetic users.');
test.use({trace:'off',screenshot:'off',video:'off',actionTimeout:10_000});

test('Geography · skip, uncovered seek, complete A then B, replay and leave the original selection intact',async({page})=>{
  const verify=await start(page,'Geography');
  const search=page.getByRole('searchbox',{name:'Find a person, place or item'});
  await search.fill('LANTERN-STAGE');
  const item=page.getByRole('group',{name:'Linked area records'}).getByRole('button',{name:/LANTERN-STAGE/});
  await item.click();
  const origin=page.url();
  await launch(page);await exit(page,'Skip');
  await expect(item).toHaveAttribute('aria-pressed','true');
  const player=await launch(page);
  await btn(player,'Story B').click();
  await seek(player,45);
  await expect(player.locator('.deadline')).toContainText('Projected · Missed, 1 of 2 arrived.');
  await expect(btn(player,'Story B')).toContainText('0 / 45');
  await expect(btn(player,'Compare endings')).toBeDisabled();
  await step(player,'A');
  await expect(btn(player,'Compare endings')).toBeDisabled();
  await btn(player,'Reset').press('Enter');
  await expect(btn(player,'Story A')).toContainText('Viewed');
  await step(player,'B');
  await btn(player,'Compare endings').press('Enter');
  const score=player.locator('app-story-scorecard');
  await expect(score).toContainText('Story A reached the deadline with both teams. Story B reached it with one. Difference of one point.');
  await expect(score).toContainText('Story A · 2/2 · Met');
  await expect(score).toContainText('Story B · 1/2 · Missed');
  await expect(score).toContainText('Incomplete at minute 45');
  await expect(player.locator('.paired svg')).toHaveCount(2);
  const maps=await player.locator('.paired svg').evaluateAll(els=>els.map(e=>[e.getAttribute('viewBox'),e.getBoundingClientRect().width]));
  expect(maps[0]).toEqual(maps[1]);
  await btn(player,'Replay A').click();
  await expect(player.getByRole('slider')).toHaveValue('0');
  await expect(btn(player,'Compare endings')).toBeEnabled();
  await exit(page,'Back');
  await expect(search).toHaveValue('LANTERN-STAGE');
  await expect(item).toHaveAttribute('aria-pressed','true');
  expect(page.url()).toBe(origin);
  await launch(page);await exit(page,'Skip');verify();
});

test('Review · B then changed A in keyboard-only reduced motion without WebGL yields a tie, original remains intact',async({page})=>{
  await disableGraphics(page);
  const verify=await start(page,'Review');
  const previous=page.getByRole('slider',{name:'Evidence time'});
  await previous.press('Home');
  const cursor=await previous.inputValue(),url=page.url();
  const player=await launch(page);
  await expect(player.getByRole('img',{name:'Lantern Basin, north up, at minute 0.0'})).toBeVisible();
  const savedRuns=player.getByText('Saved runs',{exact:true});
  const runA=player.locator('.runs dd').first(),runB=player.locator('.runs dd').last();
  await expect(runA).toBeHidden();
  await savedRuns.press('Enter');
  await expect(player.locator('.runs dt')).toHaveText(['Story A','Story B']);
  await expect(runA).toBeVisible();
  const originalRun=await runA.innerText(),otherRun=await runB.innerText();
  expect(originalRun).not.toBe(otherRun);
  await savedRuns.press('Enter');
  await expect(runA).toBeHidden();
  await player.getByText('Saved schedule variant',{exact:true}).press('Enter');
  await btn(player,'Load changed A').press('Enter');
  // The original buttons can still be visible during the initiating key event.
  await expect(player.getByText(/^Changed A · Saved schedule variant$/)).toBeVisible();
  await expect(btn(player,'Story A')).toBeVisible();
  await savedRuns.press('Enter');
  await expect(runA).toBeVisible();
  await expect(runA).not.toHaveText(originalRun);
  await expect(runB).toHaveText(otherRun);
  await savedRuns.press('Enter');
  await expect(btn(player,'Story B')).toBeEnabled();
  await btn(player,'Story B').press('Enter');
  await expect(player.getByLabel('Reduced motion')).toBeChecked();
  await expect(btn(player,'Retry 3D')).toBeVisible();
  await step(player,'B');
  await btn(player,'Story A').press('Enter');
  await seek(player,40);
  await expect(player.locator('.deadline')).toContainText('Projected · Missed, 1 of 2 arrived.');
  await expect(player.locator('.timeline')).not.toContainText('41');
  await seek(player,41);
  await expect(player.locator('.timeline')).toContainText('Late arrival at minute 41');
  await expect(player.locator('.deadline')).toContainText('Projected · Missed, 1 of 2 arrived.');
  await expect(btn(player,'Compare endings')).toBeDisabled();
  await step(player,'A');await btn(player,'Compare endings').press('Enter');
  await expect(player.getByRole('heading',{name:'Tie',exact:true})).toBeVisible();
  await expect(player.locator('app-story-scorecard')).toContainText('Late · completed at minute 41');
  await expect(player.locator('.paired')).toContainText('Vale · In transit');
  await expect(player.locator('.paired')).toContainText('Vale · Glass Yard');
  await player.getByText('Saved schedule variant',{exact:true}).press('Enter');
  await btn(player,'Restore original pair').press('Enter');
  await expect(player.getByText(/^Changed A · Saved schedule variant$/)).toHaveCount(0);
  await expect(btn(player,'Story A')).toBeVisible();
  await savedRuns.press('Enter');
  await expect(runA).toBeVisible();
  await expect(runA).toHaveText(originalRun);
  await expect(runB).toHaveText(otherRun);
  await expect(btn(player,'Compare endings')).toBeDisabled();
  await btn(player,'Story A').press('Enter');await seek(player,40);
  await expect(player.locator('.deadline')).toContainText('Projected · Met, 2 of 2 arrived.');
  await exit(page,'Back');
  await expect(previous).toHaveValue(cursor);expect(page.url()).toBe(url);verify();
});

test('Missing scope and malformed local evidence never enable the chapter or substitute a score',async({page})=>{
  const verify=await start(page,'Geography','yard-viewer');
  await expect(btn(page,'Yard tour · Scripted')).toBeVisible();
  await expect(trigger(page)).toHaveCount(0);verify();
});

test('Altered scene digest, repeated errors and independent retry keep the score hidden and restore focus',async({page})=>{
  const verify=await start(page,'Geography');
  const boards='**/lantern-basin/storyboard?*';
  await page.route(boards,async route=>{
    const response=await route.fetch();
    expect(response.ok()).toBe(true);
    const board=await response.json();
    expect(typeof board.script_json).toBe('string');
    await route.fulfill({response,json:{...board,script_json:board.script_json+' '}});
  });
  try {
    for(const action of [trigger(page),btn(dialog(page),'Retry')]){
      const [reply]=await Promise.all([page.waitForResponse(boards),action.click()]);
      expect(reply.ok()).toBe(true);
      await expect(dialog(page).getByRole('alert')).toContainText('could not be verified');
      await expect(dialog(page).locator('app-story-scorecard,canvas,.deadline')).toHaveCount(0);
    }
    await exit(page,'Skip');
  } finally {
    // Each load requests A and B in parallel. Rejecting one digest can cancel
    // its sibling in the UI while the intercept still has a fetch in flight.
    await page.unrouteAll({behavior:'wait'});
  }
  verify();
});

test('A conflicting deadline is withheld and a revoked session immediately removes the verified comparison',async({page})=>{
  await disableGraphics(page);
  const verify=await start(page,'Geography');
  const player=await launch(page);
  await step(player,'B');await step(player,'A');
  await page.route('**/lantern-basin/endings?*',async route=>{
    const response=await route.fetch(),pair=await response.json();
    pair.right.count=2;
    await route.fulfill({response,json:pair});
  },{times:1});
  await btn(player,'Compare endings').press('Enter');
  await expect(player.getByRole('alert')).toContainText('could not be verified');
  await expect(player.locator('app-story-scorecard,.deadline')).toHaveCount(0);
  await btn(player,'Retry').click();await step(player,'A');await step(player,'B');
  await btn(player,'Compare endings').click();
  await expect(player.locator('app-story-scorecard')).toContainText('Story A · 2/2 · Met');
  await page.route('**/lantern-basin/stories',route=>route.fulfill({status:403,json:{code:'ACCESS_DENIED'}}));
  await expect(player).toHaveCount(0);
  await expect(page.locator('app-story-scorecard')).toHaveCount(0);verify();
});

for(const field of ['scripted_verdict','scripted_damage'] as const) {
  test('Comparing rejects '+field+' from a different script even when run IDs and points match',async({page})=>{
    await disableGraphics(page);
    const verify=await start(page,'Review');
    const player=await launch(page);
    await step(player,'A');await step(player,'B');
    await page.route('**/lantern-basin/endings?*',async route=>{
      const response=await route.fetch(),pair=await response.json();
      expect(pair.left[field]).not.toEqual(pair.right[field]);
      pair.left[field]=pair.right[field];
      await route.fulfill({response,json:pair});
    },{times:1});
    await btn(player,'Compare endings').press('Enter');
    await expect(player.getByRole('alert')).toContainText('could not be verified');
    await expect(player.locator('app-story-scorecard,.paired,.deadline')).toHaveCount(0);
    await exit(page,'Skip');verify();
  });
}

test('A failed asset integrity check clears a previously displayed score and both viewing records',async({page})=>{
  await disableGraphics(page);
  const verify=await start(page,'Geography');
  const player=await launch(page);
  await step(player,'A');await step(player,'B');
  await btn(player,'Compare endings').press('Enter');
  await expect(player.locator('app-story-scorecard')).toContainText('Story A · 2/2 · Met');
  await page.route('**/lantern-basin/stories',route=>route.fulfill({
    status:503,json:{code:'ASSET_UNAVAILABLE',message:'The pinned asset is unavailable.'}
  }),{times:1});
  await expect(player.getByRole('alert')).toContainText('could not be verified');
  await expect(player.locator('app-story-scorecard,.paired,.deadline')).toHaveCount(0);
  await btn(player,'Retry').press('Enter');
  for(const key of ['A','B'])await expect(btn(player,'Story '+key)).toContainText('0 / 45 s');
  await expect(btn(player,'Compare endings')).toBeDisabled();
  await exit(page,'Skip');verify();
});
