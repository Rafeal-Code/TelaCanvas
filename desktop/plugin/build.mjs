// Bundle the plugin's MCP server and its standalone / multi-harness helpers, then stage the
// release folder so it works as a ZCode plugin, a Claude Code plugin, a raw stdio MCP server
// for any harness, or a standalone browser app.
//   node plugin/build.mjs                      bundle + refresh the release copy
//   node plugin/build.mjs --release=<dir>      stage somewhere else (--release <dir> also works)
//   node plugin/build.mjs --no-stage           bundle only
import { chmod, copyFile, cp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const pluginDir = resolve(dirname(fileURLToPath(import.meta.url)));
const desktopDir = resolve(pluginDir, '..');
const defaultRelease = resolve(desktopDir, '..', '..', 'plugins', 'telacanvas-release');

const args = process.argv.slice(2);
const flagValue = (name) => {
  const inline = args.find((a) => a.startsWith(`${name}=`));
  if (inline !== undefined) return inline.slice(name.length + 1);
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

/** Pure-ASCII launcher scripts (non-ASCII inside .bat files corrupts paths on Windows code pages). */
const START_BAT = `@echo off
setlocal
set "NODE_EXE=node.exe"
where node.exe >nul 2>nul
if errorlevel 1 (
  if exist "D:\\nodejs\\node.exe" (
    set "NODE_EXE=D:\\nodejs\\node.exe"
  ) else (
    echo [TelaCanvas] Node.js was not found on PATH. Please install Node 22+ or edit NODE_EXE in this file.
    pause
    exit /b 1
  )
)
"%NODE_EXE%" "%~dp0standalone.mjs" %*
`;

const START_SH = `#!/usr/bin/env sh
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo "[TelaCanvas] Node.js not found. Install Node 22+ and try again."
  exit 1
fi
exec node ./standalone.mjs "$@"
`;

async function writeLaunchers(targetDir) {
  await writeFile(join(targetDir, 'start-canvas.bat'), START_BAT, 'utf8');
  for (const name of ['start-canvas.sh', 'start-canvas.command']) {
    const file = join(targetDir, name);
    await writeFile(file, START_SH, 'utf8');
    await chmod(file, 0o755).catch(() => undefined);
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
  for (const file of [
    '.zcode-plugin/plugin.json',
    '.claude-plugin/plugin.json',
    'dist/server.mjs',
    'README.md',
    'skills/telacanvas/SKILL.md',
  ]) {
    await mkdir(dirname(join(releaseDir, file)), { recursive: true });
    await copyFile(join(pluginDir, file), join(releaseDir, file));
  }
  // Standalone + multi-harness helpers live at the release root for convenience.
  await copyFile(join(pluginDir, 'dist', 'standalone.mjs'), join(releaseDir, 'standalone.mjs'));
  await copyFile(join(pluginDir, 'dist', 'setup-harness.mjs'), join(releaseDir, 'setup-harness.mjs'));
  await writeLaunchers(releaseDir);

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
const outDir = join(pluginDir, 'dist');
await mkdir(outDir, { recursive: true });

const common = {
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node22',
  sourcemap: false,
  legalComments: 'none',
  absWorkingDir: pluginDir,
  logLevel: 'warning',
  charset: 'utf8',
};

await build({
  ...common,
  entryPoints: [join(pluginDir, 'src', 'main.ts')],
  outfile: join(outDir, 'server.mjs'),
});
for (const [entry, out] of [
  ['standalone.ts', 'standalone.mjs'],
  ['setup-harness.ts', 'setup-harness.mjs'],
]) {
  await build({
    ...common,
    entryPoints: [join(pluginDir, 'src', entry)],
    outfile: join(outDir, out),
    banner: { js: '#!/usr/bin/env node' },
  });
}

for (const name of ['server.mjs', 'standalone.mjs', 'setup-harness.mjs']) {
  const bytes = (await stat(join(outDir, name))).size;
  console.log(`plugin bundle: plugin/dist/${name} (${(bytes / 1024).toFixed(1)} KB)`);
}
console.log(`plugin bundles built in ${Date.now() - started} ms`);
if (stage) await stageRelease();
