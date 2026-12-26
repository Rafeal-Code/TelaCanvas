// Bundle the host service: server/main.ts -> dist-server/server.mjs
// ESM, Node 22+, no sourcemap, no legal comments. Node builtins stay external.
import { existsSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

export const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const outfile = join(root, 'dist-server', 'server.mjs');

export const bundleOptions = {
  entryPoints: [join(root, 'server', 'main.ts')],
  outfile,
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node22',
  sourcemap: false,
  legalComments: 'none',
  absWorkingDir: root,
  logLevel: 'warning',
  charset: 'utf8',
};

const isCli = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isCli) {
  await build(bundleOptions);
  if (!existsSync(outfile)) {
    console.error('build-server: bundle was not written');
    process.exit(1);
  }
  const bytes = statSync(outfile).size;
  console.log(`server bundle: dist-server/server.mjs (${(bytes / 1024).toFixed(1)} KB)`);
}
