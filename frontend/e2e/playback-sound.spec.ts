import {expect,test,type Page} from '@playwright/test';
import {expectDashboard} from './landing';
import {btn,exit,launch,seek,start} from './lantern/actions';

test.skip(!!process.env['AIMI_BASE_URL'],'Use the disposable local exercise package.');
test.use({trace:'off',video:'off',screenshot:'off',viewport:{width:1366,height:768}});

interface PlaybackEvents {active:number;loops:number;reports:number;openContexts:number}
type ObservedWindow=Window & {playbackEvents?:PlaybackEvents};
const events=(page:Page)=>page.evaluate(()=>(window as ObservedWindow).playbackEvents!);
const silent=(page:Page)=>expect.poll(async()=>(await events(page)).active).toBe(0);
const closed=async(page:Page)=>{
  await expect.poll(async()=>(await events(page)).openContexts).toBe(0);
  await silent(page);
};

test.beforeEach(async({page})=>{
  // Listen to the browser's real sources and ended events. Keep the actual
  // clock, decoder, volume controls and audio graph in use throughout.
  await page.addInitScript(()=>{
    const contexts=new Set<BaseAudioContext>();
    const active=new Set<AudioBufferSourceNode>();
    // Closing a context halts all processing, including pending ended events.
    // Check the state of every actual context separately on player exit.
    const counts=(window as ObservedWindow).playbackEvents={
      loops:0,reports:0,
      get openContexts(){return [...contexts].filter(c=>c.state!=='closed').length;},
      get active(){return [...active].filter(node=>node.context.state!=='closed').length;},
    };
    const start=AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start=function(...args){
      start.apply(this,args);
      contexts.add(this.context);
      active.add(this);
      if(this.loop)counts.loops++;else counts.reports++;
      this.addEventListener('ended',()=>active.delete(this),{once:true});
    };
  });
});

test('battle sound is opt-in and clears on pause, jumps, mute and exit',async({page})=>{
  test.setTimeout(90_000);
  const assets:string[]=[];
  page.on('request',r=>{if(r.url().includes('/practice-sound/'))assets.push(r.url());});
  await page.goto('/login');
  await page.getByLabel('Username').fill('planner-a');
  await page.getByLabel('Password').fill(process.env['AIMI_E2E_SECRET']!);
  await btn(page,'Sign in').click();
  await expectDashboard(page);
  await page.locator('nav.areas').getByText('3D Combat').click();
  await btn(page,'Open Dust ridge').click();
  const player=page.locator('app-battle-player');
  const click=(name:string)=>btn(player,name).click();
  await click('Pause');
  await player.getByLabel('Simulation time').press('Home');
  expect(assets).toEqual([]);
  await click('Enable battle sound');
  const volume=player.getByLabel('Battle volume');
  await expect(volume).toHaveValue('55');
  await volume.press('ArrowUp');
  await expect(volume).toHaveValue('60');
  await click('Play');
  await expect.poll(async()=>(await events(page)).reports,{timeout:20000}).toBeGreaterThan(0);
  await click('Pause');
  await silent(page);
  const paused=await events(page);
  expect(paused.openContexts).toBe(1);
  expect(paused.loops).toBeGreaterThan(0);
  await click('Next exchange');
  expect(await events(page)).toEqual(paused);
  await click('Play');
  await expect.poll(async()=>(await events(page)).active).toBeGreaterThan(0);
  await click('Mute battle sound');
  await silent(page);
  await click('Enable battle sound');
  await expect(volume).toHaveValue('60');
  await expect.poll(async()=>(await events(page)).active).toBeGreaterThan(0);
  await click('Close battle');
  await expect(player).toHaveCount(0);
  await closed(page);
});

test('Lantern safety drill plays only motion and stops during inspection',async({page})=>{
  test.setTimeout(90_000);
  const verify=await start(page,'Geography'),player=await launch(page);
  const fetched:string[]=[];
  page.on('request',r=>{
    if(r.url().includes('/practice-sound/'))fetched.push(new URL(r.url()).pathname);
  });
  await btn(player,'Story A').click();
  await btn(player,'Enable story sound').click();
  await expect(player.getByLabel('Story volume')).toHaveValue('55');
  await seek(player,5);
  await btn(player,'Play').click();
  await expect.poll(async()=>(await events(page)).loops).toBeGreaterThan(0);
  await btn(player,'Pause').click();
  await silent(page);
  await seek(player,28.2);
  await expect(player.locator('.damages span')).toHaveCount(2);
  await silent(page);
  expect(fetched).toEqual(['/practice-sound/engine.mp3']);
  expect((await events(page)).reports).toBe(0);
  await exit(page,'Back');
  await closed(page);
  verify();
});
