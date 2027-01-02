// HTTP client for the local Tela Studio (FastAPI on 127.0.0.1, no auth, no CORS).
// Only loopback addresses are accepted. Nothing here cancels, deletes or pauses a Studio task:
// The model manager also supports catalog downloads and two whitelisted Studio preferences.

import { createReadStream } from 'node:fs';
import { open, rename, stat, unlink, type FileHandle } from 'node:fs/promises';
import { createHash, randomBytes } from 'node:crypto';
import { basename } from 'node:path';
import { uploadExt } from '../core/media';
import type { Json } from '../core/contract';
import { loopbackUrl, normalizeBaseUrl, tidyText } from './fsx';
import { mimeOf } from './mime';
import { RpcFailure } from './rpc';

export type FetchImpl = typeof fetch;
export type StudioTask = 'video' | 'image' | 'swap' | 'upscale';

export const DEFAULT_TIMEOUT_MS = 15_000;
const UPLOAD_TIMEOUT_MS = 10 * 60_000;
const DOWNLOAD_TIMEOUT_MS = 10 * 60_000;

export type StatusProbe =
  | { kind: 'studio'; status: Record<string, unknown> }
  | { kind: 'conflict'; detail: string }
  | { kind: 'down'; detail: string };

/** One of Studio's guard findings on a previewed plan; `info` ones are dropped at the parse step. */
export interface StudioConflict {
  severity: 'error' | 'warn';
  message: string;
}

/** The few things Studio actually resolved a request to, as far as preflight needs to check them. */
export interface StudioEffective {
  lora: string;
  loraFamily: string;
  dwdAdapter: string;
}

export interface PreviewResult {
  ready: boolean;
  reasons: string[];
  cmdDisplay: string | null;
  hasErrors: boolean;
  /** Studio's own wording for what is wrong with the plan, so preflight can quote it instead of guessing. */
  conflicts: StudioConflict[];
  effective: StudioEffective | null;
}

export type GenerateResult =
  | { kind: 'accepted'; taskIds: string[]; seeds: Array<number | null> }
  | { kind: 'rejected'; detail: string }
  | { kind: 'ambiguous'; detail: string };

export interface QueueSnapshot {
  pendingIds: string[];
  activeId: string | null;
  systemBusy: boolean;
}

export interface TaskState {
  running: boolean;
  progressText: string | null;
  pendingIds: string[];
  activeId: string | null;
  systemBusy: boolean;
}

export interface SplitClip {
  shotIndex: number;
  url: string;
  path: string;
  name: string;
}

export interface HistoryEntry {
  found: boolean;
  status: 'queued' | 'running' | 'done' | 'failed' | 'canceled' | '';
  error: string;
  seed: number | null;
  result: { url: string; path: string; name: string; rel: string } | null;
  splitClips: SplitClip[];
}

/** Studio could not be reached (connection refused, reset, timeout, bad response). */
export class TelaUnreachable extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TelaUnreachable';
  }
}

/** Studio is already running a maintenance task; the request has to wait for it. */
export class StudioBusy extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StudioBusy';
  }
}

/** One line of a Studio maintenance task (env fix, model download), as /api/task tells it. */
export interface SystemTask {
  running: boolean;
  taskType: string;
  title: string;
  progressText: string | null;
  lastError: string;
  /** Per-model download items while a download task runs. */
  items: Array<{ id: string; state: string; label: string; percent: number | null }>;
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** Plain-language reason for a failed request (never includes raw error dumps). */
export function describeFetchError(err: unknown): string {
  const e = err as { name?: string; message?: string; code?: string; cause?: { code?: string; message?: string } };
  if (e?.name === 'AbortError' || e?.name === 'TimeoutError') return '请求超时';
  const code = e?.cause?.code ?? e?.code;
  if (code === 'ECONNREFUSED') return '连接被拒绝（这个端口上没有服务）';
  if (code === 'ECONNRESET') return '连接被重置';
  if (code === 'ENOTFOUND') return '地址解析失败';
  const msg = (e?.cause?.message ?? e?.message ?? '').split('\n')[0] ?? '';
  if (code === 'UND_ERR_SOCKET' || code === 'UND_ERR_CLOSED' || /other side closed|terminated|socket/i.test(msg)) return '连接被中断（没有收到完整回应）';
  return (msg || '请求失败').slice(0, 160);
}

/**
 * Strip things that must never reach the renderer out of free text coming from Studio:
 * API-key-looking tokens and absolute local paths.
 */
export function scrubStudioText(raw: unknown, max = 400): string {
  let s = String(raw ?? '');
  s = s.replace(/\bsk-[A-Za-z0-9_-]{6,}/g, '[密钥]');
  s = s.replace(/[A-Za-z]:\\[^\s"'，。；、）)]+/g, '[本机路径]');
  s = s.replace(/\blan-secret[^\s]*/gi, '[密钥]');
  return tidyText(s, max);
}

export interface TelaClientOptions {
  fetchImpl?: FetchImpl;
  timeoutMs?: number;
}

export class TelaClient {
  private readonly base: URL;
  private readonly fetchImpl: FetchImpl;
  private readonly timeoutMs: number;

  constructor(baseUrl: string, opts: TelaClientOptions = {}) {
    const u = loopbackUrl(baseUrl);
    if (!u) throw new RpcFailure('bad_request', 'Studio 地址必须是本机的回环地址，例如 http://127.0.0.1:17860');
    this.base = new URL(normalizeBaseUrl(baseUrl));
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  get baseUrl(): string {
    return normalizeBaseUrl(this.base.toString());
  }

  private async request(path: string, init: RequestInit, timeoutMs = this.timeoutMs): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await this.fetchImpl(`${this.baseUrl}${path}`, { ...init, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  private async readJson(res: Response): Promise<unknown> {
    const text = await res.text();
    try {
      return JSON.parse(text) as unknown;
    } catch {
      return undefined;
    }
  }

  // -------------------------------------------------------------------------
  // GET /api/status — raw body, only for the engine's whitelist projection
  // -------------------------------------------------------------------------

  async applyModels(dir: string, source: string, ids: string[]) {
    const download = ids.length > 0;
    const response = await this.request(download ? '/api/download-models' : '/api/settings', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify(download ? { model_ids: ids, download_source: source } : { models_dir: dir, model_download_source: source }),
    }, 60000);
    const result = obj(await this.readJson(response));
    if (!response.ok || result.ok !== true) throw new TelaUnreachable(scrubStudioText(result.detail, 240) || 'Studio 未确认操作，请重新检测');
    return { ok: true };
  }

  // -------------------------------------------------------------------------
  // The two maintenance tasks the one-click install relies on (each starts a background task in Studio)
  // -------------------------------------------------------------------------

  /** POST /api/fix-ffmpeg + /api/fix-cublas as one background task ("一键自动补齐 CUDA 12 运行库与 FFmpeg"). */
  async fixAllEnv(): Promise<{ ok: true }> {
    return this.startTask('/api/fix-all-env', {});
  }

  /** POST /api/download-bundle: the base models for the given playstyles at the recommended precision. */
  async downloadBundle(p: { path: string; playstyles: string[]; downloadSource: string }) {
    const response = await this.request('/api/download-bundle', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path: p.path, precision: 'auto', playstyles: p.playstyles, download_source: p.downloadSource }),
    }, 60000);
    const result = obj(await this.readJson(response));
    if (!response.ok || result.ok !== true) throw new TelaUnreachable(scrubStudioText(result.detail, 240) || 'Studio 没有确认下载请求');
    return {
      modelsDir: str(result.models_dir),
      precision: str(result.precision),
      queued: Number(result.queued_models) || 0,
      downloadSource: str(result.download_source),
    };
  }

  /** Studio's maintenance task as it stands: type, title, progress line, last error and per-model download items. */
  async systemTask(): Promise<SystemTask> {
    let res: Response;
    try {
      res = await this.request('/api/task', { method: 'GET', headers: { accept: 'application/json' } });
    } catch (err) {
      throw new TelaUnreachable(`读取进度时连不上 Studio：${describeFetchError(err)}`);
    }
    if (res.status !== 200) throw new TelaUnreachable(`读取进度失败（HTTP ${res.status}）`);
    const o = obj(await this.readJson(res));
    const items = (Array.isArray(o.download_items) ? o.download_items : []).map((raw) => {
      const it = obj(raw);
      return { id: str(it.id) || str(it.model_id), state: str(it.state), label: str(it.name) || str(it.label), percent: num(it.percent) ?? num(it.progress) };
    });
    return {
      running: o.running === true,
      taskType: str(o.task_type),
      title: str(o.title),
      progressText: str(o.progress_text) || null,
      lastError: scrubStudioText(o.last_error, 300),
      items,
    };
  }

  /** POST a maintenance route that answers `{ok: true}` and starts a background task; a 409 means Studio is busy with another task. */
  private async startTask(path: string, body: Record<string, unknown>): Promise<{ ok: true }> {
    const response = await this.request(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }, 60000);
    const result = obj(await this.readJson(response));
    if (response.status === 409) throw new StudioBusy(scrubStudioText(result.detail, 240) || 'Studio 正在执行别的任务');
    if (!response.ok || result.ok !== true) throw new TelaUnreachable(scrubStudioText(result.detail, 240) || 'Studio 未确认操作');
    return { ok: true };
  }

  async status(): Promise<StatusProbe> {
    let res: Response;
    try {
      res = await this.request('/api/status', { method: 'GET', headers: { accept: 'application/json' } });
    } catch (err) {
      return { kind: 'down', detail: describeFetchError(err) };
    }
    if (res.status !== 200) return { kind: 'conflict', detail: `HTTP ${res.status}（这里不像 Tela Studio）` };
    const body = await this.readJson(res);
    if (!body || typeof body !== 'object') return { kind: 'conflict', detail: '返回的不是 JSON（可能是别的程序占用了这个端口）' };
    const o = obj(body);
    const identityOk = typeof o.version === 'string' && !!o.version.trim() && ('env' in o || 'config' in o || 'models' in o);
    if (!identityOk) return { kind: 'conflict', detail: 'JSON 里没有 Studio 的标志字段（version / env / config）' };
    return { kind: 'studio', status: o };
  }

  // -------------------------------------------------------------------------
  // POST /api/upload — multipart, field "file", ASCII-only file name derived from the content hash
  // -------------------------------------------------------------------------

  /**
   * Upload one local file. The name Studio sees is `tc_<first 12 hex of sha256><ext>`, so a
   * non-ASCII original path can never reach tela.exe. The body is streamed, never buffered whole.
   */
  async upload(absPath: string, asciiName?: string): Promise<{ ok: true; path: string; name: string; sha256: string } | { ok: false; error: string }> {
    let size: number;
    try {
      size = (await stat(absPath)).size;
    } catch {
      return { ok: false, error: `素材文件找不到：${basename(absPath)}` };
    }
    if (size <= 0) return { ok: false, error: `素材文件是空的：${basename(absPath)}` };
    if (asciiName !== undefined && !/^[\x20-\x7e]+$/.test(asciiName)) {
      return { ok: false, error: '上传文件名只能是英文字母和数字' };
    }
    const hash = createHash('sha256');
    let sha256: string;
    try {
      await new Promise<void>((resolveHash, rejectHash) => {
        const stream = createReadStream(absPath);
        stream.on('data', (chunk: string | Buffer) => hash.update(chunk));
        stream.on('error', rejectHash);
        stream.on('end', resolveHash);
      });
      sha256 = hash.digest('hex');
    } catch {
      return { ok: false, error: `素材文件读不了：${basename(absPath)}` };
    }
    const name = asciiName ?? `tc_${sha256.slice(0, 12)}${uploadExt(absPath)}`;
    const boundary = `----TelaCanvas${randomBytes(12).toString('hex')}`;
    const head = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: ${mimeOf(absPath)}\r\n\r\n`, 'utf8');
    const tail = Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8');
    const body = async function* (): AsyncGenerator<Uint8Array> {
      yield head;
      for await (const chunk of createReadStream(absPath)) yield chunk as Buffer;
      yield tail;
    };
    try {
      const res = await this.request(
        '/api/upload',
        {
          method: 'POST',
          body: body(),
          duplex: 'half',
          headers: { 'content-type': `multipart/form-data; boundary=${boundary}`, accept: 'application/json' },
        },
        UPLOAD_TIMEOUT_MS,
      );
      const parsed = obj(await this.readJson(res));
      const path = str(parsed.path);
      if (res.status !== 200 || parsed.ok !== true || !path) {
        return { ok: false, error: `上传失败（HTTP ${res.status}）${parsed.detail ? `：${scrubStudioText(parsed.detail, 200)}` : ''}` };
      }
      return { ok: true, path, name, sha256 };
    } catch (err) {
      return { ok: false, error: `上传时连不上 Studio：${describeFetchError(err)}` };
    }
  }

  // -------------------------------------------------------------------------
  // POST /api/preview-cmd and POST /api/generate/<task>
  // -------------------------------------------------------------------------

  async previewCmd(task: StudioTask, params: Record<string, Json>): Promise<PreviewResult> {
    let res: Response;
    try {
      res = await this.request('/api/preview-cmd', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ task, params }),
      });
    } catch (err) {
      throw new TelaUnreachable(`检查参数时连不上 Studio：${describeFetchError(err)}`);
    }
    const parsed = obj(await this.readJson(res));
    if (res.status !== 200 && res.status !== 400) throw new TelaUnreachable(`检查参数失败（HTTP ${res.status}）`);
    const readiness = obj(parsed.readiness);
    const reasons = Array.isArray(readiness.reasons) ? readiness.reasons.map((r) => scrubStudioText(r, 300)).filter(Boolean) : [];
    const ready = readiness.ready === true;
    if (!ready && !reasons.length && res.status === 400) reasons.push(scrubStudioText(parsed.detail, 300) || 'Studio 没有通过这次参数检查');
    const conflicts: StudioConflict[] = [];
    if (Array.isArray(parsed.conflicts)) {
      for (const c of parsed.conflicts) {
        const severity = str(obj(c).severity);
        if (severity !== 'error' && severity !== 'warn') continue;
        const message = scrubStudioText(obj(c).message, 300);
        if (message && !conflicts.some((x) => x.message === message)) conflicts.push({ severity, message });
        if (conflicts.length >= 8) break;
      }
    }
    const eff = obj(parsed.effective);
    const effective = Object.keys(eff).length ? { lora: str(eff.lora), loraFamily: str(eff.lora_family), dwdAdapter: str(eff.dwd_adapter) } : null;
    return { ready, reasons, cmdDisplay: str(parsed.cmd_display) || null, hasErrors: parsed.has_errors === true, conflicts, effective };
  }

  /** Send a generate request. `ambiguous` means it may have been queued: the caller must never resend. */
  async generate(task: StudioTask, body: Record<string, Json>): Promise<GenerateResult> {
    let res: Response;
    try {
      res = await this.request(`/api/generate/${task}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(body),
      });
    } catch (err) {
      return { kind: 'ambiguous', detail: `提交时连接 Studio 失败：${describeFetchError(err)}；不确定任务是否已经建立` };
    }
    let parsed: unknown;
    let isJson = true;
    try {
      parsed = await res.json();
    } catch {
      parsed = undefined;
      isJson = false;
    }
    const o = obj(parsed);
    if (res.status === 400 || res.status === 404 || res.status === 409 || res.status === 422) {
      return { kind: 'rejected', detail: scrubStudioText(o.detail ?? o.error ?? o.message, 400) || `Studio 拒绝了这次提交（HTTP ${res.status}）` };
    }
    if (res.status >= 500) return { kind: 'ambiguous', detail: `Studio 服务器出错（HTTP ${res.status}）${o.detail ? `：${scrubStudioText(o.detail, 200)}` : ''}；请求可能已经被受理` };
    if (!isJson || res.status !== 200) return { kind: 'ambiguous', detail: `Studio 的回应无法识别（HTTP ${res.status}）；不确定任务是否已经建立` };
    if (o.ok !== true) return { kind: 'ambiguous', detail: `Studio 没有确认这次提交${o.detail ? `：${scrubStudioText(o.detail, 200)}` : ''}；不确定任务是否已经建立` };
    const tasks = Array.isArray(o.tasks) ? o.tasks : [];
    const taskIds = tasks.map((t) => str(obj(t).id)).filter((id) => /^[A-Za-z0-9_.:-]{1,120}$/.test(id));
    if (!taskIds.length) return { kind: 'ambiguous', detail: 'Studio 返回成功但没有给出任务编号；不确定任务是否已经建立' };
    const seeds = tasks.map((t) => num(obj(t).seed));
    return { kind: 'accepted', taskIds: [...new Set(taskIds)], seeds };
  }

  // -------------------------------------------------------------------------
  // GET /api/queue and GET /api/history/{id} — read-only polling
  // -------------------------------------------------------------------------

  async queue(): Promise<QueueSnapshot> {
    let res: Response;
    try {
      res = await this.request('/api/queue', { method: 'GET', headers: { accept: 'application/json' } });
    } catch (err) {
      throw new TelaUnreachable(`读取队列时连不上 Studio：${describeFetchError(err)}`);
    }
    if (res.status !== 200) throw new TelaUnreachable(`读取队列失败（HTTP ${res.status}）`);
    const o = obj(await this.readJson(res));
    const pendingIds = (Array.isArray(o.pending) ? o.pending : []).map((t) => str(obj(t).id)).filter((id) => !!id);
    return { pendingIds, activeId: str(obj(o.active).id) || null, systemBusy: o.system_busy === true };
  }

  /**
   * GET /api/task — the queue and the progress line of the current task. Unlike /api/status this
   * makes Studio start nothing, so it is the one to call while Studio is busy.
   */
  async taskState(): Promise<TaskState> {
    let res: Response;
    try {
      res = await this.request('/api/task', { method: 'GET', headers: { accept: 'application/json' } });
    } catch (err) {
      throw new TelaUnreachable(`读取进度时连不上 Studio：${describeFetchError(err)}`);
    }
    if (res.status !== 200) throw new TelaUnreachable(`读取进度失败（HTTP ${res.status}）`);
    const o = obj(await this.readJson(res));
    const q = obj(o.queue);
    const pendingIds = (Array.isArray(q.pending) ? q.pending : []).map((t) => str(obj(t).id)).filter((id) => !!id);
    return { running: o.running === true, progressText: str(o.progress_text) || null, pendingIds, activeId: str(obj(q.active).id) || null, systemBusy: q.system_busy === true };
  }

  async history(taskId: string): Promise<HistoryEntry> {
    if (!validTaskId(taskId)) return { found: false, status: '', error: '', seed: null, result: null, splitClips: [] };
    let res: Response;
    try {
      res = await this.request(`/api/history/${encodeURIComponent(taskId)}`, { method: 'GET', headers: { accept: 'application/json' } });
    } catch (err) {
      throw new TelaUnreachable(`查询任务时连不上 Studio：${describeFetchError(err)}`);
    }
    if (res.status === 404) return { found: false, status: '', error: '', seed: null, result: null, splitClips: [] };
    if (res.status !== 200) throw new TelaUnreachable(`查询任务失败（HTTP ${res.status}）`);
    const task = obj(obj(await this.readJson(res)).task);
    if (!task || typeof task !== 'object' || !Object.keys(task).length) throw new TelaUnreachable('查询任务失败：Studio 没有返回任务内容');
    const rawStatus = str(task.status).toLowerCase();
    const status: HistoryEntry['status'] = rawStatus === 'queued' || rawStatus === 'running' || rawStatus === 'done' || rawStatus === 'failed' || rawStatus === 'canceled' ? rawStatus : '';
    const result = obj(task.result);
    const out: HistoryEntry = { found: true, status, error: scrubStudioText(task.error, 400), seed: num(task.seed), result: null, splitClips: [] };
    if (result.url || result.path) {
      out.result = { url: str(result.url), path: str(result.path), name: str(result.name) || basename(str(result.path).replace(/\\/g, '/')) || '', rel: str(result.rel) || str(result.output_rel) };
    }
    for (const raw of Array.isArray(result.split_clips) ? result.split_clips : []) {
      const clip = obj(raw);
      const url = str(clip.url);
      if (!url) continue;
      out.splitClips.push({ shotIndex: num(clip.shot_index) ?? out.splitClips.length + 1, url, path: str(clip.path), name: str(clip.name) });
    }
    out.splitClips.sort((a, b) => a.shotIndex - b.shotIndex);
    return out;
  }

  // -------------------------------------------------------------------------
  // GET /outputs/<rel> — stream one result to disk and verify it is a real media file
  // -------------------------------------------------------------------------

  async downloadTo(rawUrl: string, destFile: string): Promise<{ ok: true; bytes: number } | { ok: false; error: string }> {
    const urlPath = this.outputPathOf(rawUrl);
    if (!urlPath) return { ok: false, error: 'Studio 没有返回可用的输出地址' };
    let res: Response;
    try {
      res = await this.request(urlPath, { method: 'GET' }, DOWNLOAD_TIMEOUT_MS);
    } catch (err) {
      return { ok: false, error: `下载结果时连不上 Studio：${describeFetchError(err)}` };
    }
    if (res.status !== 200) return { ok: false, error: `下载结果失败（HTTP ${res.status}）` };
    if (!res.body) return { ok: false, error: '下载结果失败：Studio 没有返回文件内容' };
    const tmp = `${destFile}.${process.pid}.part`;
    let handle: FileHandle | null = null;
    try {
      handle = await open(tmp, 'w');
      const reader = res.body.getReader();
      const declared = Number(res.headers.get('content-length') ?? '');
      let received = 0;
      let head: Buffer | null = null;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        received += value.byteLength;
        if (!head) head = Buffer.from(value.subarray(0, 32));
        await handle.write(value);
      }
      await handle.close();
      handle = null;
      if (received <= 0) return { ok: false, error: '下载到的文件是空的' };
      if (Number.isFinite(declared) && declared > 0 && received !== declared) {
        return { ok: false, error: `文件没有下载完整（收到 ${received} 字节，应该有 ${declared} 字节）` };
      }
      if (head && !hasMediaMagic(head, destFile)) return { ok: false, error: '下载到的内容不是可识别的媒体文件' };
      await rename(tmp, destFile);
      return { ok: true, bytes: received };
    } catch (err) {
      return { ok: false, error: `下载结果时中断了：${describeFetchError(err)}` };
    } finally {
      if (handle) await handle.close().catch(() => undefined);
      await unlink(tmp).catch(() => undefined);
    }
  }

  /** Same origin, inside Studio's outputs folder, no traversal. Accepts "/outputs/..." or the same as a full URL. */
  isOutputUrl(urlPath: string): boolean {
    return this.outputPathOf(urlPath) !== null;
  }

  /** The request path for a result URL: Studio may answer with a bare path or with its own full URL. */
  outputPathOf(raw: string): string | null {
    if (typeof raw !== 'string' || !raw.trim() || raw.includes('..') || raw.includes('\\')) return null;
    let u: URL;
    try {
      u = new URL(raw, this.base);
    } catch {
      return null;
    }
    if (u.origin !== this.base.origin || !u.pathname.startsWith('/outputs/')) return null;
    return `${u.pathname}${u.search}`;
  }

  // -------------------------------------------------------------------------
  // Placeholders
  // -------------------------------------------------------------------------

  /** Deep-replace every "@@key@@" in `params` with the matching Studio path. An unknown key is an error. */
  resolvePlaceholders(params: Record<string, Json>, uploads: Map<string, string>): Record<string, Json> {
    const replace = (value: Json): Json => {
      if (typeof value === 'string') {
        const out = value.replace(/@@([A-Za-z0-9_]+)@@/g, (_m, key: string) => {
          const path = uploads.get(key);
          if (path === undefined) throw new RpcFailure('bad_request', `有一份素材还没有上传成功：${key}`);
          return path;
        });
        return out;
      }
      if (Array.isArray(value)) return value.map(replace) as Json;
      if (value && typeof value === 'object') {
        const out: Record<string, Json> = {};
        for (const [k, v] of Object.entries(value)) out[k] = replace(v);
        return out;
      }
      return value;
    };
    return replace(params) as Record<string, Json>;
  }
}

export function validTaskId(id: string): boolean {
  return /^[A-Za-z0-9_.:-]{1,120}$/.test(id) && !id.includes('..');
}

/** Does the head of a file look like the media type its extension promises? */
export function hasMediaMagic(head: Buffer, fileName: string): boolean {
  const ext = uploadExt(fileName);
  if (head.length < 12) return false;
  const ascii = head.subarray(0, 16).toString('latin1');
  if (ext === '.png') return head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47;
  if (ext === '.jpg') return head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
  if (ext === '.webp') return ascii.startsWith('RIFF') && ascii.slice(8, 12) === 'WEBP';
  if (ext === '.mp4' || ext === '.mov' || ext === '.m4v') return ascii.slice(4, 8) === 'ftyp' || /^(moov|mdat|free|wide|skip)/.test(ascii.slice(4, 8));
  if (ext === '.webm' || ext === '.mkv') return ascii.startsWith('\x1aE\xdf\xa3') || ascii.startsWith('RIFF') || ascii.slice(4, 8) === 'ftyp';
  // other types (audio, exotic images): no cheap signature, accept anything non-empty
  return true;
}
