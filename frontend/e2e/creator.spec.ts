import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { button,dialog } from './planning-driver';
import { captureScreen } from './screen-capture';
import type { Draft } from '../src/app/core/openapi';

// Real model only. Use a fresh test store so no user's assignments or sessions change.
test.skip(process.env['AIMI_CREATOR_E2E']!=='1'||!!process.env['AIMI_BASE_URL'],
  'Needs local weights and a disposable server, run as the dedicated creator suite.');
test.use({trace:'off',screenshot:'off',video:'off'});

const cases=[
  {domain:'equipment',teams:2,vehicles:5,sites:3,
    description:'Create a fictional Army equipment readiness exercise at three workshops with two maintenance teams, five vehicles, limited supplies and changing weather. Inspect pump sets and confirm handover.'},
  {domain:'air',teams:4,vehicles:6,sites:2,
    description:'Plan an Air Force training exercise at two airfields with four ground teams and six vehicles. Snow delays the safety kit inspection and aircrew handover.'},
];

for(const example of cases){
  test('real offline generation and simulation · '+example.domain,async({page,browser})=>{
    test.setTimeout(950_000);
    const errors:string[]=[];
    page.on('pageerror',e=>errors.push(e.message));
    const login=async(target:typeof page,username:string)=>{
      await target.goto('/login');
      await target.getByLabel('Username').fill(username);
      await target.getByLabel('Password').fill(process.env['AIMI_E2E_SECRET']!);
      await button(target,'Sign in').click();
      await expect(target.getByRole('button',{name:/Profile menu for/})).toBeVisible();
    };
    await login(page,'manager');
    const before=(await (await page.request.get('/api/v1/admin/exercises')).json()).items;
    await page.getByRole('link',{name:'Demo management',exact:true}).click();
    await button(page,'Create Exercise with AI').click();
    const panel=dialog(page);
    const provider=panel.locator('#creator-provider');
    if(await provider.count())await expect(provider).toHaveValue('local');
    await panel.locator('#brief').fill('Plan a commercial passenger festival for two villages.');
    await expect(button(panel,'Generate exercise')).toBeDisabled();
    await expect(panel.getByText('Use only fictional military readiness and support tasks.')).toBeVisible();
    await panel.locator('#brief').fill(example.description);
    await captureScreen(page,'creator-describe-'+example.domain);
    const generate=async(label:string)=>{
      const pending=page.waitForResponse(r=>r.url().endsWith('/dt/creator/generate'),{timeout:390_000});
      await button(panel,label).click();
      const response=await pending;
      expect(response.request().postDataJSON().external_consent).toBe(false);
      expect(response.status(),await response.text()).toBe(200);
      const result=await response.json();
      expect(result.provider).toMatch(/offline/);
      return result.draft as Draft;
    };
    const draft=await generate('Generate exercise');
    expect(draft.places).toHaveLength(example.sites);
    expect(draft.domain).toBe(example.domain);
    expect(draft.teams).toBe(example.teams);
    expect(draft.vehicles).toBe(example.vehicles);
    expect(new Set(draft.activities.map(x=>x.toLowerCase())).size).toBe(3);
    expect(new Set(draft.events.map(x=>x.toLowerCase())).size).toBe(draft.events.length);
    await expect(panel.locator('#draft-title')).toHaveValue(draft.title);
    const title='Reviewed '+draft.title.slice(0,90);
    await panel.locator('#draft-title').fill(title);
    if(example.domain==='equipment'){
      const changed=await generate('Regenerate events');
      expect(changed.title).toBe(title);
      expect(changed.activities).toEqual(draft.activities);
      expect(changed.places).toEqual(draft.places);
      await expect(panel.locator('#draft-events-0')).toHaveValue(changed.events[0]!);
    }
    await captureScreen(page,'creator-preview-'+example.domain);
    const choice=panel.locator('#team option').filter({hasText:'EX-NORTH-01'}).first();
    await panel.locator('#team').selectOption((await choice.getAttribute('value'))!);
    await button(panel,'Validate exercise').click();
    const approval=panel.getByRole('checkbox',{name:/I confirm this exercise/});
    await expect(approval).toBeVisible({timeout:40_000});
    await expect(button(panel,'Save exercise')).toBeDisabled();
    await captureScreen(page,'creator-confirm-'+example.domain);
    await approval.check();
    const saved=page.waitForResponse(r=>r.url().endsWith('/dt/creator/save'));
    await button(panel,'Save exercise').click();
    const receipt=await saved;
    expect(receipt.status()).toBe(200);
    const exercise=await receipt.json();
    expect(exercise.name).toBe(title);
    await expect(panel.getByText('Exercise saved',{exact:true})).toBeVisible();
    await captureScreen(page,'creator-saved-'+example.domain);
    const after=(await (await page.request.get('/api/v1/admin/exercises')).json()).items;
    expect(after).toHaveLength(before.length+1);
    for(const row of before)expect(after).toContainEqual(expect.objectContaining({id:row.id,generation:row.generation}));
    const planner=await browser.newPage();
    try{
      planner.on('pageerror',e=>errors.push(e.message));
      planner.on('console',message=>{if(message.type()==='error')errors.push(message.text());});
      await login(planner,'planning-planner');
      const root='/dt/exercises/'+exercise.id;
      const route=(suffix:string)=>root+'/'+suffix+'?generation='+exercise.generation;
      await planner.goto(route('twin'));
      await expect(planner.locator('.brief')).toContainText(draft.objective);
      await captureScreen(planner,'creator-workspace-'+example.domain);
      const session=await (await planner.request.get('/api/v1/auth/me')).json();
      const api=async(path:string,data?:object,version?:number)=>{
        const result=await planner.request.fetch('/api/v1'+root+path,{
          method:data?(path==='/feed/speed'?'PUT':'POST'):'GET',data,
          headers:{'X-Generation':exercise.generation,...(data?{'X-CSRF-Token':session.csrf_token,
            'Idempotency-Key':randomUUID()}:{}),...(version===undefined?{}:{'If-Match':'"'+version+'"'})}
        });
        expect(result.ok(),path+' returned '+result.status()).toBe(true);
        return result.json();
      };
      await api('/feed/speed',{speed:4},(await api('/feed')).version);
      await api('/feed/start',{},(await api('/feed')).version);
      await expect.poll(async()=>(await api('/feed')).state,{timeout:60_000}).toBe('paused');
      const baseline=await api('/baselines',{name:'Reviewed initial evidence',assumption_ids:[],
        committed_seq:(await api('/baselines/preview')).committed_seq});
      const plans=(await api('/options')).items;
      expect(plans.length).toBeGreaterThanOrEqual(2);
      const conditions={baseline_id:baseline.id,objective_id:(await api('/objectives')).items[0].id,
        horizon_xt:new Date(Date.parse(baseline.baseline_xt)+Math.max(60,draft.deadline_minutes+draft.delay_minutes)*60000).toISOString()};
      const ids:string[]=[];
      for(const option of plans.slice(0,2)){
        const run=await api('/runs',{...conditions,automatic_study:true,option_version_id:option.head.id});
        ids.push(run.id);
        await expect.poll(async()=>(await api('/runs/'+run.id)).status,{timeout:60_000}).toBe('succeeded');
      }
      await planner.goto(route('runs/'+ids[0]));
      const study=planner.getByRole('region',{name:'Automatic analysis'});
      await expect(study).toContainText('2,000 paired draws per plan',{timeout:120_000});
      await planner.getByRole('button',{name:/^Play in 3D/}).first().click();
      const replay=dialog(planner);
      await expect(replay.getByRole('combobox',{name:'3D scene',exact:true})).toHaveValue('area');
      expect(errors).toEqual([]);
      await expect(replay.locator('app-exercise-scene')).toHaveAttribute('data-state','ready',{timeout:40_000});
      const map=replay.locator('app-activity-map svg');
      await expect(map).toBeVisible();
      expect(await map.evaluate(svg=>svg.getBoundingClientRect().height)).toBeGreaterThan(90);
      await button(replay,'Play').click();
      await expect.poll(async()=>Number(await replay.getByLabel('Replay time',{exact:true}).inputValue())).toBeGreaterThan(0);
      await button(replay,'Pause').click();
      await captureScreen(planner,'creator-replay-'+example.domain);
      await button(replay,'Return to results').click();
      const comparison=await api('/comparisons',{name:'Generated exercise review',run_ids:ids,reference_run_id:ids[0]});
      await planner.goto(route('comparisons/'+comparison.id));
      await expect(planner.getByRole('heading',{name:'Generated exercise review'})).toBeVisible();
      await expect(planner.locator('app-decision-form')).toHaveCount(0);
      await expect(planner.locator('app-creator-launcher')).toHaveCount(0);
      expect(errors).toEqual([]);
    }finally{await planner.close();}
  });
}
