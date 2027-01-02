// The node catalogue: what each node is called, what it accepts and what it emits.
// A node type is the only thing the user sees; the Tela workflow behind it lives in recipes.ts.

import type { NodeType } from './graph';

export type PortType = 'text' | 'image' | 'video' | 'audio' | 'media';
export type NodeCategory = 'source' | 'image' | 'video' | 'edit';

export interface PortSpec {
  /** Stable id, e.g. "prompt", "first", "ref". */
  id: string;
  label: string;
  dir: 'in' | 'out';
  type: PortType;
  /** A run is blocked until this port has something. */
  required?: boolean;
  /** Accepts several wires; each wire takes a numbered slot. */
  multi?: boolean;
  max?: number;
}

export interface NodeMeta {
  type: NodeType;
  label: string;
  category: NodeCategory;
  description: string;
  /** Accent colour of the header and the "+" handles. */
  accent: string;
  ports: PortSpec[];
}

export const OUT_HANDLE = 'out';

const OUT = (type: PortType): PortSpec => ({ id: 'out', label: '输出', dir: 'out', type });

export const NODE_META: Record<NodeType, NodeMeta> = {
  text: {
    type: 'text',
    label: '文本',
    category: 'source',
    description: '写一段描述或台词，连到别的节点当提示词。',
    accent: '#f59e0b',
    ports: [{ id: 'out', label: '文本', dir: 'out', type: 'text' }],
  },
  image: {
    type: 'image',
    label: '图片',
    category: 'source',
    description: '放一张参考图、首帧或尾帧。',
    accent: '#64748b',
    ports: [OUT('image')],
  },
  video: {
    type: 'video',
    label: '视频',
    category: 'source',
    description: '放一段视频，用来替换人物、延长、配音或放大。',
    accent: '#64748b',
    ports: [OUT('video')],
  },
  'image.gen': {
    type: 'image.gen',
    label: '生图',
    category: 'image',
    description: '按提示词出图，可以连参考图。',
    accent: '#ec4899',
    ports: [
      { id: 'prompt', label: '提示词', dir: 'in', type: 'text' },
      { id: 'ref', label: '参考图', dir: 'in', type: 'image', multi: true, max: 6 },
      OUT('image'),
    ],
  },
  'video.gen': {
    type: 'video.gen',
    label: '生成视频',
    category: 'video',
    description: '连首帧、尾帧或参考图，按提示词出视频。',
    accent: '#8b5cf6',
    ports: [
      { id: 'prompt', label: '提示词', dir: 'in', type: 'text' },
      { id: 'first', label: '首帧', dir: 'in', type: 'image' },
      { id: 'last', label: '尾帧', dir: 'in', type: 'image' },
      { id: 'ref', label: '参考', dir: 'in', type: 'image', multi: true, max: 9 },
      OUT('video'),
    ],
  },
  swap: {
    type: 'swap',
    label: '替换人物',
    category: 'video',
    description: '把原视频里的人换成角色图里的人，动作和镜头不变；再接一张背景图，连背景一起换。',
    accent: '#8b5cf6',
    ports: [
      { id: 'guide', label: '原视频', dir: 'in', type: 'video', required: true },
      { id: 'role', label: '角色图', dir: 'in', type: 'image', required: true },
      { id: 'ref', label: '补充参考', dir: 'in', type: 'image', multi: true, max: 6 },
      { id: 'bg', label: '背景图', dir: 'in', type: 'image' },
      { id: 'prompt', label: '提示词', dir: 'in', type: 'text' },
      OUT('video'),
    ],
  },
  inpaint: {
    type: 'inpaint',
    label: '局部重绘',
    category: 'image',
    description: '只重画面具涂白的区域，其余保持不变。',
    accent: '#ec4899',
    ports: [
      { id: 'canvas', label: '原图', dir: 'in', type: 'image', required: true },
      { id: 'mask', label: '蒙版', dir: 'in', type: 'image', required: true },
      { id: 'prompt', label: '提示词', dir: 'in', type: 'text' },
      OUT('image'),
    ],
  },
  latent: {
    type: 'latent', label: '潜空间首镜', category: 'video', accent: '#14b8a6',
    description: '文字或首帧起拍，同时保存预览和原始潜变量。',
    ports: [{ id: 'first', label: '首帧', dir: 'in', type: 'image' }, { id: 'prompt', label: '提示词', dir: 'in', type: 'text' }, OUT('video')],
  },
  continueAV: {
    type: 'continueAV', label: '无损续拍', category: 'video', accent: '#14b8a6',
    description: '从上一镜的潜变量尾部续拍，保留新一镜的潜变量。',
    ports: [{ id: 'clip', label: '上镜', dir: 'in', type: 'video', required: true }, { id: 'prompt', label: '提示词', dir: 'in', type: 'text' }, OUT('video')],
  },
  decodeAV: {
    type: 'decodeAV', label: '连续解码', category: 'video', accent: '#14b8a6',
    description: '按连线顺序合并同一条续拍链，一次解码成片。',
    ports: [{ id: 'clip', label: '镜头', dir: 'in', type: 'video', multi: true, max: 20, required: true }, OUT('video')],
  },
  extend: {
    type: 'extend',
    label: '视频延长',
    category: 'video',
    description: '接着原视频的结尾继续往下生成。',
    accent: '#8b5cf6',
    ports: [
      { id: 'clip', label: '原视频', dir: 'in', type: 'video', required: true },
      { id: 'prompt', label: '提示词', dir: 'in', type: 'text' },
      OUT('video'),
    ],
  },
  dub: {
    type: 'dub',
    label: '视频配音',
    category: 'video',
    description: '给无声视频配上环境音和台词，画面不变。',
    accent: '#8b5cf6',
    ports: [
      { id: 'clip', label: '原视频', dir: 'in', type: 'video', required: true },
      { id: 'prompt', label: '提示词', dir: 'in', type: 'text' },
      OUT('video'),
    ],
  },
  upscale: {
    type: 'upscale',
    label: '高清放大',
    category: 'edit',
    description: '把视频或图片放大一倍，补回细节。',
    accent: '#22d3ee',
    ports: [
      { id: 'clip', label: '素材', dir: 'in', type: 'media', required: true },
      OUT('media'),
    ],
  },
  frame: {
    type: 'frame',
    label: '抽帧',
    category: 'edit',
    description: '从视频里抽出首帧、尾帧或某一秒的画面，接着去生成下一段。',
    accent: '#22d3ee',
    ports: [
      { id: 'clip', label: '原视频', dir: 'in', type: 'video', required: true },
      OUT('image'),
    ],
  },
  trim: {
    type: 'trim',
    label: '裁剪',
    category: 'edit',
    description: '从视频里截出开始秒到结束秒之间的一段，画面和声音都保留。',
    accent: '#22d3ee',
    ports: [
      { id: 'clip', label: '原视频', dir: 'in', type: 'video', required: true },
      OUT('video'),
    ],
  },
  edit: {
    type: 'edit',
    label: '拼接成片',
    category: 'edit',
    description: '把连进来的几段视频按顺序接成一条成片。',
    accent: '#22d3ee',
    ports: [
      { id: 'clip', label: '视频', dir: 'in', type: 'video', multi: true, max: 20, required: true },
      OUT('video'),
    ],
  },
  shots: {
    type: 'shots',
    label: '多镜头',
    category: 'video',
    description: '一次写好几个镜头的提示词，连着生成，镜头之间自动衔接。',
    accent: '#8b5cf6',
    ports: [
      { id: 'first', label: '首帧', dir: 'in', type: 'image' },
      OUT('video'),
    ],
  },
};

/** Right-click menu on the empty canvas, top to bottom. */
export const NODE_MENU: Array<{ group: string; types: NodeType[] }> = [
  { group: '素材', types: ['text', 'image', 'video'] },
  { group: '图片', types: ['image.gen', 'inpaint'] },
  { group: '视频', types: ['video.gen', 'swap', 'shots'] },
  { group: '潜空间 · H3', types: ['latent', 'continueAV', 'decodeAV'] },
  { group: '处理', types: ['extend', 'dub', 'upscale', 'trim', 'frame', 'edit'] },
];

export const MENU_NODE_TYPES: NodeType[] = NODE_MENU.flatMap((g) => g.types);

/** Node types that call Tela Studio (as opposed to local FFmpeg). */
export const TELA_NODE_TYPES: NodeType[] = [
  'image.gen',
  'video.gen',
  'swap',
  'inpaint',
  'extend',
  'dub',
  'upscale',
  'shots',
];

export function inPorts(type: NodeType): PortSpec[] {
  return NODE_META[type].ports.filter((p) => p.dir === 'in');
}

export function outPort(type: NodeType): PortSpec {
  const port = NODE_META[type].ports.find((p) => p.dir === 'out');
  if (!port) throw new Error(`node type ${type} has no output port`);
  return port;
}

export function portById(type: NodeType, portId: string): PortSpec | undefined {
  return NODE_META[type].ports.find((p) => p.id === portId);
}

/** Handle id for an input. Multi-ports get one handle per slot. */
export function inHandle(portId: string, slot?: number): string {
  return slot === undefined ? `in:${portId}` : `in:${portId}:${slot}`;
}

export function parseInHandle(handle: string): { portId: string; slot: number } | null {
  const m = /^in:([a-z]+)(?::(\d+))?$/.exec(handle);
  if (!m) return null;
  return { portId: m[1], slot: m[2] ? Number(m[2]) : 0 };
}

export function isMultiPort(type: NodeType, portId: string): boolean {
  return portById(type, portId)?.multi === true;
}

/** Whether a wire from `from`'s output may land on `to`'s input `portId`. */
export function typesCompatible(from: NodeType, to: NodeType, portId: string): boolean {
  const out = outPort(from).type;
  const port = portById(to, portId);
  if (!port) return false;
  if (out === port.type) return true;
  if (port.type === 'media') return out === 'image' || out === 'video' || out === 'audio';
  if (out === 'media') return port.type === 'image' || port.type === 'video';
  return false;
}
