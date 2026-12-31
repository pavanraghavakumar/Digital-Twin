import {expect, test} from '@playwright/test';
import { expectDashboard } from './landing';
import {battles} from '../src/app/dt/encounters/battles';
import {captureScreen} from './screen-capture';

test.skip(!!process.env['AIMI_BASE_URL'],'Requires disposable exercise identities.');
test.use({trace:'off',screenshot:'off',video:'off',reducedMotion:'reduce'});

test('every library scene has instructions, a matching timeline and a local result', async({page})=>{
  test.setTimeout(240_000);
  const errors:string[]=[];
  page.on('pageerror',err=>errors.push(err.message));
  // Exercise the fallback for all scenes, independent of GPU availability.
  await page.addInitScript(()=>{
    const original=HTMLCanvasElement.prototype.getContext;
    Object.defineProperty(HTMLCanvasElement.prototype,'getContext',{value:function(type:string,...args:unknown[]){
      return type==='webgl2'?null:Reflect.apply(original,this,[type,...args]);
    }});
  });
  await page.goto('/login');
  await page.getByLabel('Username').fill('planner-a');
  await page.getByLabel('Password').fill(process.env['AIMI_E2E_SECRET']!);
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await expectDashboard(page);
  await expect(page.locator('nav.areas').getByRole('link',{name:'3D Combat',exact:true})).toHaveAttribute('href',/\/combat\?generation=/);
  await page.locator('nav.areas').getByText('3D Combat').click();
  const library=page.locator('.library');
  const player=page.locator('app-battle-player');
  const control=(name:string)=>player.getByRole('button',{name,exact:true});
  await expect(library.getByRole('heading',{name:'Battle library'})).toBeVisible();
  page.on('request',r=>{
    if(r.method()!=='GET'||new URL(r.url()).hostname!=='127.0.0.1') errors.push(r.url());
  });
  for(const domain of ['Land','Sea','Air']){
    await library.locator('.filters button').filter({hasText:domain}).click();
    const list=battles.filter(b=>b.domain===domain);
    await expect(library.locator('button.scene')).toHaveCount(list.length);
    for(const battle of list){
      const card=library.getByRole('button',{name:'Open '+battle.name,exact:true});
      await expect(card.locator('.mission')).toHaveText(battle.objective.split('.')[0]+'.');
      await expect(card.locator('.duration')).toHaveText(battle.seconds+'s');
      const teams=card.locator('.teams');
      await expect(teams.locator('span:not([aria-hidden="true"])')).toHaveText([
        battle.blue.length+' Blue',battle.red.length+' Red',
      ]);
      const roster=teams.locator('.roster');
      await expect(roster).toHaveAttribute('aria-hidden','true');
      await expect(roster.locator('i:not(.opponent)')).toHaveCount(battle.blue.length);
      await expect(roster.locator('i.opponent')).toHaveCount(battle.red.length);
      const preview=card.locator('img');
      await expect(preview).toHaveAttribute('src','/battle-library/'+battle.id+'.webp');
      const sizes=await preview.evaluate(async(el:HTMLImageElement,id)=>{
        const fallback=new Image();
        fallback.src='/battles/'+id+'.webp';
        await Promise.all([el.decode(),fallback.decode()]);
        return [el,fallback].map(image=>[image.naturalWidth,image.naturalHeight]);
      },battle.id);
      expect(sizes).toEqual([[864,486],[840,420]]);
      await card.click();
      await expect(control('Play')).toBeEnabled();
      await expect(player.locator('header .title')).toContainText('Practice');
      await expect(player.locator(':scope > .notice')).toHaveCount(0);
      await expect(player.locator('.notice')).toContainText('SYNTHETIC DATA · FICTIONAL SCENARIO');
      await expect(player.locator('.quality')).toBeVisible();
      await expect(player.locator('.objective')).toContainText(battle.objective);
      await expect(player.locator('.chapters button')).toHaveCount(4);
      const sample=player.locator('.sampling');
      await expect(sample).toHaveAttribute('data-status','ready');
      await expect(sample).toHaveAttribute('data-trials','1000');
      const selected=await sample.getAttribute('data-trial');
      expect(Number(selected)).toBeGreaterThan(0);
      expect(Number(selected)).toBeLessThanOrEqual(1000);
      const timeline=player.getByLabel('Simulation time');
      await expect(timeline).toHaveValue('0');
      await expect(timeline).toHaveAttribute('max',String(battle.seconds));
      if(battle===list[0]){
        await control('Play').click();
        await expect(control('Pause')).toBeEnabled();
        await player.locator('.instructions summary').click();
        await expect(control('Play')).toBeEnabled();
        await expect(player.locator('.instructions .notice')).toBeVisible();
        await expect(player.locator('.instructions ol')).toContainText(battle.objective);
        await expect.poll(()=>player.locator('canvas').evaluate(el=>{
          const canvas=el as HTMLCanvasElement, ctx=canvas.getContext('2d')!;
          return canvas.width===canvas.clientWidth && canvas.height===canvas.clientHeight &&
            ctx.getImageData(Math.floor(canvas.width/2),Math.floor(canvas.height/2),1,1).data[3]===255;
        })).toBe(true);
        await captureScreen(page,'battle-guide-'+domain.toLowerCase());
        await player.locator('.instructions summary').click();
        await player.locator('.chapters button').nth(1).click();
        const at=String(battle.seconds/4);
        await expect(timeline).toHaveValue(at);
        await player.locator('.quality').click();
        await expect(control('Play')).toBeEnabled();
        await expect(timeline).toHaveValue(at);
        await control('Enlarge').click();
        await page.keyboard.press('Escape');
        await expect(control('Enlarge')).toBeVisible();
      }
      await timeline.press('End');
      await expect(player.locator('.result')).toBeVisible();
      await expect(player.locator('.result')).toContainText('Trial '+selected+' of 1,000');
      await expect(sample).toHaveAttribute('data-trial',selected!);
      await expect(player.locator('.chart time')).toHaveText(await player.locator('.transport time').last().innerText());
      await control('Close battle').click();
      await expect(player).toHaveCount(0);
      await expect(card).toBeFocused();
    }
  }
  await library.getByRole('button',{name:/six-turn practice/}).click();
  await expect(page.getByRole('region',{name:'Six-turn practice'})).toBeFocused();
  expect(errors).toEqual([]);
});
