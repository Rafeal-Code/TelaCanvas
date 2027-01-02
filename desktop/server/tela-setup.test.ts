// Where Tela is looked for and how an install folder is chosen, over a fake file system.

import { describe, expect, it } from 'vitest';
import { archOfComputeCap, candidateDirs, completenessOf, cudaPackageFor, describeInstall, envInstallDirs, findStudioInstall, fixedDrives, gpuArchOf, judgeHardware, launchModeOf, planInstallDir } from './tela-setup';

/** A file system that knows only the paths it was given (case-insensitive, like Windows). */
function fakeFs(paths: string[], dirs: Record<string, string[]> = {}) {
  const set = new Set(paths.map((p) => p.toLowerCase()));
  const exists = (p: string) => set.has(p.toLowerCase());
  const listDir = (d: string) => dirs[d.toLowerCase()] ?? (exists(d) ? [] : []);
  return { exists, listDir, add: (...more: string[]) => more.forEach((p) => set.add(p.toLowerCase())) };
}

const install = (root: string, parts: string[]) => parts.map((p) => `${root}\\${p.replace(/\//g, '\\')}`);
const full = (root: string) => install(root, ['studio/app.py', 'bin/tela.exe', 'studio/.venv/Scripts/python.exe']);
const bare = (root: string) => install(root, ['studio/app.py']);

describe('fixedDrives', () => {
  it('lists the drive letters that exist, with the system and profile drives first', () => {
    const exists = (p: string) => ['C:\\', 'E:\\', 'X:\\'].includes(p);
    expect(fixedDrives(exists, { SystemDrive: 'C:', TEMP: 'D:\\tmp', USERPROFILE: 'C:\\Users\\a' })).toEqual(['C', 'E', 'X']);
  });
  it('is empty without any drive', () => {
    expect(fixedDrives(() => false, {})).toEqual([]);
  });
});

describe('candidateDirs', () => {
  it('covers the common folders one or two levels deep on every drive, then the home folder, without repeating', () => {
    const dirs = candidateDirs({ drives: ['D', 'E'], home: 'C:\\Users\\a', exists: () => true });
    expect(dirs).toContain('D:\\Tela');
    expect(dirs).toContain('E:\\AI\\Tela');
    expect(dirs).toContain('D:\\small model\\Tela-H3-Studio');
    expect(dirs).toContain('C:\\Users\\a\\Tela');
    expect(dirs).toContain('C:\\Users\\a\\Desktop\\Tela-H3-Studio');
    expect(new Set(dirs.map((d) => d.toLowerCase())).size).toBe(dirs.length);
    expect(dirs.length).toBeLessThanOrEqual(160);
    // Drive folders come before the home ones, and each drive in the order given.
    expect(dirs.indexOf('D:\\Tela')).toBeLessThan(dirs.indexOf('E:\\Tela'));
    expect(dirs.indexOf('E:\\Tela')).toBeLessThan(dirs.indexOf('C:\\Users\\a\\Tela'));
  });
});

describe('describeInstall', () => {
  it('sees the venv, the launcher scripts, the engine binary and the portable Python, each by its own file', () => {
    const root = 'E:\\small model\\Tela';
    const fs = fakeFs([...install(root, ['studio/app.py', 'bin/tela.exe', '启动TelaStudio.bat', 'run_tela.py', 'python_embeded/python.exe'])]);
    const facts = describeInstall(root, fs);
    expect(facts).toMatchObject({ dir: root, valid: true, enginePath: `${root}\\bin\\tela.exe`, pythonExe: null, bats: ['启动TelaStudio.bat'], runScript: true, embeddedPython: true });
    expect(launchModeOf(facts)).toBe('bat');
    fs.add(...install(root, ['studio/.venv/Scripts/python.exe', '启动Tela创作中台.bat']));
    const prepared = describeInstall(root, fs);
    expect(prepared.bats).toEqual(['启动TelaStudio.bat', '启动Tela创作中台.bat']);
    expect(prepared.pythonExe).toBe(`${root}\\studio\\.venv\\Scripts\\python.exe`);
    expect(launchModeOf(prepared)).toBe('venv');
    expect(completenessOf(prepared)).toBeGreaterThan(completenessOf(facts));
  });

  it('is not an install without studio/app.py, however much else is there', () => {
    const root = 'E:\\Tela';
    const facts = describeInstall(root, fakeFs(install(root, ['bin/tela.exe', 'run_tela.py'])));
    expect(facts.valid).toBe(false);
    expect(launchModeOf(facts)).toBeNull();
    // the engine may also sit in a tela/ sub-folder, as the Linux packages do under bin/
    expect(describeInstall(root, fakeFs(install(root, ['tela/tela.exe']))).enginePath).toBe(`${root}\\tela\\tela.exe`);
  });
});

describe('findStudioInstall', () => {
  const home = 'C:\\Users\\a';
  const known = 'E:\\small model\\Tela';

  it('settings win when they name a valid install; every other install seen is still reported', () => {
    const fs = fakeFs([...full(known), ...bare('D:\\AI\\Tela')]);
    const found = findStudioInstall({ settings: { studioDir: known }, exists: fs.exists, env: {}, drives: ['D', 'E'], home });
    expect(found).toMatchObject({ dir: known, source: 'settings', settingsInvalid: false });
    expect(found?.others.map((o) => o.dir)).toEqual(['D:\\AI\\Tela']);
  });

  it('without a valid settings folder, the most complete install among the common folders is used', () => {
    const fs = fakeFs([...bare('D:\\AI\\Tela'), ...full('E:\\AI\\Tela')]);
    const found = findStudioInstall({ settings: { studioDir: null }, exists: fs.exists, env: {}, drives: ['D', 'E'], home });
    expect(found).toMatchObject({ dir: 'E:\\AI\\Tela', source: 'candidate' });
    expect(found?.others.map((o) => o.dir)).toEqual(['D:\\AI\\Tela']);
  });

  it('a settings folder that is not an install (moved, deleted) does not hide an install elsewhere, and is flagged', () => {
    const fs = fakeFs([...full(known), 'E:\\']);
    const found = findStudioInstall({ settings: { studioDir: 'E:\\gone\\Tela' }, exists: fs.exists, env: {}, drives: ['E'], home });
    expect(found).toMatchObject({ dir: known, source: 'candidate', settingsInvalid: true });
  });

  it('TELA_ROOT, TELA_EXE and a PATH entry holding tela.exe count when nothing is in the common folders', () => {
    const fs = fakeFs([...full('F:\\apps\\mine\\tela'), 'F:\\']);
    const byRoot = findStudioInstall({ settings: { studioDir: null }, exists: fs.exists, env: { TELA_ROOT: `"F:\\apps\\mine\\tela"` }, drives: ['F'], home });
    expect(byRoot).toMatchObject({ dir: 'F:\\apps\\mine\\tela', source: 'env' });
    const byExe = findStudioInstall({ settings: { studioDir: null }, exists: fs.exists, env: { TELA_EXE: 'F:\\apps\\mine\\tela\\bin\\tela.exe' }, drives: [], home });
    expect(byExe).toMatchObject({ dir: 'F:\\apps\\mine\\tela', source: 'env' });
    fs.add('F:\\apps\\mine\\tela\\bin\\tela.exe');
    const byPath = findStudioInstall({ settings: { studioDir: null }, exists: fs.exists, env: { PATH: `C:\\Windows;F:\\apps\\mine\\tela\\bin` }, drives: [], home });
    expect(byPath).toMatchObject({ dir: 'F:\\apps\\mine\\tela', source: 'env' });
  });

  it('envInstallDirs strips bin/ and quotes, and ignores relative junk', () => {
    const noTela = (p: string) => !p.endsWith('tela.exe');
    expect(envInstallDirs({ TELA_ROOT: '"E:\\AI\\Tela"', TELA_EXE: 'E:\\AI\\Tela\\bin\\tela.exe', PATH: 'relative\\bin;C:\\Windows' }, noTela)).toEqual(['E:\\AI\\Tela']);
    expect(envInstallDirs({ TELA_EXE: 'tela.exe' }, noTela)).toEqual([]);
  });

  it('finds nothing when there is nothing', () => {
    expect(findStudioInstall({ settings: { studioDir: null }, exists: () => false, env: {}, drives: ['C:'], home })).toBeNull();
  });
});

describe('planInstallDir', () => {
  it('reuses the chosen folder when it already is a Tela, or holds one called Tela', () => {
    const root = 'D:\\AI\\Tela';
    const fs = fakeFs(bare(root));
    expect(planInstallDir(root, fs)).toEqual({ kind: 'reuse', dir: root, message: expect.stringContaining('直接接入') });
    expect(planInstallDir('D:\\AI', fs)).toMatchObject({ kind: 'reuse', dir: root });
  });

  it('installs into <chosen>\\Tela when that is new or empty', () => {
    const fs = fakeFs(['D:\\AI'], { 'd:\\ai': [] });
    expect(planInstallDir('D:\\AI', fs)).toEqual({ kind: 'fresh', dir: 'D:\\AI\\Tela', message: expect.stringContaining('D:\\AI\\Tela') });
    fs.add('D:\\AI\\Tela');
    expect(planInstallDir('"D:\\AI"', fs)).toMatchObject({ kind: 'fresh', dir: 'D:\\AI\\Tela' });
  });

  it('never touches a Tela folder that holds other things: it moves on to Tela-2, Tela-3…', () => {
    const fs = fakeFs(['D:\\AI\\Tela', 'D:\\AI\\Tela-2'], { 'd:\\ai\\tela': ['notes.txt'], 'd:\\ai\\tela-2': ['more.txt'] });
    const plan = planInstallDir('D:\\AI', fs);
    expect(plan).toEqual({ kind: 'renamed', dir: 'D:\\AI\\Tela-3', requested: 'D:\\AI\\Tela', message: expect.stringContaining('不会动它') });
  });

  it('refuses a relative or empty path', () => {
    expect(() => planInstallDir('', { exists: () => true })).toThrow(/完整的文件夹路径/);
    expect(() => planInstallDir('relative\\folder', { exists: () => true })).toThrow(/完整的文件夹路径/);
  });
});

describe('hardware', () => {
  it('reads the architecture from the GPU family when nvidia-smi cannot tell, and from compute_cap when it can', () => {
    expect(gpuArchOf('NVIDIA GeForce RTX 4060 Laptop GPU')).toBe(89);
    expect(gpuArchOf('NVIDIA GeForce RTX 5090')).toBe(120);
    expect(gpuArchOf('NVIDIA GeForce RTX 3050')).toBe(86);
    expect(gpuArchOf('NVIDIA GeForce RTX 2080 Ti')).toBe(75);
    expect(gpuArchOf('NVIDIA GeForce GTX 1660 SUPER')).toBe(75);
    expect(gpuArchOf('NVIDIA GeForce GTX 1080 Ti')).toBe(61);
    expect(gpuArchOf('NVIDIA TITAN V')).toBeNull();
    expect(archOfComputeCap('8.9')).toBe(89);
    expect(archOfComputeCap('12.0')).toBe(120);
    expect(archOfComputeCap('N/A')).toBeNull();
  });

  it('picks the CUDA package by driver: 580+ cu134, 572+ cu128, older none', () => {
    expect(cudaPackageFor('591.86')).toBe('cu134');
    expect(cudaPackageFor('580.88')).toBe('cu134');
    expect(cudaPackageFor('576.02')).toBe('cu128');
    expect(cudaPackageFor('566.36')).toBeNull();
    expect(cudaPackageFor('')).toBeNull();
  });

  it('judges: no GPU or an unsupported architecture or a stale driver blocks; small VRAM or RAM only warns', () => {
    const base = { gpu: { name: 'NVIDIA GeForce RTX 4060 Laptop GPU', vramTotalGb: 8, vramFreeGb: 6 }, driver: '591.86', arch: 89, archSupported: true, cudaPackage: 'cu134' as const, ramGb: 32 };
    expect(judgeHardware(base)).toEqual({ ok: true, cudaPackage: 'cu134', blockers: [], warnings: [expect.stringContaining('虚拟内存')] });
    expect(judgeHardware({ ...base, ramGb: 64 }).warnings).toEqual([]);
    expect(judgeHardware({ ...base, gpu: { ...base.gpu, vramTotalGb: 4 } }).warnings.join('\n')).toContain('显存只有 4 GB');
    expect(judgeHardware({ ...base, gpu: null, driver: '', arch: null, archSupported: null, cudaPackage: null }).ok).toBe(false);
    expect(judgeHardware({ ...base, arch: 61, archSupported: false }).blockers.join('\n')).toContain('sm_61');
    expect(judgeHardware({ ...base, arch: null, archSupported: null }).ok).toBe(true);
    expect(judgeHardware({ ...base, cudaPackage: null, driver: '566.36' }).blockers.join('\n')).toContain('566.36');
  });
});
