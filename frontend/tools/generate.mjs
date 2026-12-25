import { createClient } from '@hey-api/openapi-ts';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const input = fileURLToPath(new URL('../../contracts/openapi.json', import.meta.url));
const target = fileURLToPath(new URL('../src/app/core/openapi.ts', import.meta.url));
const output = await mkdtemp(fileURLToPath(new URL('.api-gen-', import.meta.url)));
try {
  const contract = JSON.parse(await readFile(input, 'utf8'));
  await createClient({ input: contract, output, plugins: ['@hey-api/typescript'] });
  const source = (await readFile(join(output, 'types.gen.ts'), 'utf8')).replaceAll('\r\n', '\n');
  if (process.argv.includes('--check')) {
    if (source !== (await readFile(target, 'utf8')).replaceAll('\r\n', '\n')) {
      throw new Error('Generated API types have drifted. Review the API and run npm run generate.');
    }
  } else {
    await writeFile(target, source);
  }
} finally {
  await rm(output, { recursive: true });
}
