// The canvas document: nodes, wires and the pure functions that read and change them.
// Nothing here touches the DOM, React or Node — it is shared by the UI and the host.

import { z } from 'zod';
import type { MediaRef } from './media';
import { randomId } from './ids';
import { IMAGE_ASPECTS, IMAGE_MP, VIDEO_ASPECTS, VIDEO_MP } from './options';
import { inPorts, outPort, parseInHandle, typesCompatible } from './node-types';

export const NODE_TYPES = [
  'text',
  'image',
  'video',
  'image.gen',
  'video.gen',
  'swap',
  'inpaint',
  'latent', 'continueAV', 'decodeAV',
  'extend',
  'dub',
  'upscale',
  'frame',
  'trim',
  'edit',
  'shots',
] as const;
export type NodeType = (typeof NODE_TYPES)[number];
export const DOCUMENT_SCHEMA = 1;

export type Vec2 = { x: number; y: number };

/** One finished output of a node. Every run appends versions; the user picks the active one. */
export type Version = {
  id: string;
  runId: string;
  index: number;
  createdAt: string;
  media: MediaRef;
  source: 'generated' | 'imported';
  seed?: number;
  taskId?: string;
};

type BaseData = {
  title: string;
  versions: Version[];
  activeVersionId: string | null;
  /** The run currently shown on the node (latest run), if any. */
  runId: string | null;
  /** Signature of the upstream outputs the last finished run was made from. */
  inputSig?: string;
  note?: string;
  /** Pinned by the user to show up in the project library panel. */
  starred?: boolean;
};

/** Optional sampling overrides shared by Tela generation workflows (`steps` 0 = follow the workflow default). */
export type SamplingSettings = {
  steps?: number;
  sampler?: string;
  cfg?: number;
  /** For workflows whose default `lora` is `'auto'`: `'none'` skips the acceleration LoRA and uses raw weights. */
  loraMode?: 'auto' | 'none';
  /** Id of one of Studio's named recipes (see studio-recipes.ts). While set it replaces the three values above; '' = automatic. */
  recipe?: string;
};

export type TextData = BaseData & { type: 'text'; text: string };
export type ImageData = BaseData & { type: 'image'; source: MediaRef | null };
export type VideoData = BaseData & { type: 'video'; source: MediaRef | null };
export type ImageGenData = BaseData & SamplingSettings & {
  type: 'image.gen';
  prompt: string;
  negative: string;
  aspect: (typeof IMAGE_ASPECTS)[number];
  megapixels: (typeof IMAGE_MP)[number];
  count: number;
  seed: number;
};
export type VideoGenData = BaseData & SamplingSettings & {
  type: 'video.gen';
  prompt: string;
  negative: string;
  /** auto = decided by what is wired in. */
  mode: 'auto' | 'text' | 'first' | 'firstlast' | 'refs';
  aspect: (typeof VIDEO_ASPECTS)[number];
  mp: (typeof VIDEO_MP)[number];
  seconds: number;
  count: number;
  seed: number;
  audio: boolean;
};
export type SwapData = BaseData & SamplingSettings & {
  type: 'swap';
  roleDesc: string;
  targetDesc: string;
  prompt: string;
  charType: 'anime' | 'cartoon_3d' | 'realistic';
  turnaround: boolean;
  keepBg: boolean;
  /** How the performer in the guide video is blurred before the engine sees it; a sharp performer gets copied, not replaced. `whole` blurs the entire frame (done by the canvas, Studio only knows the other two). */
  blur: 'none' | 'head_only' | 'full_body' | 'whole';
  durationMode: 'preview_5s' | 'full';
};
export type InpaintData = BaseData & SamplingSettings & {
  type: 'inpaint';
  prompt: string;
  denoise: number;
  maskGrow: number;
  maskFeather: number;
};
export type ExtendData = BaseData & SamplingSettings & { type: 'extend'; prompt: string; frames: number; soft: boolean; noAudio: boolean };
export type DubData = BaseData & SamplingSettings & { type: 'dub'; prompt: string };
export type UpscaleData = BaseData & { type: 'upscale'; upscaler: string; scale: number };
export type FrameData = BaseData & { type: 'frame'; position: 'first' | 'last' | 'time'; at: number };
/** `end` 0 keeps everything from `start` to the last frame; `cropTop` / `cropBottom` shave strips of pixels off the picture. */
export type TrimData = BaseData & { type: 'trim'; start: number; end: number; cropTop: number; cropBottom: number };
export type EditData = BaseData & { type: 'edit'; normalizeAudio: boolean };
export type ShotItem = { id: string; prompt: string; seconds: number; chain: boolean };
export type ShotsData = BaseData & SamplingSettings & {
  type: 'shots';
  shots: ShotItem[];
  aspect: (typeof VIDEO_ASPECTS)[number];
  mp: (typeof VIDEO_MP)[number];
  followFirst: boolean;
};

export type NodeDataMap = {
  text: TextData;
  image: ImageData;
  video: VideoData;
  'image.gen': ImageGenData;
  'video.gen': VideoGenData;
  swap: SwapData;
  inpaint: InpaintData;
  latent: BaseData & { sigma: string; blocks: string; type: 'latent'; prompt: string; frames: number; vertical: boolean; seed: number };
  continueAV: BaseData & { sigma: string; blocks: string; type: 'continueAV'; prompt: string; frames: number; noise: number; seed: number };
  decodeAV: BaseData & { type: 'decodeAV' };
  extend: ExtendData;
  dub: DubData;
  upscale: UpscaleData;
  frame: FrameData;
  trim: TrimData;
  edit: EditData;
  shots: ShotsData;
};
export type NodeData = NodeDataMap[NodeType];
export type NodeDataOf<T extends NodeType> = NodeDataMap[T];

export type CanvasNode = {
  id: string;
  type: NodeType;
  position: Vec2;
  data: NodeData;
};
export type CanvasEdge = {
  id: string;
  source: string;
  sourceHandle: string | null;
  target: string;
  targetHandle: string | null;
};
export type CanvasDocument = {
  schema: typeof DOCUMENT_SCHEMA;
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  viewport: { x: number; y: number; zoom: number };
};

// ---------------------------------------------------------------------------
// Defaults
// ---------------------------------------------------------------------------

export function defaultData(type: NodeType): NodeData {
  const base = { title: '', versions: [], activeVersionId: null, runId: null };
  const sampling = { steps: 0, sampler: 'auto', cfg: 1, recipe: '' };
  const loraSampling = { ...sampling, loraMode: 'auto' as const };
  switch (type) {
    case 'text':
      return { ...base, type, text: '' };
    case 'image':
      return { ...base, type, source: null };
    case 'video':
      return { ...base, type, source: null };
    case 'image.gen':
      return { ...base, ...sampling, type, prompt: '', negative: '', aspect: '3:4', megapixels: '4mp', count: 1, seed: -1 };
    case 'video.gen':
      return { ...base, ...loraSampling, type, prompt: '', negative: '', mode: 'auto', aspect: '16:9', mp: '0.5', seconds: 5, count: 1, seed: -1, audio: true };
    case 'swap':
      return { ...base, ...loraSampling, type, roleDesc: '', targetDesc: '', prompt: '', charType: 'anime', turnaround: false, keepBg: true, blur: 'full_body', durationMode: 'preview_5s' };
    case 'inpaint':
      return { ...base, ...loraSampling, type, prompt: '', denoise: 0.85, maskGrow: 8, maskFeather: 4 };
    case 'latent': return { ...base, type, sigma: '', blocks: '', prompt: '', frames: 73, vertical: false, seed: -1 };
    case 'continueAV': return { ...base, type, sigma: '', blocks: '', prompt: '', frames: 73, noise: 0, seed: -1 };
    case 'decodeAV': return { ...base, type };
    case 'extend':
      return { ...base, ...loraSampling, type, prompt: '', frames: 0, soft: false, noAudio: false };
    case 'dub':
      return { ...base, ...loraSampling, type, prompt: '' };
    case 'upscale':
      return { ...base, type, upscaler: 'seedvr2-3b', scale: 2 };
    case 'frame':
      return { ...base, type, position: 'last', at: 0 };
    case 'trim':
      return { ...base, type, start: 0, end: 0, cropTop: 0, cropBottom: 0 };
    case 'edit':
      return { ...base, type, normalizeAudio: true };
    case 'shots':
      return { ...base, ...loraSampling, type, shots: [newShot()], aspect: '16:9', mp: '0.5', followFirst: true };
  }
}

export function newShot(): ShotItem {
  return { id: randomId('shot', 6), prompt: '', seconds: 5, chain: true };
}

export function createNode(type: NodeType, position: Vec2, counter = 1): CanvasNode {
  const label = type === 'image.gen' || type === 'video.gen' ? `${NODE_LABEL[type]} ${counter}` : '';
  return { id: randomId('n'), type, position, data: { ...defaultData(type), title: label } };
}

export const NODE_LABEL: Record<NodeType, string> = {
  text: '文本',
  image: '图片',
  video: '视频',
  'image.gen': '生图',
  'video.gen': '视频',
  swap: '替换人物',
  inpaint: '局部重绘',
  latent: '潜空间首镜',
  continueAV: '无损续拍',
  decodeAV: '连续解码',
  extend: '视频延长',
  dub: '视频配音',
  upscale: '高清放大',
  frame: '抽帧',
  trim: '裁剪',
  edit: '拼接成片',
  shots: '多镜头',
};

export function nodeTitle(node: Pick<CanvasNode, 'type' | 'data'>): string {
  return node.data.title.trim() || NODE_LABEL[node.type];
}

export function createDocument(title: string, id = randomId('p', 8)): CanvasDocument {
  const now = new Date().toISOString();
  return { schema: DOCUMENT_SCHEMA, id, title, createdAt: now, updatedAt: now, nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 } };
}

// ---------------------------------------------------------------------------
// Persistence schema (tolerant: fills defaults, drops unknown keys)
// ---------------------------------------------------------------------------

const mediaRefSchema = z.object({
  path: z.string(),
  kind: z.enum(['image', 'video', 'audio']),
  width: z.number().optional(),
  height: z.number().optional(),
  durationSec: z.number().optional(),
  fps: z.number().optional(),
  hasAudio: z.boolean().optional(),
  bytes: z.number().optional(),
  sha256: z.string().optional(),
  poster: z.string().optional(),
  proxy: z.string().optional(),
  missing: z.boolean().optional(),
});

const versionSchema = z.object({
  id: z.string(),
  runId: z.string(),
  index: z.number().int().nonnegative(),
  createdAt: z.string(),
  media: mediaRefSchema,
  source: z.enum(['generated', 'imported']).default('generated'),
  seed: z.number().optional(),
  taskId: z.string().optional(),
});

const baseShape = {
  title: z.string().default(''),
  versions: z.array(versionSchema).default([]),
  activeVersionId: z.string().nullable().default(null),
  runId: z.string().nullable().default(null),
  inputSig: z.string().optional(),
  note: z.string().optional(),
  starred: z.boolean().optional(),
};

const samplingShape = {
  steps: z.number().int().min(0).max(150).default(0),
  sampler: z.string().default('auto'),
  cfg: z.number().min(0.5).max(20).default(1),
  recipe: z.string().default(''),
};
const loraSamplingShape = {
  ...samplingShape,
  loraMode: z.enum(['auto', 'none']).default('auto'),
};

const nodeDataSchema = z.discriminatedUnion('type', [
  z.object({ ...baseShape, type: z.literal('text'), text: z.string().default('') }),
  z.object({ ...baseShape, type: z.literal('image'), source: mediaRefSchema.nullable().default(null) }),
  z.object({ ...baseShape, type: z.literal('video'), source: mediaRefSchema.nullable().default(null) }),
  z.object({
    ...baseShape,
    ...samplingShape,
    type: z.literal('image.gen'),
    prompt: z.string().default(''),
    negative: z.string().default(''),
    aspect: z.enum(IMAGE_ASPECTS).default('3:4'),
    megapixels: z.enum(IMAGE_MP).default('4mp'),
    count: z.number().default(1),
    seed: z.number().default(-1),
  }),
  z.object({
    ...baseShape,
    ...loraSamplingShape,
    type: z.literal('video.gen'),
    prompt: z.string().default(''),
    negative: z.string().default(''),
    mode: z.enum(['auto', 'text', 'first', 'firstlast', 'refs']).default('auto'),
    aspect: z.enum(VIDEO_ASPECTS).default('16:9'),
    mp: z.enum(VIDEO_MP).default('0.5'),
    seconds: z.number().default(5),
    count: z.number().default(1),
    seed: z.number().default(-1),
    audio: z.boolean().default(true),
  }),
  z.object({
    ...baseShape,
    ...loraSamplingShape,
    type: z.literal('swap'),
    roleDesc: z.string().default(''),
    targetDesc: z.string().default(''),
    prompt: z.string().default(''),
    charType: z.enum(['anime', 'cartoon_3d', 'realistic']).default('anime'),
    turnaround: z.boolean().default(false),
    keepBg: z.boolean().default(true),
    blur: z.enum(['none', 'head_only', 'full_body', 'whole']).default('full_body'),
    durationMode: z.enum(['preview_5s', 'full']).default('preview_5s'),
  }),
  z.object({
    ...baseShape,
    ...loraSamplingShape,
    type: z.literal('inpaint'),
    prompt: z.string().default(''),
    denoise: z.number().default(0.85),
    maskGrow: z.number().default(8),
    maskFeather: z.number().default(4),
  }),
  z.object({
    ...baseShape,
    ...loraSamplingShape,
    type: z.literal('extend'),
    prompt: z.string().default(''),
    frames: z.number().default(0),
    soft: z.boolean().default(false),
    noAudio: z.boolean().default(false),
  }),
  z.object({ ...baseShape, type: z.literal('latent'), sigma: z.string().default(''), blocks: z.string().default(''), prompt: z.string().default(''), frames: z.number().default(73), vertical: z.boolean().default(false), seed: z.number().default(-1) }),
  z.object({ ...baseShape, type: z.literal('continueAV'), sigma: z.string().default(''), blocks: z.string().default(''), prompt: z.string().default(''), frames: z.number().default(73), noise: z.number().default(0), seed: z.number().default(-1) }),
  z.object({ ...baseShape, type: z.literal('decodeAV') }),
  z.object({ ...baseShape, ...loraSamplingShape, type: z.literal('dub'), prompt: z.string().default('') }),
  z.object({ ...baseShape, type: z.literal('upscale'), upscaler: z.string().default('seedvr2-3b'), scale: z.number().default(2) }),
  z.object({
    ...baseShape,
    type: z.literal('frame'),
    position: z.enum(['first', 'last', 'time']).default('last'),
    at: z.number().default(0),
  }),
  z.object({
    ...baseShape,
    type: z.literal('trim'),
    start: z.number().min(0).default(0),
    end: z.number().min(0).default(0),
    cropTop: z.number().min(0).default(0),
    cropBottom: z.number().min(0).default(0),
  }),
  z.object({ ...baseShape, type: z.literal('edit'), normalizeAudio: z.boolean().default(true) }),
  z.object({
    ...baseShape,
    ...loraSamplingShape,
    type: z.literal('shots'),
    shots: z
      .array(z.object({ id: z.string(), prompt: z.string().default(''), seconds: z.number().default(5), chain: z.boolean().default(true) }))
      .default([]),
    aspect: z.enum(VIDEO_ASPECTS).default('16:9'),
    mp: z.enum(VIDEO_MP).default('0.5'),
    followFirst: z.boolean().default(true),
  }),
]);

const nodeSchema = z.object({
  id: z.string(),
  type: z.enum(NODE_TYPES),
  position: z.object({ x: z.number(), y: z.number() }),
  data: nodeDataSchema,
});

const edgeSchema = z.object({
  id: z.string(),
  source: z.string(),
  sourceHandle: z.string().nullable().optional(),
  target: z.string(),
  targetHandle: z.string().nullable().optional(),
});

const documentSchema = z.object({
  schema: z.number().default(DOCUMENT_SCHEMA),
  id: z.string(),
  title: z.string().default('未命名画布'),
  createdAt: z.string(),
  updatedAt: z.string(),
  nodes: z.array(nodeSchema),
  edges: z.array(edgeSchema),
  viewport: z.object({ x: z.number().default(0), y: z.number().default(0), zoom: z.number().min(0.05).max(4).default(1) }),
});

export type ParseResult = { ok: true; doc: CanvasDocument } | { ok: false; error: string };

export function parseDocument(raw: unknown): ParseResult {
  const parsed = documentSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return { ok: false, error: issue ? `${issue.path.join('.')}: ${issue.message}` : '画布文件格式不对' };
  }
  const doc = parsed.data;
  // Drop wires that point at nodes or handles that no longer exist.
  const byId = new Map(doc.nodes.map((n) => [n.id, n]));
  const validHandle = (nodeId: string, handle: string | null | undefined, dir: 'in' | 'out') => {
    const node = byId.get(nodeId);
    if (!node) return false;
    if (dir === 'out') return handle === 'out' || handle === null || handle === undefined;
    if (!handle) return false;
    const parsedHandle = parseInHandle(handle);
    return !!parsedHandle && inPorts(node.type).some((p) => p.id === parsedHandle.portId);
  };
  const edges: CanvasEdge[] = [];
  for (const e of doc.edges) {
    if (!byId.has(e.source) || !byId.has(e.target) || e.source === e.target) continue;
    if (!validHandle(e.source, e.sourceHandle, 'out') || !validHandle(e.target, e.targetHandle, 'in')) continue;
    edges.push({ ...e, sourceHandle: e.sourceHandle ?? null, targetHandle: e.targetHandle ?? null });
  }
  const nodes = doc.nodes.map((n) => {
    const data = { ...n.data };
    if (data.activeVersionId && !data.versions.some((v) => v.id === data.activeVersionId)) data.activeVersionId = null;
    if (!data.activeVersionId && data.versions.length) data.activeVersionId = data.versions[data.versions.length - 1].id;
    return { ...n, data } as CanvasNode;
  });
  return { ok: true, doc: { ...doc, schema: DOCUMENT_SCHEMA, nodes, edges } };
}

// ---------------------------------------------------------------------------
// Reading the graph
// ---------------------------------------------------------------------------

export type NodeOutput =
  | { kind: 'text'; text: string; versionId: null }
  | { kind: 'image' | 'video' | 'audio'; media: MediaRef; versionId: string | null };

export function activeVersion(node: Pick<CanvasNode, 'data'>): Version | null {
  const d = node.data;
  if (d.activeVersionId) {
    const found = d.versions.find((v) => v.id === d.activeVersionId);
    if (found) return found;
  }
  return d.versions.length ? d.versions[d.versions.length - 1] : null;
}

/** What the node currently emits through its output wire, or null when it has nothing yet. */
export function outputOf(node: CanvasNode): NodeOutput | null {
  const d = node.data;
  switch (d.type) {
    case 'text':
      return d.text.trim() ? { kind: 'text', text: d.text, versionId: null } : null;
    case 'image':
    case 'video':
      return d.source ? { kind: d.source.kind, media: d.source, versionId: null } : null;
    default: {
      const v = activeVersion(node);
      return v ? { kind: v.media.kind, media: v.media, versionId: v.id } : null;
    }
  }
}

export type MediaInput = { nodeId: string; portId: string; slot: number; media: MediaRef; versionId: string | null };
export type TextInput = { nodeId: string; portId: string; text: string };
export type ResolvedInputs = { media: Record<string, MediaInput[]>; text: Record<string, TextInput[]> };

/** Wires into `nodeId`, grouped by input port; media inputs keep their slot order. */
export function resolveInputs(doc: Pick<CanvasDocument, 'nodes' | 'edges'>, nodeId: string): ResolvedInputs {
  const byId = new Map(doc.nodes.map((n) => [n.id, n]));
  const node = byId.get(nodeId);
  const res: ResolvedInputs = { media: {}, text: {} };
  if (!node) return res;
  const incoming = doc.edges
    .filter((e) => e.target === nodeId && e.targetHandle)
    .map((e) => ({ e, h: parseInHandle(e.targetHandle ?? '') }))
    .filter((x): x is { e: CanvasEdge; h: { portId: string; slot: number } } => x.h !== null)
    .sort((a, b) => a.h.portId.localeCompare(b.h.portId) || a.h.slot - b.h.slot);
  for (const { e, h } of incoming) {
    const src = byId.get(e.source);
    const port = inPorts(node.type).find((p) => p.id === h.portId);
    if (!src || !port) continue;
    const out = outputOf(src);
    if (!out) continue;
    if (out.kind === 'text') {
      (res.text[h.portId] ??= []).push({ nodeId: src.id, portId: h.portId, text: out.text });
    } else if (port.type === out.kind || port.type === 'media') {
      (res.media[h.portId] ??= []).push({ nodeId: src.id, portId: h.portId, slot: h.slot, media: out.media, versionId: out.versionId });
    }
  }
  for (const key of Object.keys(res.media)) {
    const port = inPorts(node.type).find((p) => p.id === key);
    const max = port?.max ?? 1;
    res.media[key] = res.media[key].slice(0, max);
  }
  return res;
}

/** The prompt a generation node sends: wired-in text first, then its own text box. */
export function composePrompt(inputs: ResolvedInputs, own: string): string {
  const parts = [...(inputs.text.prompt ?? []).map((t) => t.text.trim()), own.trim()].filter(Boolean);
  return parts.join('\n\n');
}

/** Stable description of everything flowing into a node; used to mark downstream nodes stale. */
export function inputSignature(doc: Pick<CanvasDocument, 'nodes' | 'edges'>, nodeId: string): string {
  const inputs = resolveInputs(doc, nodeId);
  const media = Object.entries(inputs.media).map(([k, list]) => `${k}:${list.map((m) => `${m.media.path}#${m.versionId ?? ''}`).join(',')}`);
  const text = Object.entries(inputs.text).map(([k, list]) => `${k}:${list.map((t) => t.text).join('\u0001')}`);
  return [...media, ...text].join('\u0002');
}

/** All ancestors of a node, closest first, each once. */
export function upstreamIds(doc: Pick<CanvasDocument, 'edges'>, nodeId: string): string[] {
  const seen = new Set<string>();
  const order: string[] = [];
  const walk = (id: string) => {
    for (const e of doc.edges) {
      if (e.target === id && !seen.has(e.source)) {
        seen.add(e.source);
        walk(e.source);
        order.push(e.source);
      }
    }
  };
  walk(nodeId);
  return order;
}

/** All descendants (everything that depends on the node). */
export function downstreamIds(doc: Pick<CanvasDocument, 'edges'>, nodeId: string): string[] {
  const seen = new Set<string>();
  const order: string[] = [];
  const walk = (id: string) => {
    for (const e of doc.edges) {
      if (e.source === id && !seen.has(e.target)) {
        seen.add(e.target);
        walk(e.target);
        order.push(e.target);
      }
    }
  };
  walk(nodeId);
  return order;
}

export function wouldCycle(doc: Pick<CanvasDocument, 'edges'>, source: string, target: string): boolean {
  if (source === target) return true;
  return upstreamIds(doc, source).includes(target);
}

/** Nodes that can run right now, upstream first (the node itself, then what depends on it). */
export function chainOrder(doc: Pick<CanvasDocument, 'nodes' | 'edges'>, nodeId: string, includeDownstream: boolean): CanvasNode[] {
  const byId = new Map(doc.nodes.map((n) => [n.id, n]));
  const ids = [nodeId, ...(includeDownstream ? downstreamIds(doc, nodeId) : [])];
  const ready: CanvasNode[] = [];
  const done = new Set<string>();
  let progress = true;
  while (progress && ready.length < ids.length) {
    progress = false;
    for (const id of ids) {
      if (done.has(id)) continue;
      const node = byId.get(id);
      if (!node) {
        done.add(id);
        continue;
      }
      const ups = doc.edges.filter((e) => e.target === id).map((e) => e.source);
      if (ups.every((u) => done.has(u) || !ids.includes(u))) {
        done.add(id);
        ready.push(node);
        progress = true;
      }
    }
  }
  return ready;
}

/** A node is stale when its last run used different upstream outputs than what is wired now. */
export function isStale(doc: Pick<CanvasDocument, 'nodes' | 'edges'>, node: CanvasNode): boolean {
  const d = node.data;
  if (d.type === 'text' || d.type === 'image' || d.type === 'video') return false;
  if (!d.versions.length || d.inputSig === undefined) return false;
  return d.inputSig !== inputSignature(doc, node.id);
}

// ---------------------------------------------------------------------------
// Changing the graph
// ---------------------------------------------------------------------------

export type ConnectResult = { ok: true; edge: CanvasEdge; replaced: CanvasEdge | null } | { ok: false; reason: string };

function firstFreeSlot(occupied: Set<number>, max: number): number {
  for (let i = 0; i < max; i++) if (!occupied.has(i)) return i;
  return -1;
}

/**
 * Decide which handle a dropped wire lands on. `targetHandle` may be an exact
 * slot ("in:ref:2"), a bare port ("in:ref") or missing; the last two mean
 * "first free slot".
 */
export function landingHandle(doc: Pick<CanvasDocument, 'edges'>, targetId: string, targetType: NodeType, portId: string, targetHandle?: string | null): string | null {
  const port = inPorts(targetType).find((p) => p.id === portId);
  if (!port) return null;
  if (!port.multi) return `in:${portId}`;
  const parsed = targetHandle ? parseInHandle(targetHandle) : null;
  if (parsed && parsed.portId === portId && targetHandle && targetHandle !== `in:${portId}`) return targetHandle;
  const occupied = new Set<number>();
  for (const e of doc.edges) {
    if (e.target !== targetId || !e.targetHandle) continue;
    const h = parseInHandle(e.targetHandle);
    if (h && h.portId === portId) occupied.add(h.slot);
  }
  const slot = firstFreeSlot(occupied, port.max ?? 1);
  return slot < 0 ? null : `in:${portId}:${slot}`;
}

/**
 * Wire `source`'s output into `target`'s input `portId`. A single-input port
 * holds one wire, so a new one replaces the old; multi-inputs take a free slot.
 */
export function connect(doc: Pick<CanvasDocument, 'nodes' | 'edges'>, source: string, target: string, portId: string, targetHandle?: string | null): ConnectResult {
  if (source === target) return { ok: false, reason: '不能连到自己' };
  const src = doc.nodes.find((n) => n.id === source);
  const dst = doc.nodes.find((n) => n.id === target);
  if (!src || !dst) return { ok: false, reason: '节点不存在' };
  const port = inPorts(dst.type).find((p) => p.id === portId);
  if (!port) return { ok: false, reason: '这个节点没有这种输入' };
  if (!typesCompatible(src.type, dst.type, portId)) {
    return { ok: false, reason: `「${NODE_LABEL[src.type]}」的输出接不到「${port.label}」` };
  }
  // A port the chosen workflow will not read (first or last on multi-reference, anything but the
  // prompt on text-to-video) is refused when it is named explicitly, exactly as choosePort refuses to pick it.
  if (dst.type === 'video.gen' && dst.data.type === 'video.gen' && !videoInPortsForMode(dst.data.mode).includes(portId)) {
    return { ok: false, reason: `当前是「${VIDEO_MODE_NAME[dst.data.mode]}」模式，用不到「${port.label}」` };
  }
  if (wouldCycle(doc, source, target)) return { ok: false, reason: '这样连会绕成一个圈' };
  const handle = landingHandle(doc, target, dst.type, portId, targetHandle);
  if (!handle) return { ok: false, reason: `「${port.label}」已经接满了` };
  let replaced: CanvasEdge | null = null;
  for (const e of doc.edges) {
    if (e.target === target && e.targetHandle === handle) replaced = e;
  }
  const edge: CanvasEdge = { id: randomId('e', 8), source, sourceHandle: 'out', target, targetHandle: handle };
  return { ok: true, edge, replaced };
}

export type PortChoice = { ok: true; portId: string; replaced: boolean } | { ok: false; reason: string; alreadyLinked: boolean };

/** Input ports a video node actually uses in the chosen mode. `auto` keeps every port available. */
export function videoInPortsForMode(mode: VideoGenData['mode']): string[] {
  switch (mode) {
    case 'text': return ['prompt'];
    case 'first': return ['prompt', 'first'];
    case 'firstlast': return ['prompt', 'first', 'last'];
    case 'refs': return ['prompt', 'ref'];
    default: return ['prompt', 'first', 'last', 'ref'];
  }
}

const VIDEO_MODE_NAME: Record<VideoGenData['mode'], string> = {
  auto: '自动', text: '文生视频', first: '首帧', firstlast: '首尾帧', refs: '多参考',
};

/**
 * Which input of `target` a wire from `source` should take when it is simply dropped on the
 * node: the first input that fits and is free, exact type before the loose "media" ones, each in
 * the order the inputs are listed. Only when every fitting input already has a wire does it take
 * the first single-input one over that wire (a full multi-input is never replaced).
 */
export function choosePort(doc: Pick<CanvasDocument, 'nodes' | 'edges'>, source: string, target: string): PortChoice {
  const src = doc.nodes.find((n) => n.id === source);
  const dst = doc.nodes.find((n) => n.id === target);
  if (!src || !dst) return { ok: false, reason: '节点不存在', alreadyLinked: false };
  if (source === target) return { ok: false, reason: '不能连到自己', alreadyLinked: false };
  if (wouldCycle(doc, source, target)) return { ok: false, reason: '这样连会绕成一个圈', alreadyLinked: false };
  const out = outPort(src.type).type;
  const allIn = inPorts(dst.type);
  const activeIds = dst.type === 'video.gen' ? videoInPortsForMode(dst.data.type === 'video.gen' ? dst.data.mode : 'auto') : null;
  const activeIn = activeIds ? allIn.filter((p) => activeIds.includes(p.id)) : allIn;
  const fits = activeIn.filter((p) => typesCompatible(src.type, dst.type, p.id));
  if (!fits.length) {
    const wantsList = activeIn.map((p) => p.label).join('、');
    const hiddenByMode = dst.type === 'video.gen' && allIn.some((p) => typesCompatible(src.type, dst.type, p.id));
    if (hiddenByMode && dst.data.type === 'video.gen') {
      return { ok: false, reason: `当前是「${VIDEO_MODE_NAME[dst.data.mode]}」模式，用不到这类输入（可用输入：${wantsList || '无'}）`, alreadyLinked: false };
    }
    return { ok: false, reason: wantsList ? `「${NODE_LABEL[src.type]}」接不到「${NODE_LABEL[dst.type]}」，它要的是${wantsList}` : `「${NODE_LABEL[dst.type]}」不接受输入`, alreadyLinked: false };
  }
  // One wire between two nodes is all there ever needs to be; more slots of the same source help nobody.
  if (doc.edges.some((e) => e.source === source && e.target === target)) return { ok: false, reason: '已经连着了', alreadyLinked: true };
  const ordered = [...fits.filter((p) => p.type === out), ...fits.filter((p) => p.type !== out)];
  const wiredTo = (portId: string) => doc.edges.some((e) => e.target === target && (e.targetHandle ?? '').startsWith(`in:${portId}`));
  for (const p of ordered) {
    if (!wiredTo(p.id) || p.multi) {
      if (landingHandle(doc, target, dst.type, p.id, null)) return { ok: true, portId: p.id, replaced: false };
    }
  }
  const first = ordered.find((p) => !p.multi);
  if (first) return { ok: true, portId: first.id, replaced: true };
  return { ok: false, reason: `「${NODE_LABEL[dst.type]}」的输入都接满了`, alreadyLinked: false };
}

/** Wire `source`'s output into whichever input of `target` `choosePort` picks. */
export function connectToNode(doc: Pick<CanvasDocument, 'nodes' | 'edges'>, source: string, target: string): PortChoice & { edge?: CanvasEdge; replacedEdge?: CanvasEdge | null } {
  const choice = choosePort(doc, source, target);
  if (!choice.ok) return choice;
  const result = connect(doc, source, target, choice.portId, null);
  if (!result.ok) return { ok: false, reason: result.reason, alreadyLinked: false };
  return { ...choice, edge: result.edge, replacedEdge: result.replaced };
}
