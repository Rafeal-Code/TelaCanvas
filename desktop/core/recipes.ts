// Recipes turn a node plus whatever is wired into it into a RunPlan.
// This is the "invisible workflow": the user only sees nodes and wires.

import type { CanvasDocument, CanvasNode, NodeType, ResolvedInputs } from './graph';
import { composePrompt, inputSignature, nodeTitle, resolveInputs } from './graph';
import type { AVPlan, FfmpegPlan, Json, RunPlan, TelaPlan } from './contract';
import type { MediaRef } from './media';
import type { VideoGenData } from './graph';
import { MAX_EDIT_CLIPS, MAX_REFS_SWAP, clampCount, clampSeconds, normalizeSeed } from './options';
import { asciiSlug, timeStamp } from './ids';
import { recipeById } from './studio-recipes';

export type IssueFix = { kind: 'prompt' } | { kind: 'port'; portId: string } | { kind: 'source' } | { kind: 'shots' };
export interface Issue {
  level: 'error' | 'warning';
  message: string;
  fix?: IssueFix;
}
export type CompileResult = { ok: true; plan: RunPlan; warnings: Issue[] } | { ok: false; issues: Issue[] };

export const MAX_PROMPT_CHARS = 6000;

function first<T>(list: T[] | undefined): T | undefined {
  return list && list.length ? list[0] : undefined;
}

function outName(node: CanvasNode): string {
  return `tc_${asciiSlug(nodeTitle(node).replace(/\s+/g, '_'), 'out')}_${node.id}_${timeStamp()}`;
}

function seedParams(seed: number, count: number): Record<string, Json> {
  const s = normalizeSeed(seed);
  return { seed: s, batch_count: clampCount(count), batch_seed_mode: s >= 0 && count > 1 ? 'increment' : 'random' };
}

type SamplingFields = { steps?: number; sampler?: string; cfg?: number; loraMode?: 'auto' | 'none'; recipe?: string };

/**
 * Optional sampling overrides. Untouched defaults emit nothing extra so existing nodes keep
 * Studio's own recipe byte-for-byte. A named Studio recipe (node field `recipe`) takes the place of
 * the hand-set values and is sent exactly as Studio's own preset workshop sends it, without
 * `expert_override`: Studio's guard engine then checks it the same way it checks its own UI, and a
 * recipe whose LoRA is not installed is stopped at preflight instead of running half-broken.
 * Custom sampling sets `expert_override` so Studio's turbo / Pika LoRA guards downgrade their
 * non-fatal step-count conflict from error to warning.
 */
function samplingParams(d: SamplingFields, defaultLora: 'auto' | 'none', nodeType: NodeType): Record<string, Json> {
  const recipe = recipeById(d.recipe);
  if (recipe && recipe.nodeTypes.includes(nodeType)) return { ...recipe.params };
  const steps = typeof d.steps === 'number' && Number.isFinite(d.steps) ? Math.min(150, Math.max(0, Math.round(d.steps))) : 0;
  const sampler = (d.sampler ?? 'auto').trim();
  const cfg = typeof d.cfg === 'number' && Number.isFinite(d.cfg) ? d.cfg : 1;
  const out: Record<string, Json> = {};
  if (steps > 0) out.steps = steps;
  if (sampler && sampler !== 'auto') out.sampler = sampler;
  if (Math.abs(cfg - 1) > 1e-6) out.cfg = cfg;
  if (defaultLora === 'auto' && d.loraMode === 'none') out.lora = 'none';
  if (steps > 0 || (sampler && sampler !== 'auto') || Math.abs(cfg - 1) > 1e-6) out.expert_override = true;
  return out;
}

function promptOf(inputs: ResolvedInputs, own: string): string {
  return composePrompt(inputs, own).slice(0, MAX_PROMPT_CHARS);
}

function needPrompt(prompt: string, what: string): Issue | null {
  if (prompt.trim()) return null;
  return { level: 'error', message: `先在节点里写${what}提示词，或者连一个文本节点进来`, fix: { kind: 'prompt' } };
}

function missingMedia(portLabel: string, portId: string): Issue {
  return { level: 'error', message: `还没有接「${portLabel}」：把一个节点的输出连到这个输入上`, fix: { kind: 'port', portId } };
}

function missingFile(path: string): Issue {
  return { level: 'error', message: `素材文件找不到：${path.split(/[\\/]/).pop() ?? path}`, fix: { kind: 'source' } };
}

function checkMedia(portLabel: string, portId: string, ref: MediaRef | undefined, required: boolean): Issue[] {
  if (!ref) return required ? [missingMedia(portLabel, portId)] : [];
  return ref.missing ? [missingFile(ref.path)] : [];
}

/** Every media input becomes an upload with a stable key; the plan refers to it as "@@key@@". */
class Uploads {
  private keys = new Map<string, string>();
  readonly list: Array<{ key: string; path: string }> = [];

  ref(key: string, media: MediaRef | undefined): string | undefined {
    if (!media) return undefined;
    const existing = this.keys.get(media.path);
    if (existing) return `@@${existing}@@`;
    this.keys.set(media.path, key);
    this.list.push({ key, path: media.path });
    return `@@${key}@@`;
  }

  /** Placeholder per media, skipping files already registered (a file wired twice is sent once). */
  list1(prefix: string, media: MediaRef[]): string[] {
    const out: string[] = [];
    for (const m of media) {
      const token = this.ref(`${prefix}${out.length}`, m);
      if (token && !out.includes(token)) out.push(token);
    }
    return out;
  }

  /** For required inputs that were validated before compiling. */
  must(key: string, media: MediaRef | undefined): string {
    const token = this.ref(key, media);
    if (!token) throw new Error(`missing required input "${key}"`);
    return token;
  }
}

export type VideoMode = 'text' | 'first' | 'firstlast' | 'refs';

/** Which Tela video workflow the node maps to, given what is wired in. */
export function resolveVideoMode(data: VideoGenData, inputs: ResolvedInputs): { mode: VideoMode; submode: 'standard' | 'fl2va' | 'multiref'; issue: Issue | null } {
  const hasFirst = !!first(inputs.media.first);
  const hasLast = !!first(inputs.media.last);
  const refs = inputs.media.ref ?? [];
  if (data.mode === 'auto') {
    if (hasFirst || hasLast) return { mode: hasFirst && hasLast ? 'firstlast' : 'first', submode: 'fl2va', issue: null };
    if (refs.length) return { mode: 'refs', submode: 'multiref', issue: null };
    return { mode: 'text', submode: 'standard', issue: null };
  }
  if (data.mode === 'first' || data.mode === 'firstlast') {
    if (!hasFirst) return { mode: data.mode, submode: 'fl2va', issue: missingMedia('首帧', 'first') };
    if (data.mode === 'firstlast' && !hasLast) return { mode: data.mode, submode: 'fl2va', issue: missingMedia('尾帧', 'last') };
    return { mode: data.mode, submode: 'fl2va', issue: null };
  }
  if (data.mode === 'refs') {
    if (!refs.length) return { mode: data.mode, submode: 'multiref', issue: missingMedia('参考', 'ref') };
    return { mode: data.mode, submode: 'multiref', issue: null };
  }
  return { mode: 'text', submode: 'standard', issue: null };
}

function firstRefKind(mode: VideoMode, hasFirst: boolean, hasLast: boolean): string {
  if (mode === 'firstlast') return '首尾帧';
  if (!hasFirst && hasLast) return '尾帧';
  return '首帧';
}

export const VIDEO_MODE_LABEL: Record<VideoMode | 'auto', string> = {
  auto: '自动',
  text: '文生视频',
  first: '首帧',
  firstlast: '首尾帧',
  refs: '多参考',
};

export function compileNode(doc: CanvasDocument, nodeId: string): CompileResult {
  const node = doc.nodes.find((n) => n.id === nodeId);
  if (!node) return { ok: false, issues: [{ level: 'error', message: '节点不存在' }] };
  const inputs = resolveInputs(doc, nodeId);
  const base = { nodeId: node.id, nodeType: node.type, title: nodeTitle(node), inputSig: inputSignature(doc, nodeId) };
  const d = node.data;
  const warnings: Issue[] = [];
  const up = new Uploads();
  const finish = (plan: (TelaPlan | FfmpegPlan | AVPlan) & { prompt: string }): CompileResult => ({ ok: true, plan: { ...base, ...plan } as RunPlan, warnings });

  switch (d.type) {
    case 'text':
    case 'image':
    case 'video':
      return { ok: false, issues: [{ level: 'error', message: '这个节点只是素材，不需要生成' }] };

    case 'image.gen': {
      const prompt = promptOf(inputs, d.prompt);
      const issues: Issue[] = [];
      for (const r of inputs.media.ref ?? []) if (r.media.missing) issues.push(missingFile(r.media.path));
      const need = needPrompt(prompt, '');
      if (need) issues.push(need);
      if (issues.length) return { ok: false, issues };
      const refs = up.list1('ref', (inputs.media.ref ?? []).map((r) => r.media));
      return finish({
        kind: 'tela',
        task: 'image',
        prompt,
        uploads: up.list,
        versions: clampCount(d.count),
        outputs: 'images',
        params: {
          image_submode: 'standard',
          prompt,
          ...(d.negative.trim() ? { prompt_neg: d.negative.trim() } : {}),
          aspect: d.aspect,
          megapixels: d.megapixels,
          ...(refs.length ? { ref_images: refs } : {}),
          checkpoint: 'auto',
          lora: 'none',
          ...samplingParams(d, 'none', 'image.gen'),
          image_vae: 'auto',
          out_name: outName(node),
          ...seedParams(d.seed, d.count),
        },
      });
    }

    case 'video.gen': {
      const prompt = promptOf(inputs, d.prompt);
      const resolved = resolveVideoMode(d, inputs);
      const issues: Issue[] = [];
      if (resolved.issue) issues.push(resolved.issue);
      const need = needPrompt(prompt, '');
      if (need) issues.push(need);
      for (const key of ['first', 'last'] as const) issues.push(...checkMedia('', key, first(inputs.media[key])?.media, false));
      for (const r of inputs.media.ref ?? []) if (r.media.missing) issues.push(missingFile(r.media.path));
      if (resolved.mode === 'text' && ((inputs.media.ref?.length ?? 0) > 0 || inputs.media.first || inputs.media.last)) {
        warnings.push({ level: 'warning', message: '当前是「文生视频」，连着的首帧 / 尾帧 / 参考不会用到' });
      }
      if (resolved.submode === 'multiref' && (inputs.media.first || inputs.media.last)) {
        warnings.push({ level: 'warning', message: '多参考模式下，连着的首帧 / 尾帧不会用到' });
      }
      if (resolved.submode === 'fl2va' && (inputs.media.ref?.length ?? 0) > 0) {
        const what = firstRefKind(resolved.mode, !!inputs.media.first, !!inputs.media.last);
        warnings.push({ level: 'warning', message: `当前是「${what}」生视频，连着的参考图不会用到（多参考模式才会用）` });
      }
      if (d.mode === 'first' && inputs.media.last) {
        warnings.push({ level: 'warning', message: '当前是「首帧」模式，连着的尾帧不会用到；想首尾帧一起用请切到「首尾帧」' });
      }
      if (issues.length) return { ok: false, issues };
      const seconds = clampSeconds(d.seconds);
      const firstRef = resolved.submode === 'fl2va' ? up.ref('first', first(inputs.media.first)?.media) : undefined;
      // Explicit "首帧" tab must never silently become first+last just because a wire sits on `last`.
      const wantLast = resolved.submode === 'fl2va' && (resolved.mode === 'firstlast' || (d.mode === 'auto' && !!inputs.media.last));
      const lastRef = wantLast ? up.ref('last', first(inputs.media.last)?.media) : undefined;
      const refs = resolved.submode === 'multiref' ? up.list1('ref', (inputs.media.ref ?? []).map((r) => r.media)) : [];
      return finish({
        kind: 'tela',
        task: 'video',
        prompt,
        uploads: up.list,
        versions: clampCount(d.count),
        outputs: 'videos',
        params: {
          video_submode: resolved.submode,
          prompt,
          ...(d.negative.trim() ? { prompt_neg: d.negative.trim() } : {}),
          aspect: d.aspect,
          mp: d.mp,
          seconds,
          audio_mode: d.audio ? 'generate' : 'none',
          ...(firstRef ? { first_frame: firstRef } : {}),
          ...(lastRef ? { last_frame: lastRef } : {}),
          ...(refs.length ? { ref_items: refs } : {}),
          checkpoint: 'auto',
          lora: 'auto',
          ...samplingParams(d, 'auto', 'video.gen'),
          out_name: outName(node),
          ...seedParams(d.seed, d.count),
        },
      });
    }

    case 'swap': {
      const prompt = promptOf(inputs, d.prompt);
      const guide = first(inputs.media.guide)?.media;
      const role = first(inputs.media.role)?.media;
      const bg = first(inputs.media.bg)?.media;
      const issues = [...checkMedia('原视频', 'guide', guide, true), ...checkMedia('角色图', 'role', role, true), ...checkMedia('背景图', 'bg', bg, false)];
      for (const r of inputs.media.ref ?? []) if (r.media.missing) issues.push(missingFile(r.media.path));
      if (issues.length) return { ok: false, issues };
      // The background picture leads the extra references and is the only one Studio is told a role for:
      // "bg" makes the engine replace the video's setting with that picture instead of merely glancing at it.
      const bgToken = bg ? up.ref('bg', bg) : undefined;
      const refTokens = up.list1('ref', (inputs.media.ref ?? []).map((r) => r.media)).filter((t) => t !== bgToken).slice(0, MAX_REFS_SWAP - (bgToken ? 1 : 0));
      const extras = [...(bgToken ? [bgToken] : []), ...refTokens];
      return finish({
        kind: 'tela',
        task: 'swap',
        prompt,
        uploads: up.list,
        versions: 1,
        outputs: 'swaps',
        params: {
          swap_engine: 'ref2va',
          guide_video: up.must('guide', guide),
          role_image: up.must('role', role),
          ...(extras.length ? { extra_ref_images: extras, extra_ref_roles: extras.map((_, i) => (bgToken && i === 0 ? 'bg' : '')) } : {}),
          is_turnaround: d.turnaround,
          keep_bg: d.keepBg,
          blur_mode: d.blur,
          char_type: d.charType,
          ...(d.roleDesc.trim() ? { role_desc: d.roleDesc.trim() } : {}),
          ...(d.targetDesc.trim() ? { target_desc: d.targetDesc.trim() } : {}),
          ...(prompt ? { custom_prompt: prompt } : {}),
          duration_mode: d.durationMode,
          aspect: 'auto',
          size: 'auto',
          checkpoint: 'auto',
          lora: 'auto',
          ...samplingParams(d, 'auto', 'swap'),
          out_name: outName(node),
          ...seedParams(-1, 1),
        },
      });
    }

    case 'inpaint': {
      const prompt = promptOf(inputs, d.prompt);
      const canvas = first(inputs.media.canvas)?.media;
      const mask = first(inputs.media.mask)?.media;
      const issues = [...checkMedia('原图', 'canvas', canvas, true), ...checkMedia('蒙版', 'mask', mask, true)];
      if (issues.length) return { ok: false, issues };
      return finish({
        kind: 'tela',
        task: 'image',
        prompt,
        uploads: up.list,
        versions: clampCount(1),
        outputs: 'images',
        params: {
          image_submode: 'inpaint',
          prompt,
          canvas_path: up.must('canvas', canvas),
          mask_path: up.must('mask', mask),
          mask_invert: false,
          mask_grow: Math.round(d.maskGrow),
          mask_feather: Math.round(d.maskFeather),
          denoise: d.denoise,
          facefix: false,
          checkpoint: 'auto',
          lora: 'none',
          ...samplingParams(d, 'auto', 'inpaint'),
          image_vae: 'auto',
          out_name: outName(node),
          ...seedParams(-1, 1),
        },
      });
    }

    case 'latent':
    case 'continueAV':
    case 'decodeAV': {
      const start = d.type === 'latent';
      const decode = d.type === 'decodeAV';
      const port = start ? 'first' : 'clip';
      const refs = (inputs.media[port] ?? []).map(r => r.media);
      const prompt = decode ? '' : promptOf(inputs, d.prompt);
      const issues = refs.filter(r => r.missing).map(r => missingFile(r.path));
      const wired = doc.edges.filter(e => e.target === nodeId && e.targetHandle?.split(':')[1] === port);
      if (wired.length > refs.length) issues.push({level:'error',message:'还有上游素材没有生成，暂时无法继续',fix:{kind:'port',portId:port}});
      if (!start && !refs.length) issues.push(missingMedia('带潜变量的镜头',port));
      if (!decode && !prompt.trim()) issues.push(needPrompt(prompt,'视频')!);
      if (issues.length) return {ok:false,issues};
      return finish({kind:'av',op:d.type,inputs:refs.map(r=>r.path),prompt,
        frames:decode ? 73 : d.frames,vertical:start && d.vertical,
        sigma:decode ? '' : d.sigma.trim(), blocks:decode ? '' : d.blocks.trim(),
        noise:d.type === 'continueAV' ? d.noise : 0, seed:decode ? -1 : normalizeSeed(d.seed)});
    }
    case 'extend': {
      const prompt = promptOf(inputs, d.prompt);
      const clip = first(inputs.media.clip)?.media;
      const issues = checkMedia('原视频', 'clip', clip, true);
      if (issues.length) return { ok: false, issues };
      return finish({
        kind: 'tela',
        task: 'video',
        prompt,
        uploads: up.list,
        versions: 1,
        outputs: 'videos',
        params: {
          video_submode: 'extend',
          extend_clip: up.must('clip', clip),
          extend_frames: Math.max(0, Math.round(d.frames)),
          extend_soft: d.soft,
          extend_no_audio: d.noAudio,
          ...(prompt ? { prompt } : {}),
          seconds: d.frames > 0 ? clampSeconds(d.frames / 24) : 5,
          checkpoint: 'auto',
          lora: 'auto',
          ...samplingParams(d, 'auto', 'extend'),
          out_name: outName(node),
          ...seedParams(-1, 1),
        },
      });
    }

    case 'dub': {
      const prompt = promptOf(inputs, d.prompt);
      const clip = first(inputs.media.clip)?.media;
      const issues = checkMedia('原视频', 'clip', clip, true);
      if (issues.length) return { ok: false, issues };
      return finish({
        kind: 'tela',
        task: 'video',
        prompt,
        uploads: up.list,
        versions: 1,
        outputs: 'videos',
        params: {
          video_submode: 'dub',
          dub_video: up.must('clip', clip),
          ...(prompt ? { prompt } : {}),
          audio_mode: 'generate',
          checkpoint: 'auto',
          lora: 'auto',
          ...samplingParams(d, 'auto', 'dub'),
          out_name: outName(node),
          ...seedParams(-1, 1),
        },
      });
    }

    case 'upscale': {
      const clip = first(inputs.media.clip)?.media;
      const issues = checkMedia('素材', 'clip', clip, true);
      if (issues.length) return { ok: false, issues };
      return finish({
        kind: 'tela',
        task: 'upscale',
        prompt: '',
        uploads: up.list,
        versions: 1,
        outputs: 'upscales',
        params: {
          input_path: up.must('clip', clip),
          upscaler: d.upscaler,
          scale: d.scale,
          quant: 'int8',
          color_fix: 'lab',
          crf: 16,
          out_name: outName(node),
          ...seedParams(-1, 1),
        },
      });
    }

    case 'frame': {
      const clip = first(inputs.media.clip)?.media;
      const issues = checkMedia('原视频', 'clip', clip, true);
      if (issues.length) return { ok: false, issues };
      return finish({
        kind: 'ffmpeg',
        op: 'extractFrame',
        prompt: '',
        input: clip?.path ?? '',
        position: d.position,
        at: Math.max(0, d.at),
      });
    }

    case 'trim': {
      const clip = first(inputs.media.clip)?.media;
      const issues = checkMedia('原视频', 'clip', clip, true);
      if (issues.length) return { ok: false, issues };
      const start = Math.max(0, d.start);
      const end = Math.max(0, d.end);
      // end 0 means "to the last frame"; the clip's length is only known once FFmpeg reads it.
      if (end > 0 && end <= start) return { ok: false, issues: [{ level: 'error', message: '结束秒要比开始秒晚；一直到结尾就把结束秒填 0' }] };
      // How tall the picture is only the executor knows; it refuses a crop that leaves nothing.
      const cropTop = Math.max(0, Math.round(d.cropTop));
      const cropBottom = Math.max(0, Math.round(d.cropBottom));
      return finish({ kind: 'ffmpeg', op: 'trim', prompt: '', input: clip?.path ?? '', start, end, cropTop, cropBottom });
    }

    case 'edit': {
      const clips = (inputs.media.clip ?? []).map((r) => r.media);
      const issues: Issue[] = clips.length ? [] : [missingMedia('视频', 'clip')];
      if (clips.length === 1) issues.push({ level: 'error', message: '至少连两段视频才能拼接', fix: { kind: 'port', portId: 'clip' } });
      for (const c of clips) if (c.missing) issues.push(missingFile(c.path));
      if (issues.length) return { ok: false, issues };
      return finish({ kind: 'ffmpeg', op: 'concat', prompt: '', inputs: clips.slice(0, MAX_EDIT_CLIPS).map((c) => c.path), normalizeAudio: d.normalizeAudio });
    }

    case 'shots': {
      const shots = d.shots.filter((s) => s.prompt.trim());
      if (!shots.length) return { ok: false, issues: [{ level: 'error', message: '至少写一个镜头的提示词', fix: { kind: 'shots' } }] };
      const firstFrame = first(inputs.media.first)?.media;
      const issues = checkMedia('首帧', 'first', firstFrame, false);
      if (issues.length) return { ok: false, issues };
      return finish({
        kind: 'tela',
        task: 'video',
        prompt: shots.map((s) => s.prompt.trim()).join('\n'),
        uploads: up.list,
        versions: shots.length,
        outputs: 'videos',
        params: {
          video_submode: 'shots',
          shots: shots.map((s) => ({ prompt: s.prompt.trim(), seconds: clampSeconds(s.seconds), chain: s.chain })),
          shots_follow_first: d.followFirst,
          shots_split_export: true,
          aspect: d.aspect,
          mp: d.mp,
          ...(firstFrame ? { first_frame: up.ref('first', firstFrame) } : {}),
          checkpoint: 'auto',
          lora: 'auto',
          ...samplingParams(d, 'auto', 'shots'),
          audio_mode: 'generate',
          out_name: outName(node),
          ...seedParams(-1, 1),
        },
      });
    }
  }
}
