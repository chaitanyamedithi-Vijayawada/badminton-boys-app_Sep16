// Bundles every Supabase edge function (with its _shared imports) to catch
// syntax errors and duplicate declarations before they reach a deploy.
// A function that fails here would crash on boot in Supabase (503 for every call).
import { build } from 'esbuild';
import { readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const root = 'supabase/functions';
const names = readdirSync(root, { withFileTypes: true })
  .filter(d => d.isDirectory() && !d.name.startsWith('_'))
  .map(d => d.name)
  .filter(n => existsSync(join(root, n, 'index.ts')));

let failed = 0;
for (const name of names) {
  try {
    await build({
      entryPoints: [join(root, name, 'index.ts')],
      bundle: true,
      write: false,
      platform: 'neutral',
      format: 'esm',
      logLevel: 'silent',
      external: ['npm:*', 'jsr:*', 'https:*', 'node:*'],
    });
    console.log(`ok   ${name}`);
  } catch (e) {
    failed++;
    console.error(`FAIL ${name}`);
    for (const err of e.errors ?? [e]) {
      const loc = err.location ? `${err.location.file}:${err.location.line}:${err.location.column} ` : '';
      console.error(`     ${loc}${err.text ?? err.message}`);
    }
  }
}
console.log(`${names.length - failed}/${names.length} functions compile`);
process.exit(failed ? 1 : 0);
