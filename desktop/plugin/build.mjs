// Bundle the plugin's MCP server (plugin/src/main.ts -> plugin/dist/server.mjs) and stage what
// ZCode installs: the manifest, the server bundle and the built app (dist/ + dist-server/).
// Source, node_modules and dev tooling never leave this folder.
//   node plugin/build.mjs                    bundle + refresh the release copy
//   node plugin/build.mjs --release=<dir>    stage somewhere else
//   node plugin/build.mjs --no-stage         bundle only
import { copyFile, cp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const pluginDir = resolve(dirname(fileURLToPath(import.meta.url)));
const desktopDir = resolve(pluginDir, '..');
const outfile = join(pluginDir, 'dist', 'server.mjs');
// The marketplace ZCode already knows reads this copy: <repo>/../../plugins/telacanvas-release,
// next to marketplace.json and storydesk-release.
const defaultRelease = resolve(desktopDir, '..', '..', 'plugins', 'telacanvas-release');

const args = process.argv.slice(2);
const flagValue = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const releaseDir = flagValue('--release') ?? defaultRelease;
const stage = !args.includes('--no-stage');

/** The two pieces of the desktop build the plugin carries along. */
const APP_PIECES = [
  ['dist', 'dist/index.html'],
  ['dist-server', 'dist-server/server.mjs'],
];

async function exists(file) {
  try {
    await stat(file);
    return true;
  } catch {
    return false;
  }
}

async function stageRelease() {
  for (const [, probe] of APP_PIECES) {
    if (!(await exists(join(desktopDir, probe)))) {
      throw new Error('desktop 还没有构建出来：先在 desktop 里 npm run build，再构建插件。');
    }
  }
  await mkdir(releaseDir, { recursive: true });
  // The app copy is this script's alone: start it over so a rebuild leaves no stale chunks behind.
  await rm(join(releaseDir, 'app'), { recursive: true, force: true });
  for (const file of ['.zcode-plugin/plugin.json', 'dist/server.mjs', 'README.md']) {
    await mkdir(dirname(join(releaseDir, file)), { recursive: true });
    await copyFile(join(pluginDir, file), join(releaseDir, file));
  }
  for (const [dir] of APP_PIECES) {
    await cp(join(desktopDir, dir), join(releaseDir, 'app', dir), { recursive: true });
  }
  await copyFile(join(desktopDir, '..', 'LICENSE'), join(releaseDir, 'LICENSE'));
  const manifest = JSON.parse(await readFile(join(pluginDir, '.zcode-plugin', 'plugin.json'), 'utf8'));
  await writeFile(
    join(releaseDir, 'package.json'),
    `${JSON.stringify({ name: manifest.name, version: manifest.version, private: true, type: 'module' }, null, 2)}\n`,
  );
  console.log(`plugin ${manifest.version} staged → ${releaseDir}`);
}

const started = Date.now();
await mkdir(dirname(outfile), { recursive: true });
await build({
  entryPoints: [join(pluginDir, 'src', 'main.ts')],
  outfile,
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node22',
  sourcemap: false,
  legalComments: 'none',
  absWorkingDir: pluginDir,
  logLevel: 'warning',
  charset: 'utf8',
});
const bytes = (await stat(outfile)).size;
console.log(`plugin server bundle: plugin/dist/server.mjs (${(bytes / 1024).toFixed(1)} KB) in ${Date.now() - started} ms`);
if (stage) await stageRelease();
