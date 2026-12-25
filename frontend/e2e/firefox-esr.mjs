// An unmodified Firefox ESR binary requires GeckoDriver, not Playwright's patched Firefox.
import { spawn } from 'node:child_process';
import { setTimeout as pause } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, writeFile, rm, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createServer } from 'node:net';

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
  windowsHide: true, stdio: 'inherit',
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
    'moz:firefoxOptions': { binary, args: ['-headless'], prefs: {
      'intl.accept_languages': 'en-US, en',
      'browser.shell.checkDefaultBrowser': false,
      'network.captive-portal-service.enabled': false,
      'network.connectivity-service.enabled': false,
      'datareporting.healthreport.uploadEnabled': false,
    } },
  } } });
  session = '/session/' + sessionId;
  const run = (script) => call(session + '/execute/sync', { script, args: [] });
  const waitFor = async (script) => {
    for (let i = 0; i < 120; i++) {
      if (await run('return !!(' + script + ')')) return;
      await pause(100);
    }
    throw new Error('Condition did not become true: ' + script);
  };
  console.log('ESR session ready', capabilities.browserVersion);
  await call(session + '/url', { url });
  await waitFor("document.querySelector('tbody tr')");
  const text = await run('return document.body.innerText');
  for (const word of ['SYNTHETIC DATA · DEMONSTRATION', 'Local API', '75 staff-minutes', '120 staff-minutes', 'Unknown']) {
    assert(text.includes(word), 'Missing ' + word);
  }
  await run("document.querySelector('tbody button').click()");
  await waitFor("document.querySelector('[role=dialog]')?.innerText.includes('1.25 staff-hours')");
  const addresses = await run("return performance.getEntriesByType('resource').map(r => new URL(r.name).origin)");
  assert(addresses.every((origin) => origin === new URL(url).origin));
  assert(await run('return document.documentElement.scrollWidth <= window.innerWidth'));
  console.log('PASS Firefox ESR', capabilities.browserVersion, 'English shell, synthetic origin, null, effort details, loopback-only resources and normal-width layout.');

  // Exercise Firefox's own page zoom in this disposable profile.
  const initial = await run('return [window.innerWidth, window.devicePixelRatio]');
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
            browser.tabs.setZoom(tab.id, 2);
          }
        }
      });`);
    const id = await call(session + '/moz/addon/install', {path: extension, temporary: true});
    try {
      await waitFor('window.devicePixelRatio >= ' + (initial[1] * 1.99));
    } finally {
      await call(session + '/moz/addon/uninstall', {id});
    }
  } finally {
    await rm(join(extension, 'manifest.json'), {force: true});
    await rm(join(extension, 'zoom.js'), {force: true});
    await rmdir(extension);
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
} finally {
  if (session) await call(session, undefined, 'DELETE').catch(() => {});
  driver.kill();
}
