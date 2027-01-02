import { expect, type Locator, type Page } from '@playwright/test';
import { openAssignedExercises, openExercisePage } from '../landing';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export type Branch='A'|'B';
export type Origin='Geography'|'Review';
export const btn=(target:Page|Locator,name:string)=>target.getByRole('button',{name,exact:true});
export const dialog=(page:Page)=>page.locator('app-fictional-player');
export const trigger=(page:Page)=>btn(page,'Lantern Basin');

export async function start(page:Page,origin:Origin,username='story-viewer'){
  const outside:string[]=[],changes:string[]=[],exceptions:string[]=[];
  page.on('pageerror',error=>exceptions.push(error.message));
  const capture=process.env['AIMI_LANTERN_EVIDENCE'];
  if(capture){
    await mkdir(capture,{recursive:true});
    page.on('response',async response=>{
      if(!response.ok()||!new URL(response.url()).pathname.endsWith('/lantern-basin/stories'))return;
      const value=await response.json().catch(()=>null);
      if(value?.exercise!=='EX-LANTERN-01'||value.data_origin!=='synthetic'||!/^[a-f0-9-]{36}$/.test(value.generation))return;
      // Archive only synthetic exercise pins, never access headers, credentials or the account response.
      const {generation,package_id,package_version,scene_revision,manifest_sha256,scene_sha256,story_a,story_b,changed_a}=value;
      await writeFile(join(capture,generation+'-'+origin+'.json'),JSON.stringify({
        origin,generation,package_id,package_version,scene_revision,manifest_sha256,scene_sha256,story_a,story_b,changed_a,
      },null,2)+'\n');
    });
  }
  page.on('request',request=>{
    const url=new URL(request.url());
    if(url.pathname.startsWith('/api/v1/dt/')&&request.method()!=='GET')changes.push(url.pathname);
  });
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.protocol.startsWith('http')&&url.hostname!=='127.0.0.1'){
      outside.push(url.hostname);return route.abort();
    }
    return route.continue();
  });
  await page.goto('/login');
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password').fill(process.env['AIMI_E2E_SECRET']??'');
  await btn(page,'Sign in').click();
  await openAssignedExercises(page);
  const review=origin==='Review';
  await page.locator('.exercise-row').filter({hasText:username==='yard-viewer'?'EX-YARD-01':'EX-LANTERN-01'})
    .getByRole('link',{name:review?'Open picture':'Training areas'}).click();
  if(review)await openExercisePage(page,'Decision review');
  return ()=>{expect(outside).toEqual([]);expect(changes).toEqual([]);expect(exceptions).toEqual([]);};
}

export async function launch(page:Page) {
  await trigger(page).press('Enter');
  const player=dialog(page);
  await expect(player.locator('header')).toContainText('Fictional exercise · 100% synthetic data');
  await expect(player.locator('header')).toContainText('SYNTHETIC DATA · FICTIONAL SCENARIO');
  await expect(player.locator('header')).toContainText('SYNTHETIC DATA · TRAINING ONLY');
  await expect(player.locator('header')).toContainText('Scenario playback');
  await expect(btn(player,'Story A')).toBeVisible();
  await expect(btn(player,'Story B')).toBeVisible();
  await expect(btn(player,'Compare endings')).toBeDisabled();
  await expect(player.locator('app-story-scorecard')).toHaveCount(0);
  await expect(player.locator('.deadline')).toHaveCount(0);
  return player;
}
export async function seek(player:Locator,t:number){
  const control=player.getByRole('slider',{name:'Story time in seconds'});
  await control.evaluate((r:HTMLInputElement,n)=>{
    r.valueAsNumber=n;r.dispatchEvent(new Event('input',{bubbles:true}));
  },t);
  await expect(control).toHaveValue(String(t));
}
export async function step(player:Locator,story:Branch){
  // A paused access check disables the entire fieldset. Keyboard presses do
  // not wait for an enabled target. Verify the switch before using its clock.
  const choice=btn(player,'Story '+story);
  await expect(choice).toBeEnabled();
  await choice.press('Enter');
  await expect(choice).toHaveAttribute('aria-pressed','true');
  const next=btn(player,'Next event');
  const time=player.getByRole('slider');
  await expect(time).toHaveValue('0');
  await expect(next).toBeEnabled();
  for(let i=0;i<20;i++){
    const before=await time.inputValue();
    if(before==='45')break;
    await next.press('Enter');
    await expect(time).not.toHaveValue(before);
  }
  await expect(player.getByRole('slider')).toHaveValue('45');
  await expect(btn(player,'Story '+story)).toContainText('Viewed');
}
export async function exit(page:Page,button:'Skip'|'Back'){
  await btn(dialog(page),button).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(trigger(page)).toBeFocused();
}
export async function disableGraphics(page:Page){
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.addInitScript(()=>{
    const original=HTMLCanvasElement.prototype.getContext;
    Object.defineProperty(HTMLCanvasElement.prototype,'getContext',{value:function(this:HTMLCanvasElement,kind:string,...args:unknown[]){
      return kind.startsWith('webgl')?null:Reflect.apply(original,this,[kind,...args]);
    }});
  });
}
