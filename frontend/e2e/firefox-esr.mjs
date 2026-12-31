// An unmodified Firefox ESR binary requires GeckoDriver, not Playwright's patched Firefox.
import { spawn } from 'node:child_process';
import { setTimeout as pause } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, writeFile, rm, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createServer } from 'node:net';

const {
  AIMI_ESR_FIXTURE_SECRET: fixture, AIMI_ESR_SCREENS: screens,
  AIMI_ESR_ADMIN_PASSWORD: adminPassword = fixture, AIMI_ESR_AUDITOR_PASSWORD: auditorPassword = fixture,
  AIMI_ESR_PLANNER_PASSWORD: plannerPassword = fixture, ...driverEnv
} = process.env;
const url = process.env.AIMI_BASE_URL;
const binary = process.env.FIREFOX_ESR;
const executable = process.env.GECKODRIVER;
if (!url || new URL(url).protocol !== 'http:' || new URL(url).hostname !== '127.0.0.1' || !binary || !executable) {
  throw new Error('Set AIMI_BASE_URL (loopback), FIREFOX_ESR and GECKODRIVER.');
}
const ini = await readFile(join(dirname(binary), 'application.ini'), 'utf8');
assert.match(ini, /mozilla-esr|firefox-esr/i);
const probe = createServer();
await new Promise((ok) => probe.listen(0, '127.0.0.1', ok));
const port = String(probe.address().port);
await new Promise((ok) => probe.close(ok));
const driver = spawn(executable, ['--host', '127.0.0.1', '--port', port, '--log', 'error'], {
  windowsHide: true, stdio: 'inherit', env: driverEnv,
});
async function call(path, data, method = data ? 'POST' : 'GET') {
  const response = await fetch('http://127.0.0.1:' + port + path, {
    method, headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data), signal: AbortSignal.timeout(120_000),
  });
  const { value } = await response.json();
  if (!response.ok) throw new Error(value.message);
  return value;
}
let session;
try {
  for (let i = 0; i < 80; i++) {
    if (await call('/status').then((s) => s.ready).catch(() => false)) break;
    await pause(100);
  }
  console.log('ESR driver ready');
  const { sessionId, capabilities } = await call('/session', { capabilities: { alwaysMatch: {
    browserName: 'firefox',
    timeouts: {pageLoad: 45_000},
    'moz:firefoxOptions': { binary, args: ['-headless'], prefs: {
      'intl.accept_languages': 'en-US, en',
      'browser.shell.checkDefaultBrowser': false,
      'network.proxy.type': 0,
      'network.captive-portal-service.enabled': false,
      'network.connectivity-service.enabled': false,
      'datareporting.healthreport.uploadEnabled': false,
    } },
  } } });
  session = '/session/' + sessionId;
  const run = (script) => call(session + '/execute/sync', { script, args: [] });
  const waitFor = async (script) => {
    const end = Date.now() + 30_000;
    do {
      if (await run('return !!(' + script + ')')) return;
      await pause(100);
    } while (Date.now() < end);
    const path = await run('return location.pathname');
    throw new Error('Condition did not become true at ' + path + ' for ' + script);
  };
  console.log('ESR session ready', capabilities.browserVersion);
  await call(session + '/url', { url });
  console.log('ESR loaded the loopback overview');
  await waitFor("document.querySelector('tbody tr')");
  const text = await run('return document.body.innerText');
  for (const word of ['System overview', 'Local API', '75 staff-minutes', '120 staff-minutes', 'Unknown']) {
    assert(text.includes(word), 'Missing ' + word);
  }
  await run("document.querySelector('tbody button').click()");
  await waitFor("document.querySelector('[role=dialog]')?.innerText.includes('1.25 staff-hours')");
  const addresses = await run("return performance.getEntriesByType('resource').map(r => new URL(r.name).origin)");
  assert(addresses.every((origin) => origin === new URL(url).origin));
  assert(await run('return document.documentElement.scrollWidth <= window.innerWidth'));
  console.log('PASS Firefox ESR', capabilities.browserVersion, 'English shell, null, effort details, loopback-only resources and normal-width layout.');

  // Exercise Firefox's own page zoom in this disposable profile.
  const initial = await run('return [window.innerWidth, window.devicePixelRatio]');
  for (const factor of [1.25, 1.5, 2]) {
    const extension = await mkdtemp(join(tmpdir(), 'aimi-zoom-'));
    try {
      await writeFile(join(extension, 'manifest.json'), JSON.stringify({
        manifest_version: 2, name: 'Zoom check for the disposable loopback test', version: '1.0',
        permissions: ['http://127.0.0.1/*'], background: { scripts: ['zoom.js'] },
      }));
      await writeFile(join(extension, 'zoom.js'),
        `browser.tabs.query({url:'http://127.0.0.1/*'}).then(tabs => {
          for (const tab of tabs) {
            if (new URL(tab.url).origin === ${JSON.stringify(new URL(url).origin)}) {
              browser.tabs.setZoom(tab.id, ${factor});
            }
          }
        });`);
      const id = await call(session + '/moz/addon/install', {path: extension, temporary: true});
      try {
        await waitFor('Math.abs(window.devicePixelRatio / ' + initial[1] + ' - ' + factor + ') < .02');
        const pixels = await run('return [window.innerWidth, document.documentElement.scrollWidth]');
        assert(Math.abs(pixels[0] * factor - initial[0]) <= 2 && pixels[1] <= pixels[0]);
        assert(await run("return document.querySelector('[role=dialog]').innerText.includes('1.25 staff-hours')"));
        console.log('PASS native', factor * 100, '% zoom, dialog and table at', pixels[0], 'CSS px.');
      } finally {
        await call(session + '/moz/addon/uninstall', {id});
      }
    } finally {
      await rm(join(extension, 'manifest.json'), {force: true});
      await rm(join(extension, 'zoom.js'), {force: true});
      await rmdir(extension);
    }
  }
  const zoomed = await run('return [window.innerWidth, window.devicePixelRatio]');
  assert(Math.abs(zoomed[0] * 2 - initial[0]) <= 2 && Math.abs(zoomed[1] / initial[1] - 2) < .02);
  assert(await run('return document.documentElement.scrollWidth <= window.innerWidth'));
  assert(await run("return document.querySelector('[role=dialog]').innerText.includes('1.25 staff-hours')"));
  await call(session + '/actions', {actions: [{type: 'key', id: 'keyboard', actions: [
    {type: 'keyDown', value: '\uE00C'}, {type: 'keyUp', value: '\uE00C'},
  ]}]});
  await waitFor("!document.querySelector('[role=dialog]')");
  assert(await run('return document.documentElement.scrollWidth <= window.innerWidth'));
  console.log('PASS native 200% zoom, dialog and table at', initial[0], 'to', zoomed[0], 'CSS px.');

  if (adminPassword && auditorPassword) {
    // Send credentials as WebDriver field input, never as script text or diagnostics.
    const origin = new URL(url).origin;
    const local = async () => assert.equal(await run('return location.origin'), origin);
    const type = async (selector, text) => {
      await local();
      const element = await call(session + '/element', {using:'css selector', value:selector});
      const id = element['element-6066-11e4-a52e-4f735466cecf'];
      try {
        await call(session + '/element/' + id + '/value', {text});
      } catch {
        throw new Error('Could not enter a sign-in field.');
      }
    };
    const press = async value => call(session + '/actions', {actions:[{type:'key', id:'keyboard', actions:[
      {type:'keyDown',value}, {type:'keyUp',value},
    ]}]});
    const checkLayout = async () => {
      await local();
      assert(await run("return !document.querySelector('.page > header app-synthetic-banner, .page > footer')"));
      assert(await run('return document.documentElement.scrollWidth <= window.innerWidth'));
      assert(await run('return window.devicePixelRatio >= ' + (initial[1] * 1.99)));
      assert(await run("return performance.getEntriesByType('resource').every(r => new URL(r.name).origin === location.origin)"),
        'The role page requested a resource outside this loopback origin');
    };
    const capture = async name => {
      if (!fixture || !screens) return;
      await local();
      const png = await call(session + '/screenshot');
      await writeFile(join(screens, name + '.png'), Buffer.from(png, 'base64'));
    };
    const enter = async (element) => {
      await waitFor(element + '?.getClientRects().length');
      await run(element + '.focus()');
      assert(await run('return document.activeElement === ' + element), 'Keyboard focus did not reach ' + element);
      await press('\uE007');
    };
    const signIn = async (name, password) => {
      await waitFor("document.querySelector('.welcome button.primary:enabled')");
      await checkLayout();
      await type('input[formcontrolname=username]', name);
      await type('input[formcontrolname=password]', password);
      await press('\uE007');
      await waitFor("document.querySelector('nav.areas')");
      assert(await run("return location.pathname !== '/account/password'"), 'Complete first-use changes before this smoke.');
    };
    const openNavigation = async () => {
      await run("if (document.querySelector('dialog#sidebar:not([open])')) " +
        "document.querySelector('button[aria-label=\"Open navigation\"]').click()");
      await waitFor("document.querySelector('nav.areas')?.getBoundingClientRect().width > 0");
    };
    const current = "document.querySelector('nav.areas a.selected[aria-current=page]')";
    const openFromDashboard = async (dashboard, destination) => {
      await waitFor("location.pathname === " + JSON.stringify(dashboard) +
        " && document.querySelectorAll('app-role-dashboard .metrics > li').length === 4");
      await waitFor(current + "?.getAttribute('href') === " + JSON.stringify(dashboard));
      assert.equal(await run("return document.querySelectorAll('nav.areas a[aria-current=page]').length"), 1);
      await checkLayout();
      await openNavigation();
      const link = "document.querySelector('nav.areas a[href=\"" + destination + "\"]')";
      await waitFor(link + '?.getClientRects().length');
      await run(link + '.focus()');
      assert(await run('return document.activeElement === ' + link), 'Keyboard focus did not reach ' + destination);
      await press('\uE007');
      await waitFor(current + "?.getAttribute('href') === " + JSON.stringify(destination));
    };
    const signOut = async () => {
      await openNavigation();
      await run("document.querySelector('nav.areas .sign-out').click()");
      await waitFor("document.querySelector('.welcome button.primary:enabled')");
      assert(await run("return !document.querySelector('.directory, .audit, app-setting, nav.areas')"));
    };
    await run("document.querySelector('.sign-in').click()");
    await signIn(fixture ? 'manager' : 'admin', adminPassword);
    await openFromDashboard('/admin/dashboard', '/admin/users');
    await waitFor("document.querySelector('.directory tbody tr')");
    assert(await run("return !document.querySelector('nav a[href*=audit]')"));
    await checkLayout();
    await capture('administrator');
    await run("document.querySelector('.directory button[aria-label^=\"Grant role\"]').click()");
    await waitFor("document.querySelector('[role=dialog] select')");
    await checkLayout();
    await press('\uE00C');
    await waitFor("!document.querySelector('[role=dialog]')");
    await openNavigation();
    await run("document.querySelector('nav a[href=\"/admin/settings\"]').focus()");
    await press('\uE007');
    await waitFor("location.pathname.endsWith('/settings')");
    await waitFor("document.querySelectorAll('app-setting input[type=number]').length === 2");
    await checkLayout();
    await signOut();
    await signIn('auditor', auditorPassword);
    await openFromDashboard('/admin/audit/dashboard', '/admin/audit');
    await waitFor("document.querySelector('.audit tbody tr')");
    assert(await run("return !document.querySelector('nav a[href*=users], nav a[href*=settings]')"));
    await checkLayout();
    await capture('auditor');
    await run("document.querySelector('.audit tbody button').click()");
    await waitFor("document.querySelector('[role=dialog]')?.innerText.includes('Operation ID')");
    await checkLayout();
    await press('\uE00C');
    await waitFor("!document.querySelector('[role=dialog]')");
    await signOut();
    console.log('PASS Firefox ESR 200% zoom, keyboard sign-in, role dashboards, users, settings, audit detail and sign-out.');
    if (plannerPassword) {
      await signIn(fixture ? 'training-planner' : 'demo-planner', plannerPassword);
      await waitFor("location.pathname === '/dt/dashboard' && document.querySelector('app-exercise-dashboard')");
      await waitFor(current + "?.getAttribute('href') === '/dt/dashboard'");
      assert.equal(await run("return document.querySelectorAll('nav.areas a[aria-current=page]').length"), 1);
      const directory = "document.querySelector('app-exercise-dashboard a[href=\"/dt/exercises\"]')";
      await waitFor(directory + "?.textContent.trim() === 'View exercises'");
      await checkLayout();
      await run(directory + '.focus()');
      assert(await run('return document.activeElement === ' + directory), 'View exercises did not receive focus');
      await press('\uE007');
      await waitFor("location.pathname === '/dt/exercises' && document.querySelector('app-exercises')");
      await waitFor(current + "?.getAttribute('href') === '/dt/exercises'");
      console.log('PASS Firefox ESR dashboard landing and keyboard navigation to Exercises at 200% zoom.');
      if (fixture) {
        const search = '.catalogue-filters input[type=search]';
        const north = ".exercise-row[data-exercise=EX-NORTH-01]";
        const count = n => "document.querySelectorAll('.exercise-row').length === " + n;
        await waitFor(count(4));
        await checkLayout();
        await capture('planner-cards');
        await type(search, 'EX-NORTH-01');
        await waitFor(count(1) + " && document.querySelector('" + north + "')");
        await enter("document.querySelector('" + north + " .guide-link')");
        await waitFor("document.querySelector('dialog.guide-panel[open] .instructions a')");
        await checkLayout();
        await capture('planner-guide');
        await press('\uE00C');
        await waitFor("!document.querySelector('dialog.guide-panel[open]')");
        await enter("document.querySelector('.catalogue-filters button.secondary-action:enabled')");
        await waitFor(count(4) + " && document.activeElement === document.querySelector('" + search + "')");
        for (const layout of ['List', 'Cards']) {
          const control = "document.querySelector('.layout-switch button[aria-label=" + layout + "]')";
          await enter(control);
          await waitFor(control + ".getAttribute('aria-pressed') === 'true' && " + count(4));
          await checkLayout();
        }
        console.log('PASS Firefox ESR 200% zoom, scoped catalogue, search, guide, focus return and layout switch.');
      }
      const open = async (code, label) => {
        await waitFor("document.querySelectorAll('.exercise-row').length >= 2");
        await checkLayout();
        // Compact links show Picture or Training and keep their full accessible names.
        await run("const row = [...document.querySelectorAll('.exercise-row')].find(r => r.innerText.includes(" +
          JSON.stringify(code) + ")); [...row.querySelectorAll('a')].find(a => a.getClientRects().length && " +
          "(a.getAttribute('aria-label') || a.innerText.trim()) === " +
          JSON.stringify(label) + ").focus()");
        await press('\uE007');
      };
      await open('EX-NORTH-01', 'Open picture');
      await waitFor("document.querySelector('.picture-table')?.innerText.includes('TF-02')");
      await checkLayout();
      await run("[...document.querySelectorAll('.picture-table tbody tr')].find(r => r.innerText.includes('TF-02')).querySelector('button').focus()");
      await press('\uE007');
      await waitFor("document.querySelector('.evidence-stack')?.innerText.includes('TF-02')");
      await checkLayout();
      await capture('planner-evidence');
      const pictureUrl = new URL(await run('return location.href'));
      for (const [label, page] of [
        ['Baselines', 'app-baselines'], ['Plan options', 'app-option-list'], ['Simulation runs', 'app-runs'],
        ['Compare results', 'app-comparison-list'], ['Decisions', 'app-decision-list'],
        ['Decision review', 'app-review-page'],
      ]) {
        await openNavigation();
        const link = "[...document.querySelectorAll('nav.areas a')].find(e => e.getClientRects().length && e.getAttribute('aria-label')?.startsWith(" +
          JSON.stringify(label + " ·") + "))";
        await waitFor(link);
        await run(link + '.focus()');
        assert(await run('return document.activeElement === ' + link), 'Keyboard focus did not reach ' + label);
        await press('\uE007');
        await waitFor("document.querySelector('" + page + "')");
        if (fixture && page === 'app-baselines') {
          await waitFor("document.querySelector('app-baselines .intro button.primary:enabled')");
        }
        await checkLayout();
      }
      console.log('PASS Firefox ESR keyboard access to planning, approval history and review at 200% zoom.');
      await call(session + '/url', { url: origin + '/dt/exercises' });
      await open('EX-YARD-01', 'Training areas');
      await waitFor("document.body.innerText.includes('53 of 53 items')");
      await checkLayout();
      assert(await run("return document.body.innerText.includes('FICTIONAL SCENARIO')"));
      await run("[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Yard tour · Scripted').focus()");
      await press('\uE007');
      await waitFor("document.querySelector('input[type=range]')");
      await checkLayout();
      assert.equal(await run("return document.querySelector('app-geography .actions select').value"), '1');
      await openNavigation();
      // A selected exercise must carry its generation into the gallery.
      // Looking for the unscoped route would miss the real workspace link.
      const sceneUrl = new URL(await run('return location.href'));
      const combat = "document.querySelector('nav.areas a[aria-label=\"3D Combat\"]')";
      await waitFor(combat + '?.getClientRects().length');
      const target = new URL(await run('return ' + combat + '.href'));
      assert.equal(target.origin, sceneUrl.origin);
      assert.match(sceneUrl.pathname, /^\/dt\/exercises\/[^/]+\/geography$/);
      assert.equal(target.pathname, sceneUrl.pathname.replace(/\/geography$/, '/combat'));
      const generation = sceneUrl.searchParams.get('generation');
      assert(generation);
      assert.deepEqual(target.searchParams.getAll('generation'), [generation]);
      await run(combat + '.focus()');
      assert(await run('return document.activeElement === ' + combat), '3D Combat did not receive focus');
      await press('\uE007');
      await waitFor("document.querySelector('app-combat .choice:enabled')");
      assert.equal(await run('return location.pathname'), target.pathname);
      assert.equal(await run("return new URL(location.href).searchParams.get('generation')"), generation);
      await checkLayout();
      await run("document.querySelector('app-combat summary').focus()");
      await press('\uE007');
      await waitFor("document.querySelector('app-combat details[open] ol')");
      await run("document.querySelector('app-combat .choice:enabled').focus()");
      await press('\uE007');
      await waitFor("document.querySelector('app-combat .history button')");
      await waitFor("document.querySelector('app-combat .earned')?.textContent.includes('No points')");
      await checkLayout();
      await capture('planner-practice');
      console.log('PASS Firefox ESR 200% zoom, 3D Combat guide, move and first result using the keyboard.');
      await signOut();
      console.log('PASS Firefox ESR 200% zoom, exercise selection, keyboard evidence, both banners and Yard playback.');
      if (fixture) {
        // These three fixtures each have one North Hall grant. Verify no Yard
        // scope or planner controls survive the previous authenticated session.
        for (const name of ['decision-owner', 'reviewer', 'viewer']) {
          await signIn(name, fixture);
          await waitFor("location.pathname === '/dt/dashboard'");
          await enter(directory);
          await waitFor("document.querySelector('.exercise-row[data-exercise=EX-NORTH-01]')");
          assert.equal(await run("return document.querySelectorAll('.exercise-row').length"), 1);
          await enter("document.querySelector('.exercise-row a[aria-label=\"Open picture\"]')");
          await waitFor("document.querySelector('.picture-table')?.innerText.includes('TF-02')");
          const opened = new URL(await run('return location.href'));
          assert.equal(opened.pathname, pictureUrl.pathname);
          assert.equal(opened.searchParams.get('generation'), pictureUrl.searchParams.get('generation'));
          await checkLayout();
          await enter("document.querySelector('.picture-heading .refresh a')");
          await waitFor("document.querySelector('app-baselines .plan-empty')");
          assert(await run("return !document.querySelector('app-baselines .intro button.primary')"));
          await checkLayout();
          await capture(name);
          await call(session + '/refresh', {});
          await waitFor("document.querySelector('app-baselines .plan-empty')");
          assert(await run("return !document.querySelector('app-baselines .intro button.primary')"));
          await checkLayout();
          await signOut();
          console.log('PASS Firefox ESR', name, 'single exercise, read-only baselines, reload and sign-out.');
        }
      }
    }
  }
} finally {
  if (session) await call(session, undefined, 'DELETE').catch(() => {});
  driver.kill();
}
