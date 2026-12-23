// Guided install for round 06: build a read-only plan, then (only after an explicit confirmation)
// download the pinned upstream main-program archive, verify SHA-256 + structure, extract into an
// isolated staging directory next to the target and move it into place. Nothing here starts, stops
// or restarts any Studio process; existing folders are never overwritten.
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, rmdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { unzipSync } from 'fflate';
import { portOfUrl } from '../core/studioEnv';
import { buildStudioInstallPlan, formatBytes, UPSTREAM_STUDIO } from '../core/studioInstall';
import type { StudioInstallPlan, StudioInstallResult, StudioInstallSource, StudioInstallTargetCheck } from '../core/studioInstall';
import { defaultStatfs, looksLikeStudioInstall, readStudioInstallVersion } from './studioEnv';

const DOWNLOAD_TIMEOUT_MS = 120_000;
const CHECKSUM_TIMEOUT_MS = 20_000;
const MAX_ARCHIVE_ENTRIES = 5000;
const MAX_EXTRACTED_BYTES = 128 * 1024 * 1024;
const MAX_ZIP_BYTES = 64 * 1024 * 1024;

export interface StudioPlanOptions {
  dataDir: string;
  workspace: string;
  studio: { baseUrl: string; installDir: string; modelDir: string };
  targetDir?: string;
  source?: StudioInstallSource;
  now?: Date;
  statfsImpl?: (path: string) => { freeGb: number; path: string } | null;
  simulated?: boolean;
}

export interface StudioInstallOptions {
  plan: StudioInstallPlan;
  dataDir: string;
  workspace: string;
  source?: StudioInstallSource;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  log?: string[];
}

/** Default isolated folder for a plugin-managed install: under StoryDesk's own data dir. */
export function defaultStudioInstallTarget(dataDir: string, source: StudioInstallSource = UPSTREAM_STUDIO): string {
  return join(resolve(dataDir), 'studio', `TelaStudio-${source.version}`);
}

export function resolveInstallTarget(raw: string, workspace: string): string {
  const value = raw.trim();
  if (!value) return '';
  return isAbsolute(value) ? resolve(value) : resolve(workspace, value);
}

function existingStudioAncestor(targetPath: string): string | null {
  let cur = dirname(resolve(targetPath));
  for (let i = 0; i < 16; i++) {
    try {
      if (existsSync(cur) && statSync(cur).isDirectory() && looksLikeStudioInstall(cur)) return cur;
    } catch {
      /* unreadable ancestor: keep walking up */
    }
    const parent = dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return null;
}

/** Classify the chosen target folder without writing anything. */
export function checkStudioInstallTarget(targetPath: string): StudioInstallTargetCheck {
  const path = resolve(targetPath);
  if (!targetPath.trim()) return { path, status: 'invalid', message: '缺少目标目录。' };
  let st: ReturnType<typeof statSync> | null = null;
  try {
    st = statSync(path);
  } catch {
    st = null;
  }
  if (st) {
    if (!st.isDirectory()) return { path, status: 'invalid', message: '这个路径是一个文件，不是目录；请换一个新的目录。' };
    if (looksLikeStudioInstall(path)) {
      const version = readStudioInstallVersion(path);
      return {
        path,
        status: 'existing-studio',
        message: `已有 Tela Studio${version ? ` v${version}` : ''} 安装：不会覆盖，可以直接连接它并重新检测。`,
        existingVersion: version,
      };
    }
    let entries: string[];
    try {
      entries = readdirSync(path);
    } catch (e) {
      return { path, status: 'invalid', message: `无法读取这个目录：${e instanceof Error ? e.message : String(e)}` };
    }
    if (entries.length === 0) {
      return { path, status: 'existing-empty', message: '目标是一个空目录：只把主程序装进去，不覆盖其他文件。' };
    }
    return {
      path,
      status: 'existing-nonempty',
      message: `目录已存在且不是空的（${entries.length} 项）：不会写入或覆盖，请换一个新的独立目录。`,
    };
  }
  const inside = existingStudioAncestor(path);
  if (inside) {
    return { path, status: 'inside-studio', message: `目标在已有 Studio 目录里面（${inside}）：不会改动它，请换一个独立的新目录。` };
  }
  // the nearest existing ancestor must be a folder, not a file
  let cur = dirname(path);
  for (let i = 0; i < 16; i++) {
    try {
      const s = statSync(cur);
      if (!s.isDirectory()) return { path, status: 'invalid', message: `上级路径不是目录：${cur}` };
      break;
    } catch {
      const parent = dirname(cur);
      if (parent === cur) break;
      cur = parent;
    }
  }
  return { path, status: 'new', message: '新目录：将创建为独立安装目录。' };
}

/** Read-only install preview: source, version, licence, target, estimated space, deps, env, downloads. */
export function planStudioInstall(opts: StudioPlanOptions): StudioInstallPlan {
  const source = opts.source ?? UPSTREAM_STUDIO;
  const configured = (opts.studio.installDir || '').trim();
  const rawTarget = (opts.targetDir ?? '').trim() || configured || defaultStudioInstallTarget(opts.dataDir, source);
  const targetPath = resolveInstallTarget(rawTarget, opts.workspace) || defaultStudioInstallTarget(opts.dataDir, source);
  const targetCheck = checkStudioInstallTarget(targetPath);
  const port = portOfUrl(opts.studio.baseUrl) ?? 17860;
  let disk: { freeGb: number; path: string } | null = null;
  try {
    disk = (opts.statfsImpl ?? defaultStatfs)(targetPath);
  } catch {
    disk = null;
  }
  return buildStudioInstallPlan({
    targetPath,
    targetCheck,
    port,
    diskFreeGb: disk?.freeGb ?? null,
    diskPath: disk?.path ?? null,
    source,
    now: opts.now,
    simulated: opts.simulated,
  });
}

export function parseChecksumFile(text: string, fileName: string): string | null {
  for (const raw of text.split(/\r?\n/)) {
    const m = /^([0-9a-fA-F]{64})\s+\*?(.+?)\s*$/.exec(raw.trim());
    if (m && m[2] === fileName) return m[1].toLowerCase();
  }
  return null;
}

async function downloadBytes(
  url: string,
  fetchImpl: typeof fetch,
  timeoutMs: number,
  maxBytes: number,
  log: string[],
  what: string,
): Promise<Buffer> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    log.push(`${what}：GET ${url}`);
    let res: Response;
    try {
      res = await fetchImpl(url, { method: 'GET', signal: controller.signal });
    } catch (e) {
      const err = e as { name?: string; message?: string };
      if (err?.name === 'AbortError' || err?.name === 'TimeoutError') {
        throw new Error(`${what}超时（${Math.round(timeoutMs / 1000)} 秒）；目标目录没有改动，可以重试`);
      }
      const msg = (err?.message ?? String(e)).split('\n')[0].slice(0, 160);
      throw new Error(`${what}失败：${msg}；目标目录没有改动，可以重试`);
    }
    if (!res.ok) throw new Error(`${what}失败：HTTP ${res.status}；目标目录没有改动，可以重试`);
    let ab: ArrayBuffer;
    try {
      ab = await res.arrayBuffer();
    } catch (e) {
      const msg = (e instanceof Error ? e.message : String(e)).split('\n')[0].slice(0, 160);
      throw new Error(`${what}中断：${msg}；目标目录没有改动，可以重试`);
    }
    const buf = Buffer.from(ab);
    if (buf.length > maxBytes) throw new Error(`${what}失败：文件太大（${formatBytes(buf.length)}）；目标目录没有改动，可以重试`);
    return buf;
  } finally {
    clearTimeout(timer);
  }
}

function safeEntryParts(name: string): string[] | null {
  const norm = name.replace(/\\/g, '/').replace(/\/+$/, '');
  if (!norm) return null;
  if (norm.startsWith('/') || /^[a-zA-Z]:/.test(norm)) throw new Error(`压缩包里有不安全的路径（${name}）；已停止`);
  const parts = norm.split('/');
  if (parts.some((p) => !p || p === '..' || p === '.' || p.includes(':') || p.includes('\0'))) {
    throw new Error(`压缩包里有不安全的路径（${name}）；已停止`);
  }
  return parts;
}

/** Unpack into `staging` after validating every entry, then check the expected Studio layout + version. */
function extractVerifiedZip(bytes: Uint8Array, staging: string, source: StudioInstallSource, log: string[]): void {
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(bytes);
  } catch (e) {
    throw new Error(`解压失败：${e instanceof Error ? e.message : String(e)}；目标目录没有改动，可以重试`);
  }
  const names = Object.keys(entries);
  if (names.length > MAX_ARCHIVE_ENTRIES) throw new Error(`压缩包文件数过多（${names.length}）；已停止`);
  // validate all names and sizes before writing anything
  const files: { parts: string[]; data: Uint8Array }[] = [];
  let total = 0;
  for (const name of names) {
    if (name.endsWith('/')) continue;
    const data = entries[name]!;
    const parts = safeEntryParts(name);
    if (!parts) continue;
    total += data.length;
    if (total > MAX_EXTRACTED_BYTES) throw new Error('压缩包解压后体积异常；已停止');
    files.push({ parts, data });
  }
  const root = resolve(staging);
  for (const { parts, data } of files) {
    const dest = resolve(root, ...parts);
    if (dest !== root && !dest.startsWith(root + sep)) throw new Error('压缩包里有不安全的路径；已停止');
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, data);
  }
  log.push(`已解压 ${files.length} 个文件到临时目录（${formatBytes(total)}）`);
  if (!existsSync(join(root, 'studio', 'app.py'))) throw new Error('上游包里没有找到 studio/app.py，已停止；目标目录没有改动');
  if (!existsSync(join(root, 'LICENSE'))) throw new Error('上游包里没有找到 LICENSE，已停止；目标目录没有改动');
  if (!looksLikeStudioInstall(root)) throw new Error('解压后的目录不像 Tela Studio，已停止；目标目录没有改动');
  const version = readStudioInstallVersion(root);
  if (version !== source.version) {
    throw new Error(`上游包里的版本是 ${version ?? '未知'}，与核对的 v${source.version} 不一致，已停止；目标目录没有改动`);
  }
  log.push(`已核对主程序：studio/app.py STUDIO_VERSION=${version}`);
}

/** Create missing parent directories and return the ones we created (for rollback). */
function ensureDirTracked(dir: string): string[] {
  const created: string[] = [];
  const missing: string[] = [];
  let cur = resolve(dir);
  while (!existsSync(cur)) {
    missing.push(cur);
    const parent = dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  for (const d of missing.reverse()) {
    mkdirSync(d);
    created.push(d);
  }
  return created;
}

export async function executeStudioInstall(opts: StudioInstallOptions): Promise<StudioInstallResult> {
  const plan = opts.plan;
  const source = opts.source ?? plan.source ?? UPSTREAM_STUDIO;
  const fetchImpl = opts.fetchImpl ?? fetch;
  const log = opts.log ?? [];
  if (!plan.installable) throw new Error(plan.blockReason ?? '当前目标目录不能安装');
  const targetPath = resolve(plan.targetPath);
  const initial = checkStudioInstallTarget(targetPath);
  if (initial.status !== 'new' && initial.status !== 'existing-empty') {
    throw new Error(
      initial.status === 'existing-studio'
        ? '目标目录已有 Tela Studio，不会覆盖；请直接连接它并重新检测'
        : '目标目录现在不能写入（需要新目录或空目录）；请重新核对安装计划',
    );
  }
  const runTag = `${Date.now().toString(36)}-${randomBytes(4).toString('hex')}`;
  const tmpBase = join(resolve(opts.dataDir), 'studio-install-tmp');
  const tmpRun = join(tmpBase, runTag);
  const staging = join(dirname(targetPath), `.${basename(targetPath)}.installing-${runTag}`);
  let createdParents: string[] = [];
  let moved = false;
  try {
    mkdirSync(tmpRun, { recursive: true });

    // 1. upstream checksum file (must list the package with the exact SHA-256 pinned in this build)
    const shaBytes = await downloadBytes(source.shaUrl, fetchImpl, CHECKSUM_TIMEOUT_MS, 64 * 1024, log, '校验文件下载');
    const listed = parseChecksumFile(shaBytes.toString('utf8'), source.zipName);
    if (!listed) throw new Error(`上游校验文件里没有 ${source.zipName}；目标目录没有改动，可以重试`);
    if (listed !== source.zipSha256.toLowerCase()) {
      throw new Error('上游校验文件与插件核对时的 SHA-256 不一致，已停止（没有下载或解压程序包）');
    }
    log.push(`校验文件核对通过：${source.zipName} → ${listed}`);

    // 2. main-program archive (pinned size + SHA-256)
    const zipBytes = await downloadBytes(source.zipUrl, fetchImpl, opts.timeoutMs ?? DOWNLOAD_TIMEOUT_MS, MAX_ZIP_BYTES, log, '程序包下载');
    const actualSha = createHash('sha256').update(zipBytes).digest('hex');
    if (actualSha !== source.zipSha256.toLowerCase()) {
      throw new Error('下载到的程序包 SHA-256 不一致，已停止；目标目录没有改动，可以重试');
    }
    log.push(`程序包 SHA-256 核对通过：${actualSha}`);

    // 3. unpack into a sibling staging folder (same drive → rename is atomic), verify structure + version
    createdParents = ensureDirTracked(dirname(targetPath));
    if (existsSync(staging)) throw new Error('临时目录名冲突，请重试；目标目录没有改动');
    mkdirSync(staging);
    extractVerifiedZip(new Uint8Array(zipBytes), staging, source, log);

    // 4. re-check the target right before moving the finished tree into place
    const before = checkStudioInstallTarget(targetPath);
    if (before.status === 'new') {
      renameSync(staging, targetPath);
      moved = true;
    } else if (before.status === 'existing-empty') {
      rmdirSync(targetPath);
      try {
        renameSync(staging, targetPath);
        moved = true;
      } catch (e) {
        // give the user's empty folder back if the move failed
        try {
          mkdirSync(targetPath);
        } catch {
          /* best effort */
        }
        throw e;
      }
    } else {
      throw new Error('目标目录在确认后发生了变化，已停止；请重新核对安装计划');
    }
    log.push(`已写入独立安装目录：${targetPath}`);
    log.push('没有启动、结束或重启任何 Studio 进程；没有下载模型，也没有修改系统环境变量');
    return { installDir: targetPath, targetPath, version: source.version, bytes: zipBytes.length, log };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const safe = /目标目录|没有改动|没有覆盖|可以重试|已停止/.test(msg) ? msg : `${msg}；目标目录没有改动，可以重试`;
    throw new Error(safe);
  } finally {
    try {
      rmSync(tmpRun, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
    try {
      rmdirSync(tmpBase);
    } catch {
      /* not empty or missing */
    }
    try {
      if (existsSync(staging)) rmSync(staging, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
    if (!moved && createdParents.length) {
      for (const d of [...createdParents].reverse()) {
        try {
          rmdirSync(d);
        } catch {
          /* non-empty or already gone */
        }
      }
    }
  }
}
