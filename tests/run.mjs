import { spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../', import.meta.url));
const suite = process.argv[2];
const directory = await mkdtemp(join(tmpdir(), 'theresa-tests-'));
try {
  const output = join(directory, 'tests.mjs');
  await build({
    absWorkingDir: root,
    entryPoints: [`tests/${suite}.test.mjs`],
    outfile: output,
    bundle: true,
    platform: 'node',
    format: 'esm',
    banner: { js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);' },
  });
  const result = spawnSync(process.execPath, ['--test', output], { cwd: root, stdio: 'inherit' });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} finally {
  await rm(directory, { recursive: true, force: true });
}
