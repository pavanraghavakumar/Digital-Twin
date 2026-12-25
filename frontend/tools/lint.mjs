import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';

function violations(source) {
  const issues = [];
  if (/\binnerHTML\b|\bbypassSecurityTrust\w*/i.test(source)) issues.push('unsafe DOM API');
  if (/\b(?:localStorage|sessionStorage|indexedDB)\b/.test(source)) issues.push('persistent browser state');
  if (/{{[^}]*\b(?:run|outcome)(?:\(\))?[?.]/i.test(source) && !/<app-basis-label\b/.test(source)) {
    issues.push('run or outcome values need an app-basis-label');
  }
  return issues;
}

assert.deepEqual(violations('<p>{{ run().value }}</p>'), ['run or outcome values need an app-basis-label']);
assert.deepEqual(violations('<div [innerHTML]="text"></div>'), ['unsafe DOM API']);
assert.deepEqual(violations('sanitizer.bypassSecurityTrustUrl(value)'), ['unsafe DOM API']);
assert.deepEqual(violations('<app-basis-label [basis]="run.basis" />{{ run.value }}'), []);

for (const name of await readdir('src', { recursive: true })) {
  if (!/\.(ts|html)$/.test(name) || /(?:\.spec|openapi)\.ts$/.test(name)) continue;
  const errors = violations(await readFile('src/' + name, 'utf8'));
  if (errors.length) {
    console.error(name + ': ' + errors.join(', '));
    process.exitCode = 1;
  }
}
