import { spawnSync } from 'node:child_process';
import { lstatSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { constants, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Playwright can force-stop serve.py on Windows before TemporaryDirectory
// runs its cleanup. Own a separate parent for this run only, outside the
// server's process tree. Never scan the temp directory or reuse a supplied path.
const cli = fileURLToPath(import.meta.resolve('@playwright/test/cli'));
const parent = process.env.AIMI_BASE_URL ? null : realpathSync(tmpdir());
const root = parent && mkdtempSync(join(parent, 'aimi-playwright-'));
const owner = root && lstatSync(root, { bigint: true });
// Use the launcher's own environment to respect case-insensitive Windows keys.
if (root) {
  process.env.AIMI_E2E_RUN_DIR = root;
} else {
  delete process.env.AIMI_E2E_RUN_DIR;
  delete process.env.AIMI_E2E_SECRET;
}

function cleanRun() {
  if (!root) return;
  const current = lstatSync(root, { bigint: true, throwIfNoEntry: false });
  if (!current) return;
  if (dirname(root) !== parent || !current.isDirectory() || current.dev !== owner.dev ||
      current.ino !== owner.ino || realpathSync(root) !== root) {
    throw new Error('Refusing to remove a replaced Playwright run directory.');
  }
  // Windows may still be releasing SQLite handles as the server exits.
  rmSync(root, { recursive: true, force: true, maxRetries: 12, retryDelay: 100 });
}

try {
  const result = spawnSync(process.execPath, [cli, 'test', ...process.argv.slice(2)], { stdio: 'inherit' });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? (128 + (constants.signals[result.signal] ?? 0));
} finally {
  try {
    cleanRun();
  } catch (error) {
    console.error('Could not clean up the disposable Playwright store.', error);
    process.exitCode ||= 1;
  }
}
