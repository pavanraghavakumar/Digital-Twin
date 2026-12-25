import { defineConfig } from '@playwright/test';
import { existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';

const external = process.env['AIMI_BASE_URL'];
// Each run owns its ephemeral logins. Never send test credentials to a supplied runtime.
if (!external) process.env['AIMI_E2E_SECRET'] ??= randomBytes(24).toString('hex');
// serve.py uses the same optional port so separate checkouts can run in parallel.
const port = process.env['AIMI_E2E_PORT'] ?? '18873';
if (!/^\d+$/.test(port) || Number(port) < 1024 || Number(port) > 65535) {
  throw new Error('Choose a local test port between 1024 and 65535.');
}
const baseURL = external ?? 'http://127.0.0.1:' + port;
if (new URL(baseURL).hostname !== '127.0.0.1') throw new Error('Use a loopback URL for the offline tests.');
const python = process.env['AIMI_PYTHON'] ?? resolve('../backend/.venv',
  process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
const chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const channel = process.env['AIMI_BROWSER'] ?? (existsSync(chrome) ? 'chrome' : undefined);

export default defineConfig({
  testDir: 'e2e', workers: 1, timeout: 60_000, expect: { timeout: 15_000 },
  reporter: 'list', forbidOnly: true,
  use: {
    baseURL, browserName: 'chromium', channel, headless: true, locale: 'en-US',
    viewport: { width: 1440, height: 900 }, screenshot: 'only-on-failure', trace: 'retain-on-failure',
  },
  webServer: external ? undefined : {
    command: '"' + python + '" e2e/serve.py', url: baseURL + '/api/v1/health', timeout: 90_000,
    reuseExistingServer: false,
  },
});
