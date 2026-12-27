import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test } from '@playwright/test';

test('offline review preserves references and rejects a mismatched or partial draft', async ({page}, info) => {
  const python = process.env['AIMI_PYTHON'] ?? resolve('../backend/.venv',
    process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
  const worksheet = info.outputPath('review.html');
  execFileSync(python, ['../tools/acceptance_checklist.py', '--out', worksheet]);
  const tasks: {number:number; state:string; criteria:string[]}[] =
    JSON.parse(readFileSync('../docs/measurements/issues.json', 'utf8'));
  const open = tasks.filter(t => t.state === 'OPEN' && t.number !== 107);
  const rows = open.reduce((total,t) => total + t.criteria.length, 0);
  const network: string[] = [];
  page.on('request', request => { if (/^https?:/.test(request.url())) network.push(request.url()); });
  await page.context().setOffline(true);
  await page.goto(pathToFileURL(worksheet).href);
  await expect(page.locator('article')).toHaveCount(open.length);
  await expect(page.locator('section')).toHaveCount(rows);
  await expect(page.locator('#count')).toContainText('0 with results');
  if (!open.length) return;
  for (const width of [320,390,768,1366]) {
    await page.setViewportSize({width, height:768});
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  await page.locator('#query').fill('#'+open[0].number);
  await expect(page.locator('article:visible')).toHaveCount(1);
  await expect(page.locator('section:visible')).toHaveCount(open[0].criteria.length);
  const row = page.locator('section:visible').first();
  await row.locator('select').selectOption('Blocked');
  await expect(page.locator('#count')).toContainText('1 missing references');
  await row.locator('input').fill('Private review required');
  await page.locator('#filter').selectOption('Blocked');
  await expect(page.locator('section:visible')).toHaveCount(1);
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', {name:'Save draft'}).click();
  const saved = await (await downloading).path();
  const draft = JSON.parse(readFileSync(saved, 'utf8'));
  expect(Object.keys(draft.results)).toHaveLength(rows);
  await page.reload();
  const input = page.locator('#file');
  await input.setInputFiles(saved);
  await expect(page.getByRole('alert')).toHaveText('Draft restored.');
  const restored = page.locator('section[data-value="Blocked"] input');
  await expect(restored).toHaveValue('Private review required');
  for (const bad of [{...draft,revision:'other'}, {...draft,results:{}}]) {
    await input.setInputFiles({name:'wrong.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(bad))});
    await expect(page.getByRole('alert')).toContainText('Existing notes are unchanged.');
    await expect(restored).toHaveValue('Private review required');
    await input.setInputFiles(saved);
    await expect(page.getByRole('alert')).toHaveText('Draft restored.');
  }
  expect(network).toEqual([]);
});
