import { expect, test } from '@playwright/test';
import { battles } from '../src/app/dt/encounters/battles';

test.skip(!!process.env['AIMI_BASE_URL'], 'Use the disposable local service only.');
test.use({trace:'off',screenshot:'off',video:'off'});

test('the full-width terrain stays still and keeps the form in view',async({page})=>{
  await page.goto('/login');
  const image=page.locator('.login-page .landscape');
  await expect(image).toBeVisible();
  await expect(image).toHaveAttribute('src','/coastal-twin.png');
  await expect(page.locator('.welcome')).toHaveCSS('color-scheme','light');
  await expect(page.locator('.welcome')).toHaveCSS('background-color','rgb(255, 255, 255)');
  await image.evaluate(el=>(el as HTMLImageElement).decode());
  await expect(page.getByRole('button',{name:/terrain animation/})).toHaveCount(0);
  const summary=page.locator('.scenario-summary');
  await expect(summary).toHaveCSS('background-image','none');
  await expect(summary).toHaveCSS('border-top-width','0px');
  await expect(summary.locator('strong')).toHaveText(battles.length+' scenarios');
  const durations=battles.map(b=>b.seconds);
  const phases=new Set(battles.map(b=>b.chapters.length));
  expect(phases.size).toBe(1);
  await expect(summary.locator('.catalogue-details span')).toHaveText([
    Math.min(...durations)+'–'+Math.max(...durations)+' seconds',
    battles[0]!.chapters.length+' phases each',
  ]);
  for(const domain of new Set(battles.map(b=>b.domain))){
    const row=summary.locator('dl > div').filter({hasText:domain});
    const names=battles.filter(b=>b.domain===domain).map(b=>b.name);
    await expect(row.locator('dd')).toHaveText(String(names.length));
    const examples=summary.locator('.catalogue-examples li').filter({hasText:domain+' examples'});
    const listed=(await examples.textContent())!.replace(domain+' examples','').trim().split(' · ');
    expect(listed).toHaveLength(2);
    for(const name of listed) expect(names).toContain(name);
  }
  for(const [width,height] of [[1534,696],[1024,768],[390,844],[320,568],[568,320]]){
    await page.setViewportSize({width,height});
    const layout=await page.evaluate(()=>{
      const rect=(s:string)=>document.querySelector(s)!.getBoundingClientRect();
      const art=rect('.landscape');
      return {
        fullWidth:art.left===0&&art.right===innerWidth,
        titleVisible:rect('.scene-intro').bottom<=art.bottom,
        staticScene:document.querySelector('.terrain')!.getAnimations({subtree:true}).length===0,
      };
    });
    expect(layout,width+'×'+height).toEqual({fullWidth:true,titleVisible:true,staticScene:true});
    await expect(page.getByRole('button',{name:'Sign in',exact:true})).toBeInViewport({ratio:1});
  }
  await page.emulateMedia({reducedMotion:'reduce'});
  await expect(page.locator('.welcome')).toHaveCSS('animation-name','none');
});

test('login keeps both controls in place when the form shows validation messages',async({page})=>{
  for(const [width,height] of [[1534,696],[1366,768],[1440,900],[1280,600],[390,844],[320,568],[844,390],[568,320]]){
    await page.setViewportSize({width,height});
    await page.goto('/login');
    const form=page.locator('.welcome');
    const submit=form.getByRole('button',{name:'Sign in',exact:true});
    await expect(submit).toBeEnabled();
    await expect(page.getByText('Preview your next move',{exact:true})).toBeInViewport({ratio:1});
    const positions=()=>form.evaluate(el=>[el,...el.querySelectorAll('input,button[type=submit]')].map(element=>{
      const rect=element.getBoundingClientRect();
      return [rect.y,rect.height];
    }));
    const before=await positions();
    if(width>820&&height>540){
      expect(before[0]![1]).toBeGreaterThanOrEqual(Math.min(520,height*.69));
      expect(before[0]![1]).toBeLessThanOrEqual(height*.76);
      await expect(form.locator('.intro-text')).toBeVisible();
    }
    if(width>820||height<=540){
      const [top,cardHeight]=before[0]!;
      const bottom=height-top-cardHeight;
      expect(Math.abs(top-bottom),width+'×'+height+' vertical centering').toBeLessThan(1);
    }
    await submit.click();
    await expect(form.getByText('Enter your username.',{exact:true})).toBeVisible();
    await expect(form.getByText('Enter your password.',{exact:true})).toBeVisible();
    if(width>820&&height>540) await expect(form.locator('.intro-text')).toBeVisible();
    expect(await page.evaluate(()=>document.documentElement.scrollHeight-innerHeight)).toBe(0);
    await expect(submit).toBeInViewport({ratio:1});
    expect(await positions(),width+'×'+height).toEqual(before);
  }
});

test('login never paints public navigation while loading or reloading a slow route',async({page})=>{
  await page.addInitScript(()=>{
    const frames={count:0,otherPage:false};
    Object.defineProperty(window,'loginFrames',{value:frames});
    function check(){
      const shell=document.querySelector('app-root > .shell');
      if(shell){
        frames.count++;
        if(!shell.querySelector('.login-page .terrain')||shell.querySelector('.sign-in, footer, app-overview')){
          frames.otherPage=true;
        }
      }
      if(!shell?.querySelector('.login-screen form'))requestAnimationFrame(check);
    }
    requestAnimationFrame(check);
  });
  // Keep the lazy component pending for several frames on a fast local machine.
  await page.route('**/chunk-*.js',async route=>{
    await new Promise(resolve=>setTimeout(resolve,350));
    await route.continue();
  });
  await page.goto('/login?view=workspace#workspace');
  for(const attempt of ['initial','reload']){
    if(attempt==='reload')await page.reload();
    await expect(page.getByRole('button',{name:'Sign in',exact:true})).toBeEnabled();
    const frames=await page.evaluate(()=>(window as Window & {loginFrames?:{count:number;otherPage:boolean}}).loginFrames);
    expect(frames?.count,attempt).toBeGreaterThan(0);
    expect(frames?.otherPage,attempt).toBe(false);
  }
});
