// Where is Tela on this machine, and could it be installed here? Pure lookups over an injectable
// file system, so the search order can be tested without touching a real install. Nothing in this
// file writes, launches or downloads anything.

import { execFile } from 'node:child_process';
import { existsSync, readdirSync, statfsSync } from 'node:fs';
import { homedir, platform, totalmem } from 'node:os';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';
import type { LaunchMode, SetupHardware, SetupPlan } from '../core/contract';
import { pathKey } from './fsx';
import { badRequest } from './rpc';

export type PathExists = (path: string) => boolean;
export type RunProcess = (command: string, args: string[]) => Promise<string>;

export interface SetupFs {
  exists?: PathExists;
  listDir?: (dir: string) => string[];
}

/** Launcher scripts an install may carry, oldest name first. A prepared venv is preferred over all of them. */
export const LAUNCHER_BATS = ['启动TelaStudio.bat', '启动Tela创作中台.bat'] as const;

/** Compute capabilities the official prebuilt tela package is built for (RTX 30 / 40 / 50). */
export const SUPPORTED_ARCHS = [86, 89, 120];
/** Windows driver versions: CUDA 12.8 needs 572+, the CUDA 13 builds need 580+. */
export const MIN_DRIVER_CU128 = 572;
export const MIN_DRIVER_CU134 = 580;
/** Room the official README asks for: 40 GB for models; less than MIN_FREE_GB cannot even hold the two packages. */
export const WARN_FREE_GB = 40;
export const MIN_FREE_GB = 8;
export const MIN_VRAM_GB = 6;

export interface InstallFacts {
  dir: string;
  exists: boolean;
  /** studio/app.py is there: the one thing "a Studio install" means. */
  valid: boolean;
  /** bin/tela.exe (or tela/tela.exe, bin/tela); null when the engine package is missing. */
  enginePath: string | null;
  /** studio/.venv/Scripts/python.exe: the launch that never touches a system Python. */
  pythonExe: string | null;
  /** Launcher scripts present, as file names. */
  bats: string[];
  /** run_tela.py is there. */
  runScript: boolean;
  /** python_embeded/python.exe, left by the official bootstrap. */
  embeddedPython: boolean;
}

export function describeInstall(dir: string, fs: SetupFs = {}): InstallFacts {
  const exists = fs.exists ?? existsSync;
  const at = (...parts: string[]) => exists(join(dir, ...parts));
  const enginePath = [join(dir, 'bin', 'tela.exe'), join(dir, 'tela', 'tela.exe'), join(dir, 'bin', 'tela')].find((p) => exists(p)) ?? null;
  return {
    dir,
    exists: exists(dir),
    valid: at('studio', 'app.py'),
    enginePath,
    pythonExe: at('studio', '.venv', 'Scripts', 'python.exe') ? join(dir, 'studio', '.venv', 'Scripts', 'python.exe') : null,
    bats: LAUNCHER_BATS.filter((b) => at(b)),
    runScript: at('run_tela.py'),
    embeddedPython: at('python_embeded', 'python.exe'),
  };
}

/** How the canvas launches this install; null when there is nothing it knows how to run. */
export function launchModeOf(facts: InstallFacts | null): LaunchMode | null {
  if (!facts?.valid) return null;
  if (facts.pythonExe) return 'venv';
  if (facts.bats.length) return 'bat';
  return facts.runScript ? 'py' : null;
}

/** The more complete an install, the better: a prepared venv beats a bare checkout. */
export function completenessOf(facts: InstallFacts): number {
  return (facts.pythonExe ? 8 : 0) + (facts.bats.length ? 4 : 0) + (facts.runScript ? 2 : 0) + (facts.enginePath ? 1 : 0);
}

/** Parent folders, relative to each drive root, that people keep AI tools in. */
const DRIVE_ROOTS = ['', 'AI', 'AIGC', 'small model', 'tools', 'Apps'];
const FOLDER_NAMES = ['Tela', 'Tela-H3-Studio'];
const HOME_ROOTS = ['', 'AI', 'Desktop', 'Downloads', 'Documents'];
/** The search is a few hundred stat calls at most, never a disk walk. */
const MAX_CANDIDATES = 160;

/**
 * Drive letters that exist right now, as bare letters ("D"); empty off Windows. The system, temp
 * and profile drives come first: tools tend to live where the user already keeps files.
 */
export function fixedDrives(exists: PathExists = existsSync, env: Record<string, string | undefined> = process.env): string[] {
  if (platform() !== 'win32') return [];
  const letters = new Set<string>();
  // The system, temp and profile drives first: tools tend to live where the user already keeps files.
  for (const key of ['SystemDrive', 'TEMP', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA']) {
    const m = /^([A-Za-z]):/.exec(env[key] ?? '');
    if (m) letters.add(m[1].toUpperCase());
  }
  for (let c = 67; c <= 90; c++) letters.add(String.fromCharCode(c));
  return [...letters].filter((letter) => exists(`${letter}:\\`));
}

/** Every folder that is worth a look, in search order. `drives` are bare letters. */
export function candidateDirs(opts: { drives?: string[]; home?: string; exists?: PathExists; env?: Record<string, string | undefined> } = {}): string[] {
  const exists = opts.exists ?? existsSync;
  const home = opts.home ?? homedir();
  const drives = opts.drives ?? fixedDrives(exists, opts.env);
  const out: string[] = [];
  const push = (...parts: string[]) => {
    const dir = join(...parts);
    if (out.length < MAX_CANDIDATES && !out.some((x) => pathKey(x) === pathKey(dir))) out.push(dir);
  };
  for (const drive of drives) for (const root of DRIVE_ROOTS) for (const name of FOLDER_NAMES) push(`${drive}:\\`, root, name);
  for (const root of HOME_ROOTS) for (const name of FOLDER_NAMES) push(home, root, name);
  return out;
}

/** `...\\bin\\tela.exe` is inside the install; `...\\Tela\\tela.exe` already is it. */
function dirOfTelaExe(exe: string): string {
  const dir = dirname(exe);
  return basename(dir).toLowerCase() === 'bin' ? dirname(dir) : dir;
}

/** Install folders the environment points at: TELA_ROOT, TELA_EXE, and any PATH entry holding tela.exe. */
export function envInstallDirs(env: Record<string, string | undefined> = process.env, exists: PathExists = existsSync): string[] {
  const out: string[] = [];
  const add = (dir: string) => {
    if (dir && isAbsolute(dir) && !out.some((x) => pathKey(x) === pathKey(dir))) out.push(dir);
  };
  const root = (env.TELA_ROOT ?? '').trim().replace(/^"|"$/g, '');
  if (root) add(root);
  const exe = (env.TELA_EXE ?? '').trim().replace(/^"|"$/g, '');
  if (exe) add(dirOfTelaExe(exe));
  for (const part of (env.PATH ?? '').split(';')) {
    const p = part.trim().replace(/^"|"$/g, '');
    if (p && exists(join(p, 'tela.exe'))) add(dirOfTelaExe(join(p, 'tela.exe')));
  }
  return out;
}

export interface FindOptions extends SetupFs {
  settings?: { studioDir: string | null };
  env?: Record<string, string | undefined>;
  home?: string;
  drives?: string[];
}

export interface FoundInstall {
  dir: string;
  source: 'settings' | 'candidate' | 'env';
  facts: InstallFacts;
  /** Other valid installs seen on this machine. */
  others: InstallFacts[];
  /** Settings name a folder that is not a valid install (moved or deleted). */
  settingsInvalid: boolean;
}

/**
 * The install the canvas should use: the one in settings when it is valid; otherwise the most
 * complete one among the common folders; otherwise one the environment points at. Every valid
 * install seen on the way is reported in `others`.
 */
export function findStudioInstall(opts: FindOptions = {}): FoundInstall | null {
  const exists = opts.exists ?? existsSync;
  const env = opts.env ?? process.env;
  const settingsDir = opts.settings?.studioDir?.trim() || null;
  const fromSettings = settingsDir ? describeInstall(settingsDir, { exists }) : null;
  const found: InstallFacts[] = [];
  const seen = new Set<string>();
  const add = (facts: InstallFacts) => {
    if (!facts.valid) return;
    const key = pathKey(facts.dir);
    if (seen.has(key)) return;
    seen.add(key);
    found.push(facts);
  };
  if (fromSettings) add(fromSettings);
  const candidates = candidateDirs({ drives: opts.drives, home: opts.home, exists, env });
  for (const dir of candidates) add(describeInstall(dir, { exists }));
  const fromEnv = envInstallDirs(env, exists);
  for (const dir of fromEnv) add(describeInstall(dir, { exists }));
  if (!found.length) return null;

  const settingsValid = fromSettings?.valid === true;
  const pick = settingsValid ? (fromSettings as InstallFacts) : [...found].sort((a, b) => completenessOf(b) - completenessOf(a))[0];
  const key = pathKey(pick.dir);
  const source: FoundInstall['source'] = settingsValid
    ? 'settings'
    : fromEnv.some((d) => pathKey(d) === key)
      ? 'env'
      : 'candidate';
  return { dir: pick.dir, source, facts: pick, others: found.filter((f) => f !== pick), settingsInvalid: !!settingsDir && !settingsValid };
}

/**
 * What installing into the folder the user picked would mean. An existing install is reused, an
 * empty (or new) folder is filled, a folder with other things in it is left alone and a numbered
 * sibling is used instead. Nothing is ever deleted.
 */
export function planInstallDir(chosen: string, fs: SetupFs = {}): SetupPlan {
  const exists = fs.exists ?? existsSync;
  const listDir = fs.listDir ?? ((d: string) => {
    try {
      return readdirSync(d);
    } catch {
      return [];
    }
  });
  const picked = chosen.trim().replace(/^"|"$/g, '');
  if (!picked || !isAbsolute(picked)) throw badRequest('请选择一个完整的文件夹路径');
  const reuse = (dir: string): SetupPlan => ({ kind: 'reuse', dir, message: `「${dir}」已经是一套 Tela，直接接入，不会重新下载。` });
  if (describeInstall(picked, { exists }).valid) return reuse(picked);
  const target = join(picked, 'Tela');
  const facts = describeInstall(target, { exists });
  if (facts.valid) return reuse(target);
  if (facts.exists && listDir(target).length > 0) {
    for (let i = 2; i < 100; i++) {
      const alt = join(picked, `Tela-${i}`);
      const altFacts = describeInstall(alt, { exists });
      if (altFacts.valid) return reuse(alt);
      if (!altFacts.exists || listDir(alt).length === 0) {
        return { kind: 'renamed', dir: alt, requested: target, message: `「${target}」里已经有别的东西，不会动它；改装到「${alt}」。` };
      }
    }
    throw badRequest(`「${picked}」下面 Tela 到 Tela-99 都被占用了，请换一个位置。`);
  }
  return { kind: 'fresh', dir: target, message: `装到「${target}」。` };
}

// ---------------------------------------------------------------------------
// Hardware
// ---------------------------------------------------------------------------

const GB = 2 ** 30;
const gb = (bytes: number) => Math.round((bytes / GB) * 10) / 10;

/** Compute capability by GPU family, for drivers whose nvidia-smi cannot report it: 50 → 120, 40 → 89, 30 → 86, 20 / 16 → 75, 10 → 61. */
export function gpuArchOf(name: string): number | null {
  const rtx = /rtx\s*([1-5])0\d{2}/.exec(name.toLowerCase());
  if (rtx) return { '5': 120, '4': 89, '3': 86, '2': 75, '1': 61 }[rtx[1]] ?? null;
  if (/gtx\s*16\d{2}/.test(name.toLowerCase())) return 75;
  if (/gtx\s*10\d{2}/.test(name.toLowerCase()) || /titan x/.test(name.toLowerCase())) return 61;
  return null;
}

/** `compute_cap` prints "8.6"; the architecture is named sm_86. */
export function archOfComputeCap(text: string): number | null {
  const raw = text.trim();
  if (!raw) return null;
  const value = raw.includes('.') ? Math.round(Number(raw) * 10) : Number(raw);
  return Number.isInteger(value) && value > 0 ? value : null;
}

/** The tela package this driver can run; null when it is too old for either. */
export function cudaPackageFor(driver: string): 'cu128' | 'cu134' | null {
  const major = Number.parseInt(driver, 10);
  if (!Number.isFinite(major)) return null;
  if (major >= MIN_DRIVER_CU134) return 'cu134';
  return major >= MIN_DRIVER_CU128 ? 'cu128' : null;
}

export interface GpuFacts {
  name: string;
  vramTotalGb: number;
  vramFreeGb: number;
  driver: string;
  arch: number | null;
}

async function runProcess(command: string, args: string[]): Promise<string> {
  const { stdout } = await promisify(execFile)(command, args, { windowsHide: true, timeout: 3500, maxBuffer: 64 * 1024 });
  return stdout;
}

/** First GPU as nvidia-smi tells it; null without an NVIDIA driver. The capability is asked for, and read off the name when the driver cannot say. */
export async function queryGpu(run: RunProcess = runProcess): Promise<GpuFacts | null> {
  const bin = platform() === 'win32' ? join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'nvidia-smi.exe') : 'nvidia-smi';
  const query = (fields: string) => run(bin, ['--query-gpu=' + fields, '--format=csv,noheader,nounits']);
  let stdout: string;
  try {
    stdout = await query('name,memory.total,memory.free,driver_version,compute_cap');
  } catch {
    try {
      stdout = await query('name,memory.total,memory.free,driver_version');
    } catch {
      return null;
    }
  }
  const cols = stdout.trim().split(/\r?\n/)[0].split(',').map((s) => s.trim());
  const name = cols[0];
  const total = Number(cols[1]);
  const free = Number(cols[2]);
  if (!name || !(total > 0) || !Number.isFinite(free)) return null;
  const arch = cols.length > 4 ? archOfComputeCap(cols[4]) ?? gpuArchOf(name) : gpuArchOf(name);
  return { name, vramTotalGb: gb(total * 2 ** 20), vramFreeGb: gb(free * 2 ** 20), driver: cols[3] ?? '', arch };
}

export async function hardwareReport(run?: RunProcess): Promise<SetupHardware> {
  const gpu = await queryGpu(run);
  const arch = gpu?.arch ?? null;
  return {
    gpu: gpu ? { name: gpu.name, vramTotalGb: gpu.vramTotalGb, vramFreeGb: gpu.vramFreeGb } : null,
    driver: gpu?.driver ?? '',
    arch,
    archSupported: arch === null ? null : SUPPORTED_ARCHS.includes(arch),
    cudaPackage: gpu ? cudaPackageFor(gpu.driver) : null,
    ramGb: gb(totalmem()),
  };
}

export function judgeHardware(h: SetupHardware): { ok: boolean; cudaPackage: 'cu128' | 'cu134' | null; blockers: string[]; warnings: string[] } {
  const blockers: string[] = [];
  const warnings: string[] = [];
  if (!h.gpu) {
    blockers.push('没有检测到 NVIDIA 显卡（或者显卡驱动没装好）。Tela 引擎需要 RTX 30 / 40 / 50 系显卡，不能装。');
  } else {
    if (h.archSupported === false) blockers.push(`显卡「${h.gpu.name}」的架构是 sm_${h.arch}，官方预编译引擎只支持 RTX 30 / 40 / 50 系（sm_86 / sm_89 / sm_120），不能一键装。`);
    if (h.archSupported === null) warnings.push(`认不出显卡「${h.gpu.name}」属于哪一代，装好后请在 Studio 里确认能不能生成。`);
    if (h.cudaPackage === null) blockers.push(`显卡驱动 ${h.driver || '版本读不出来'} 太旧：至少要 572，推荐 580 以上。请先到 NVIDIA 官网更新驱动，再回来装。`);
    if (h.gpu.vramTotalGb < MIN_VRAM_GB) warnings.push(`显存只有 ${h.gpu.vramTotalGb} GB，官方建议 6 GB 起步，只能跑小尺寸、短时长。`);
  }
  if (h.ramGb > 0 && h.ramGb <= 32) warnings.push(`内存 ${h.ramGb} GB：官方建议 32 GB 以下的电脑把 Windows 虚拟内存调到 45–65 GB（放固态硬盘上），跑视频更稳。`);
  return { ok: blockers.length === 0, cudaPackage: h.cudaPackage, blockers, warnings };
}

/** Free space on the drive `dir` lives on (GB), or null when there is no such drive. */
export function freeGbOf(dir: string | null | undefined): number | null {
  if (!dir) return null;
  try {
    const s = statfsSync(driveRootOf(dir));
    return gb(s.bavail * s.bsize);
  } catch {
    return null;
  }
}

/** `E:\small model\Tela` → `E:\`; elsewhere the folder itself. */
export function driveRootOf(dir: string): string {
  const m = /^([A-Za-z]:[\\/])/.exec(dir);
  return m ? m[1] : dir;
}

/** The drive (a bare letter) with the most free space: where an install goes when no folder is chosen. */
export function roomiestDrive(drives: string[]): { dir: string; freeGb: number } | null {
  let best: { dir: string; freeGb: number } | null = null;
  for (const letter of drives) {
    const freeGb = freeGbOf(`${letter}:\\`);
    if (freeGb !== null && (!best || freeGb > best.freeGb)) best = { dir: `${letter}:\\`, freeGb };
  }
  return best;
}
