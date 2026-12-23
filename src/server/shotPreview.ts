// Round 09: read-only Studio preflight for one shot via POST /api/preview-cmd.
// It compiles the same plan the real run would use (readiness, VRAM plan, conflicts, effective
// model / size / frames) without writing anything or starting a task. Only loopback is allowed and
// the response is whitelisted: no raw command, no local paths, no config / keys.
import { describeFetchError, parseLoopbackUrl } from './studioEnv';
import { lowerMpTiers, videoSizeFor } from '../core/shotPreflight';
import type {
  AudioMode,
  ShotPreviewEffective,
  ShotVramInfo,
  StudioShotConflict,
  StudioShotPreview,
  VideoMpTier,
} from '../core/shotPreflight';
import type { RenderMode } from '../core/types';

export const PREVIEW_TIMEOUT_MS = 8000;

export interface StudioPreviewOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export interface StudioPreviewInput {
  prompt: string;
  promptNeg: string;
  seconds: number;
  aspect: string;
  mp: string;
  audioMode: AudioMode;
  /** first-frame path returned by /api/upload; defaults to the placeholder used by read-only preflight */
  firstFrame?: string;
  /** Round 19: fl2va (default) or multiref (ordered ordinary reference images) */
  renderMode?: RenderMode;
  /** Round 19: how many reference images are planned for preview (capped at Studio's 9) */
  refCount?: number;
}

export type StudioPreviewResult = { ok: true; preview: StudioShotPreview } | { ok: false; error: string };

const objOf = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const num = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};
const listOf = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

function sanitizeConflict(raw: unknown): StudioShotConflict | null {
  const c = objOf(raw);
  const message = str(c.message);
  if (!message) return null;
  const sev = c.severity === 'error' || c.severity === 'info' ? c.severity : 'warn';
  const out: StudioShotConflict = {
    id: str(c.id) || str(c.cid) || 'conflict',
    severity: sev,
    message: message.slice(0, 400),
  };
  const fixLabel = str(c.fix_label);
  if (fixLabel) out.fixLabel = fixLabel.slice(0, 80);
  return out;
}

/** Keep only whitelisted fields from Studio's preview-cmd response. */
export function sanitizeStudioPreview(raw: unknown): { ok: true; preview: StudioShotPreview } | { ok: false; error: string } {
  const body = objOf(raw);
  if (!Object.keys(body).length || (!('effective' in body) && !('vram_plan' in body) && !('conflicts' in body))) {
    return { ok: false, error: 'Studio 返回的预检内容无法识别' };
  }
  const readiness = objOf(body.readiness);
  const ready = readiness.ready === true;
  const reasons = listOf(readiness.reasons)
    .map((r) => str(r))
    .filter(Boolean)
    .slice(0, 6)
    .map((r) => r.slice(0, 300));

  const conflicts: StudioShotConflict[] = [];
  for (const raw0 of listOf(body.conflicts)) {
    const c = sanitizeConflict(raw0);
    if (c) conflicts.push(c);
  }
  for (const raw0 of listOf(body.model_conflicts)) {
    const c = sanitizeConflict(raw0);
    if (c) conflicts.push({ ...c, id: c.id.startsWith('model:') ? c.id : `model:${c.id}`, severity: 'error' });
  }

  const vpRaw = body.vram_plan;
  let vram: ShotVramInfo | null = null;
  if (vpRaw && typeof vpRaw === 'object' && !Array.isArray(vpRaw)) {
    const vp = objOf(vpRaw);
    const levelRaw = str(vp.level);
    const level: ShotVramInfo['level'] = levelRaw === 'err' ? 'err' : levelRaw === 'warn' ? 'warn' : 'ok';
    vram = {
      level,
      summary: str(vp.summary).slice(0, 400),
      vramTotalGb: num(vp.vram_total_gb),
      safeBudgetGb: num(vp.safe_budget_gb),
      estPeakGb: num(vp.est_active_gb),
      streamFloorGb: num(vp.est_stream_floor_gb),
      streamFloorTight: vp.stream_floor_tight === true,
      commitTight: vp.commit_tight === true,
      commitAvailGb: num(vp.commit_avail_gb),
      needCommitGb: num(vp.need_commit_gb),
      vramBudget: str(vp.vram_budget) || null,
    };
  }

  const effRaw = objOf(body.effective);
  const effective: ShotPreviewEffective | null = Object.keys(effRaw).length
    ? {
        checkpoint: str(effRaw.checkpoint),
        lora: str(effRaw.lora),
        size: str(effRaw.size),
        frames: num(effRaw.frames) ?? 0,
        gpuDevice: num(effRaw.gpu_device),
      }
    : null;

  return { ok: true, preview: { ready, reasons, conflicts, vram, effective } };
}

/**
 * Round 13: send the exact frozen video params to Studio's read-only preview-cmd. The submit step
 * passes the same object it will later send to /api/generate/video, so preflight and ordering
 * cannot drift apart.
 */
export async function requestStudioPreviewParams(
  baseUrl: string,
  params: Record<string, unknown>,
  opts: StudioPreviewOptions = {},
  task: 'video' | 'image' | 'upscale' = 'video',
): Promise<StudioPreviewResult> {
  if (!parseLoopbackUrl(baseUrl)) return { ok: false, error: 'Studio 地址必须是本机回环地址' };
  const fetchImpl = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? PREVIEW_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(`${baseUrl}/api/preview-cmd`, {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/json' },
      body: JSON.stringify({ task, params }),
      signal: controller.signal,
    });
    const text = await res.text();
    if (res.status !== 200) return { ok: false, error: `HTTP ${res.status}` };
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return { ok: false, error: 'Studio 预检返回的不是 JSON' };
    }
    return sanitizeStudioPreview(body);
  } catch (err) {
    return { ok: false, error: describeFetchError(err) };
  } finally {
    clearTimeout(timer);
  }
}

/** One read-only call to Studio's preview-cmd for the FL2VA first-frame or Ref2VA multiref plan. */
export async function requestStudioShotPreview(baseUrl: string, input: StudioPreviewInput, opts: StudioPreviewOptions = {}): Promise<StudioPreviewResult> {
  if (input.renderMode === 'multiref') {
    const count = Math.max(1, Math.min(9, Math.round(input.refCount ?? 1)));
    return requestStudioPreviewParams(
      baseUrl,
      {
        video_submode: 'multiref',
        ref_items: Array.from({ length: count }, (_, i) => `<reference_${i + 1}.png>`),
        prompt: input.prompt,
        prompt_neg: input.promptNeg,
        seconds: input.seconds,
        aspect: input.aspect,
        mp: input.mp,
        audio_mode: input.audioMode,
        batch_count: 1,
      },
      opts,
    );
  }
  return requestStudioPreviewParams(
    baseUrl,
    {
      video_submode: 'fl2va',
      first_frame: input.firstFrame || '<first_frame>',
      prompt: input.prompt,
      prompt_neg: input.promptNeg,
      seconds: input.seconds,
      aspect: input.aspect,
      mp: input.mp,
      audio_mode: input.audioMode,
      batch_count: 1,
    },
    opts,
  );
}

export function vramNeedsLowerTier(vram: ShotVramInfo | null | undefined): boolean {
  if (!vram) return false;
  return vram.level !== 'ok' || vram.streamFloorTight || vram.commitTight;
}

function vramClears(vram: ShotVramInfo | null | undefined): boolean {
  return !!vram && vram.level === 'ok' && !vram.streamFloorTight && !vram.commitTight;
}

/**
 * Read-only preflight: ask Studio for the current tier, and when VRAM is tight try lower
 * resolution tiers through the same preview endpoint until one clears (at most one call per tier).
 * The suggestion is only information — nothing is saved or changed here.
 */
export async function previewShotOnStudio(baseUrl: string, input: StudioPreviewInput, opts: StudioPreviewOptions = {}): Promise<StudioPreviewResult> {
  const first = await requestStudioShotPreview(baseUrl, input, opts);
  if (!first.ok) return first;
  const preview = first.preview;
  const vram = preview.vram;
  if (vramNeedsLowerTier(vram) && !vram?.commitTight) {
    for (const tier of lowerMpTiers(input.mp)) {
      const tried = await requestStudioShotPreview(baseUrl, { ...input, mp: tier }, opts);
      if (!tried.ok) break;
      if (vramClears(tried.preview.vram)) {
        preview.suggestedMp = tier as VideoMpTier;
        preview.suggestedSize = videoSizeFor(input.aspect, tier) ?? (tried.preview.effective?.size || null);
        break;
      }
    }
  }
  return { ok: true, preview };
}
