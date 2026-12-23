// Round 22 旧作迁入: read-only scan of a TelaCanvas backup JSON (kind=tela-canvas-backup).
// Pure parsing only — the server adds file existence, hashes, project matching and dedupe.
// The mapper only claims what is unambiguous (prompt / duration / aspect / mode / first frame /
// generated clip / params). Everything else is reported as 待认领, never guessed into a shot.
import { MIME_BY_EXT } from './mime';
import type { RenderMode } from './types';

export const LEGACY_FILENAME = 'legacy.json';
export const LEGACY_DIR = '.storydesk';

export interface LegacyMediaDraft {
  /** original path as written in the backup (absolute or relative to the backup file) */
  path: string;
  label?: string;
}

export interface LegacyClipDraft {
  path: string;
  /** old canvas take stack index; 0 = legacy single path */
  takeIndex: number;
  isCurrent: boolean;
}

export interface LegacyParam {
  label: string;
  value: string;
}

export interface LegacyShotDraft {
  /** stable within one board: shot number or source node ids */
  key: string;
  boardIndex: number;
  boardTitle: string;
  shotNo: number | null;
  title: string;
  prompt: string;
  visual: string;
  duration: number;
  aspect: string | null;
  renderMode?: RenderMode;
  params: LegacyParam[];
  /** legacy "- 素材：…" line, kept verbatim in notes */
  refsText?: string;
  firstFrame?: LegacyMediaDraft;
  lastFrame?: LegacyMediaDraft;
  refs: LegacyMediaDraft[];
  clips: LegacyClipDraft[];
  sourceNodeIds: string[];
  warnings: string[];
}

export interface LegacyUnclaimedDraft {
  key: string;
  kind: 'missing-media' | 'unbound-file' | 'unbound-text' | 'unrecognized-node' | 'empty-shot';
  label: string;
  reason: string;
  filePath?: string;
  boardIndex: number;
  boardTitle: string;
  nodeId?: string;
}

export interface LegacyParsedBackup {
  app: string;
  kind: string;
  exportedAt: string;
  note: string;
  boards: { index: number; title: string; nodeCount: number; shotCount: number }[];
  shots: LegacyShotDraft[];
  unclaimed: LegacyUnclaimedDraft[];
  warnings: string[];
}

export type LegacyParseResult = { ok: true; parsed: LegacyParsedBackup } | { ok: false; error: string };

const str = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : typeof v === 'number' ? String(v) : '');
const asObj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

function extOf(path: string): string {
  const m = path.match(/\.([A-Za-z0-9]{2,5})$/);
  return m ? m[1].toLowerCase() : '';
}
export function legacyMediaKind(path: string): 'image' | 'video' | 'audio' | 'text' | null {
  const mime = MIME_BY_EXT[extOf(path)] ?? '';
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  if (mime.startsWith('text/') || mime === 'application/json') return 'text';
  return null;
}

function isLikelyMediaPath(path: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(path) || path.startsWith('/') || path.startsWith('.') || /[\\/]/.test(path);
}

function chineseNumber(raw: string): number {
  if (/^\d+$/.test(raw)) return Number(raw);
  const digits = '零一二三四五六七八九';
  const [a, b] = raw.split('十');
  if (b === undefined) return digits.indexOf(a);
  const tens = a ? digits.indexOf(a) : 1;
  const ones = b ? digits.indexOf(b) : 0;
  return tens * 10 + ones;
}

const SHOT_HEADING =
  /^[ \t]*(?:#{1,6}[ \t]*)?(?:[-*][ \t]+)?(?:\*\*)?[ \t]*[【\[]?[ \t]*(?:(?:镜头|分镜|shot)[ \t]*#?[ \t]*(\d+|[一二三四五六七八九十]{1,3})|第[ \t]*(\d+|[一二三四五六七八九十]{1,3})[ \t]*镜头?)[ \t]*[】\]]?(?:\*\*)?[ \t]*(?:[:：、.．\-—][^\n]*)?[ \t]*(?=\r?$)/gim;

interface ParsedMdShot {
  no: number;
  prompt: string;
  duration: number | null;
  aspect: string | null;
  refsText: string;
}

export function parseLegacyStoryboard(md: string): ParsedMdShot[] {
  const src = String(md || '').trim();
  if (!src) return [];
  let matches = [...src.matchAll(SHOT_HEADING)];
  if (!matches.length) {
    const numbered = [...src.matchAll(/^[ \t]*(\d+)(?:[、)）]|[.．](?!\d))[ \t]*/gm)];
    if (numbered.length && numbered.every((m, i) => Number(m[1]) === i + 1)) matches = numbered;
  }
  const out: ParsedMdShot[] = [];
  matches.forEach((m, i) => {
    const rawNo = m[1] || m[2] || String(i + 1);
    const block = src.slice((m.index ?? 0) + m[0].length, matches[i + 1]?.index).trim();
    const lines = block.split(/\r?\n/);
    let duration: number | null = null;
    let aspect: string | null = null;
    let refsText = '';
    const body: string[] = [];
    for (const line of lines) {
      const h = line.match(/^\s*[-*]?\s*(时长|画幅|素材)\s*[：:]\s*(.+?)\s*$/);
      if (h) {
        if (h[1] === '时长') {
          const n = Number(h[2].match(/(\d+(?:\.\d+)?)/)?.[1]);
          if (Number.isFinite(n) && n > 0) duration = n;
        } else if (h[1] === '画幅') {
          const a = h[2].match(/(\d+(?:\.\d+)?)\s*[:：]\s*(\d+(?:\.\d+)?)/);
          aspect = a ? `${a[1]}:${a[2]}` : h[2].trim();
        } else {
          refsText = h[2].trim();
        }
        continue;
      }
      body.push(line);
    }
    const prompt = body.join('\n').trim();
    if (duration == null) {
      const m2 = prompt.match(/(?:Approx\.?|about|约|大约)\s*(\d+(?:\.\d+)?)\s*(?:seconds?|秒)/i);
      if (m2) duration = Number(m2[1]);
    }
    out.push({ no: chineseNumber(rawNo), prompt, duration, aspect, refsText });
  });
  return out;
}

const PARAM_ORDER = [
  'video_submode',
  'mode',
  'aspect',
  'seconds',
  'frames',
  'mp',
  'megapixels',
  'size',
  'seed',
  'steps',
  'sampler',
  'model',
  'checkpoint',
  'lora',
  'lora_strength',
  'extra_lora',
  'denoise',
  'vram_budget',
  'attention_mode',
];

function paramList(p: Record<string, unknown>): LegacyParam[] {
  const out: LegacyParam[] = [];
  const seen = new Set<string>();
  for (const key of PARAM_ORDER) {
    const v = p[key];
    if (v === undefined || v === null || v === '' || typeof v === 'object') continue;
    out.push({ label: key, value: String(v) });
    seen.add(key);
  }
  for (const [key, v] of Object.entries(p)) {
    if (seen.has(key) || key === 'prompt' || key === 'negative' || key === 'first_frame' || key === 'last_frame') continue;
    if (v === undefined || v === null || v === '' || typeof v === 'object') continue;
    out.push({ label: key, value: String(v) });
  }
  return out;
}

function paramObject(mode: string, p: Record<string, unknown>): { renderMode?: RenderMode } {
  void mode;
  const raw = str(p.video_submode || p.mode).trim().toLowerCase();
  if (raw === 'multiref' || raw === 'shots') return { renderMode: 'multiref' };
  if (raw === 'fl2va' || raw === 'first_last' || raw === 'firstlast') return { renderMode: 'fl2va' };
  return {};
}

function durationFromParams(p: Record<string, unknown>): number | null {
  const seconds = Number(p.seconds);
  if (Number.isFinite(seconds) && seconds > 0) return seconds;
  const frames = Number(p.frames);
  if (Number.isFinite(frames) && frames > 0) return Math.round((frames / 24) * 100) / 100;
  return null;
}

function clipEntries(node: Record<string, unknown>): LegacyClipDraft[] {
  const out: LegacyClipDraft[] = [];
  const rawTakes = Array.isArray(node.takes) ? node.takes : [];
  const takes = rawTakes.filter((t): t is Record<string, unknown> => !!t && typeof t === 'object');
  const current = Number.isInteger(node.take) ? Number(node.take) : 0;
  if (takes.length) {
    takes.forEach((t, i) => {
      const path = str(t.path) || (isLikelyMediaPath(str(t.url)) && !str(t.url).startsWith('/lib/') ? str(t.url) : '');
      if (!path) return;
      if (legacyMediaKind(path) !== 'video') return;
      out.push({ path, takeIndex: i, isCurrent: i === current });
    });
    return out;
  }
  const legacyPath = str(node.path) || (isLikelyMediaPath(str(node.url)) && !str(node.url).startsWith('/lib/') ? str(node.url) : '');
  if (legacyPath && legacyMediaKind(legacyPath) === 'video') out.push({ path: legacyPath, takeIndex: 0, isCurrent: true });
  return out;
}

function nodePath(node: Record<string, unknown>): string {
  const direct = str(node.path);
  if (direct) return direct;
  const p = asObj(node.p);
  return str(p.path) || str(p.input_path) || '';
}

function nodePrompt(node: Record<string, unknown>, textByNode: Map<string, Record<string, unknown>>): string {
  const p = asObj(node.p);
  const direct = str(p.prompt) || str(p.positive) || str(p.text);
  if (direct.trim()) return direct.trim();
  const links = Array.isArray(node.links) ? node.links.map(str) : [];
  const parts: string[] = [];
  for (const id of links) {
    const n = textByNode.get(id);
    if (!n) continue;
    const text = str(n.text).trim();
    if (text) parts.push(text);
  }
  return parts.join('\n\n').trim();
}

function maxDuration(v: number): number {
  return Math.min(600, Math.max(0.5, Math.round(v * 100) / 100));
}

export function parseLegacyBackup(raw: unknown): LegacyParseResult {
  const root = asObj(raw);
  const kind = str(root.kind);
  const boardsRaw = root.boards;
  if (!Array.isArray(boardsRaw) || boardsRaw.length === 0) {
    return { ok: false, error: '这个文件里没有画布（找不到 boards）。请选择 TelaCanvas 导出的画布备份 JSON。' };
  }
  if (kind && kind !== 'tela-canvas-backup' && root.app !== 'TelaCanvas') {
    return { ok: false, error: `不支持的旧作格式（kind=${kind}）；目前只读扫描 TelaCanvas 画布备份 JSON。` };
  }
  if (!kind && root.app !== 'TelaCanvas') {
    return { ok: false, error: '这不是 TelaCanvas 画布备份（缺少 kind: tela-canvas-backup）。旧工程不会被改动。' };
  }

  const shots: LegacyShotDraft[] = [];
  const unclaimed: LegacyUnclaimedDraft[] = [];
  const warnings: string[] = [];
  const boardViews: LegacyParsedBackup['boards'] = [];

  boardsRaw.forEach((boardRaw, boardIndex) => {
    const board = asObj(boardRaw);
    const boardTitle = str(board.title).trim() || `旧作画布 ${boardIndex + 1}`;
    const nodesRaw = Array.isArray(board.nodes) ? board.nodes : [];
    const nodes = nodesRaw.map((n) => asObj(n)).filter((n) => !!n.id || !!n.k);
    const nodeById = new Map<string, Record<string, unknown>>();
    for (const n of nodes) {
      const id = str(n.id);
      if (id) nodeById.set(id, n);
    }
    const kindOfNode = (n: Record<string, unknown>) => str(n.k);
    const textByNode = new Map<string, Record<string, unknown>>();
    for (const n of nodes) if (kindOfNode(n) === 'text' && str(n.text).trim()) textByNode.set(str(n.id), n);
    const fileLabels = new Map<string, string>();
    for (const n of nodes) {
      if (kindOfNode(n) !== 'story') continue;
      const notes = asObj(n.notes);
      for (const [id, label] of Object.entries(notes)) {
        const text = str(label).trim();
        if (text) fileLabels.set(id, text);
      }
    }

    const boardShots: LegacyShotDraft[] = [];
    const storyShots = new Map<string, LegacyShotDraft[]>();
    const storyNodes = nodes.filter((n) => kindOfNode(n) === 'story');
    for (const story of storyNodes) {
      const sid = str(story.id);
      const md = str(story.md);
      const parsedShots = parseLegacyStoryboard(md);
      if (!parsedShots.length) continue;
      const list: LegacyShotDraft[] = [];
      for (const ps of parsedShots) {
        const prompt = ps.prompt;
        if (!prompt) {
          unclaimed.push({
            key: `board:${boardIndex}:empty:${sid}:${ps.no}`,
            kind: 'empty-shot',
            label: `${boardTitle} · 镜头 ${ps.no}`,
            reason: '旧作分镜只有标题，没有画面描述或参数，无法确认这一镜要导入什么',
            boardIndex,
            boardTitle,
            nodeId: sid,
          });
          continue;
        }
        const draft: LegacyShotDraft = {
          key: `board:${boardIndex}:story:${sid}:shot:${ps.no}`,
          boardIndex,
          boardTitle,
          shotNo: ps.no,
          title: `镜头 ${ps.no}`,
          prompt,
          visual: prompt.length > 160 ? `${prompt.slice(0, 160)}…` : prompt,
          duration: maxDuration(ps.duration ?? 5),
          aspect: ps.aspect,
          params: [],
          ...(ps.refsText ? { refsText: ps.refsText } : {}),
          refs: [],
          clips: [],
          sourceNodeIds: [sid],
          warnings: [],
        };
        list.push(draft);
        boardShots.push(draft);
        shots.push(draft);
      }
      if (list.length) storyShots.set(sid, list);
    }

    // shotset nodes: ports map a generation node to a storyboard shot
    const shotsets = new Map<string, Record<string, unknown>>();
    for (const n of nodes) if (kindOfNode(n) === 'shotset') shotsets.set(str(n.id), n);

    const usedFileNodes = new Set<string>();
    const usedTextNodes = new Set<string>();
    const generationKinds = new Set(['video', 'mie', 'image', 'hd', 'swap']);
    let createdStandalone = 0;

    for (const node of nodes) {
      const k = kindOfNode(node);
      if (!generationKinds.has(k)) continue;
      const nid = str(node.id);
      const p = asObj(node.p);
      const prompt = nodePrompt(node, textByNode);
      const clips = clipEntries(node);
      const links = Array.isArray(node.links) ? node.links.map(str) : [];
      for (const lid of links) {
        if (textByNode.has(lid)) usedTextNodes.add(lid);
      }

      // Which storyboard shot does this node feed?
      let target: LegacyShotDraft | undefined;
      const sbSource = str(node.sbSource);
      const sbKey = str(node.sbKey);
      let sbOwner = sbSource;
      let shotNoFromPort: number | null = null;
      if (sbSource && nodeById.has(sbSource) && kindOfNode(nodeById.get(sbSource)!) === 'shotset') {
        const ss = nodeById.get(sbSource)!;
        sbOwner = str(ss.owner) || sbOwner;
        const foundPort = (Array.isArray(ss.ports) ? ss.ports : []).map(asObj).find((x) => str(x.id) === str(node.port));
        const key = sbKey || (foundPort ? str(foundPort.key) : '');
        const m = key.match(/(\d+)/);
        if (m) shotNoFromPort = Number(m[1]);
      }
      if (shotNoFromPort == null && node.port) {
        const ss = links.map((id) => shotsets.get(id)).find(Boolean) || shotsets.get(sbSource);
        if (ss) {
          const foundPort = (Array.isArray(ss.ports) ? ss.ports : []).map(asObj).find((x) => str(x.id) === str(node.port));
          const key = foundPort ? str(foundPort.key) : '';
          const m = key.match(/(\d+)/);
          if (m) shotNoFromPort = Number(m[1]);
          sbOwner = str(ss.owner) || sbOwner;
        }
      }
      if (shotNoFromPort != null) {
        const pool = (sbOwner && storyShots.get(sbOwner)) || boardShots;
        target = pool.find((s) => s.shotNo === shotNoFromPort);
      }

      // linked image files
      const linkedImages: LegacyMediaDraft[] = [];
      for (const lid of links) {
        const ln = nodeById.get(lid);
        if (!ln) continue;
        const lk = kindOfNode(ln);
        if (lk !== 'file' && lk !== 'image') continue;
        const path = nodePath(ln);
        if (!path) continue;
        if (legacyMediaKind(path) !== 'image') continue;
        linkedImages.push({ path, label: fileLabels.get(lid) || undefined });
        usedFileNodes.add(lid);
      }
      const modeHint = str(p.video_submode || p.mode).trim().toLowerCase();
      const explicitFirst = str(p.first_frame) || str(p.firstFrame);
      const explicitLast = str(p.last_frame) || str(p.lastFrame);
      let firstFrame: LegacyMediaDraft | undefined;
      let lastFrame: LegacyMediaDraft | undefined;
      const refs: LegacyMediaDraft[] = [];
      if (explicitFirst && legacyMediaKind(explicitFirst) === 'image') {
        firstFrame = { path: explicitFirst, label: fileLabels.get(explicitFirst) || undefined };
      }
      if (explicitLast && legacyMediaKind(explicitLast) === 'image') {
        lastFrame = { path: explicitLast, label: fileLabels.get(explicitLast) || undefined };
      }
      const remaining = linkedImages.filter((im) => im.path !== firstFrame?.path && im.path !== lastFrame?.path);
      if (modeHint === 'fl2va' && !firstFrame && remaining.length) firstFrame = remaining.shift();
      if (modeHint === 'fl2va' && firstFrame && !lastFrame && remaining.length) lastFrame = remaining.shift();
      refs.push(...remaining);

      const derivedDuration = durationFromParams(p);
      const derivedAspect = str(p.aspect).trim() || null;
      const modeObj = paramObject(modeHint, p);
      const params = paramList(p);

      if (target) {
        if (!target.prompt && prompt) target.prompt = prompt;
        if (!target.visual && prompt) target.visual = prompt.length > 160 ? `${prompt.slice(0, 160)}…` : prompt;
        if (derivedDuration != null) target.duration = maxDuration(derivedDuration);
        if (derivedAspect) target.aspect = derivedAspect;
        if (modeObj.renderMode) target.renderMode = modeObj.renderMode;
        if (params.length) target.params = params;
        if (!target.firstFrame && firstFrame) target.firstFrame = firstFrame;
        if (!target.lastFrame && lastFrame) target.lastFrame = lastFrame;
        target.refs.push(...refs);
        for (const c of clips) {
          if (!target.clips.some((x) => x.path === c.path)) target.clips.push(c);
        }
        if (!target.sourceNodeIds.includes(nid)) target.sourceNodeIds.push(nid);
        continue;
      }

      // standalone node: only map when there is something usable (prompt / clip / frame / reference image)
      if (!prompt && !clips.length && !firstFrame && !linkedImages.length) {
        unclaimed.push({
          key: `board:${boardIndex}:node:${nid}`,
          kind: 'unrecognized-node',
          label: `${boardTitle} · 节点 ${nid || '?'}（${k}）`,
          reason: '生成节点没有可识别的提示词、首帧或产物，无法确认这一镜要导入什么',
          boardIndex,
          boardTitle,
          nodeId: nid,
        });
        continue;
      }
      createdStandalone += 1;
      const fallbackPrompt = prompt || (clips.length ? '（旧作生成节点，无提示词）' : '（旧作参考节点，无提示词）');
      const draft: LegacyShotDraft = {
        key: `board:${boardIndex}:node:${nid}`,
        boardIndex,
        boardTitle,
        shotNo: null,
        title: prompt ? prompt.replace(/\s+/g, ' ').slice(0, 28) : `${k === 'image' ? '图片' : '视频'}节点 ${createdStandalone}`,
        prompt: fallbackPrompt,
        visual: fallbackPrompt.length > 160 ? `${fallbackPrompt.slice(0, 160)}…` : fallbackPrompt,
        duration: maxDuration(derivedDuration ?? 5),
        aspect: derivedAspect,
        ...(modeObj.renderMode ? { renderMode: modeObj.renderMode } : {}),
        params,
        ...(firstFrame ? { firstFrame } : {}),
        ...(lastFrame ? { lastFrame } : {}),
        refs,
        clips,
        sourceNodeIds: [nid],
        warnings: prompt ? [] : ['没有找到提示词，仅导入可确认的片段/参考'],
      };
      boardShots.push(draft);
      shots.push(draft);
      if (!prompt) warnings.push(`《${boardTitle}》节点 ${nid} 没有可读提示词，只导入了片段/参考`);
    }

    // file / text nodes that no shot could claim → 待认领 (never dropped silently)
    for (const node of nodes) {
      const k = kindOfNode(node);
      const nid = str(node.id);
      if (k === 'file') {
        if (usedFileNodes.has(nid)) continue;
        const path = nodePath(node);
        if (!path) continue;
        const label = fileLabels.get(nid) || path.split(/[\\/]/).pop() || nid;
        unclaimed.push({
          key: `board:${boardIndex}:file:${nid}:${path}`,
          kind: 'unbound-file',
          label: `${boardTitle} · ${label}`,
          reason: '素材文件只挂在故事/画布上，没有绑定到具体镜头，无法确认该给哪一镜',
          filePath: path,
          boardIndex,
          boardTitle,
          nodeId: nid,
        });
      } else if (k === 'text') {
        if (usedTextNodes.has(nid)) continue;
        const text = str(node.text).trim();
        if (!text) continue;
        unclaimed.push({
          key: `board:${boardIndex}:text:${nid}`,
          kind: 'unbound-text',
          label: `${boardTitle} · ${text.replace(/\s+/g, ' ').slice(0, 24)}`,
          reason: '文本节点没有连接到任何生成节点，无法确认它属于哪一镜',
          boardIndex,
          boardTitle,
          nodeId: nid,
        });
      }
    }

    boardViews.push({ index: boardIndex, title: boardTitle, nodeCount: nodes.length, shotCount: boardShots.length });
  });

  return {
    ok: true,
    parsed: {
      app: str(root.app) || 'TelaCanvas',
      kind: kind || 'tela-canvas-backup',
      exportedAt: str(root.exportedAt),
      note: str(root.note),
      boards: boardViews,
      shots,
      unclaimed,
      warnings,
    },
  };
}

// ---------------------------------------------------------------------------
// Views shared by server (scan/import/status) and panel (preview + 待认领 area)
// ---------------------------------------------------------------------------

export interface LegacyMediaView {
  path: string;
  name: string;
  exists: boolean;
  bytes?: number;
  width?: number;
  height?: number;
  duration?: number;
}

export interface LegacyClipView extends LegacyMediaView {
  takeIndex: number;
  isCurrent: boolean;
}

export interface LegacyShotView {
  /** stable key for selecting this item in the preview */
  id: string;
  boardIndex: number;
  boardTitle: string;
  shotNo: number | null;
  title: string;
  prompt: string;
  visual: string;
  duration: number;
  aspect: string | null;
  renderMode?: RenderMode;
  params: LegacyParam[];
  refsText?: string;
  firstFrame?: LegacyMediaView;
  lastFrame?: LegacyMediaView;
  refs: LegacyMediaView[];
  clips: LegacyClipView[];
  sourceNodeIds: string[];
  warnings: string[];
  notes: string;
  selectable: boolean;
  defaultSelected: boolean;
  skipReason?: 'already_imported' | 'duplicate';
  skipLabel?: string;
}

export interface LegacyUnclaimedView {
  id: string;
  kind: LegacyUnclaimedDraft['kind'];
  label: string;
  reason: string;
  filePath?: string;
  fileName?: string;
  exists: boolean;
  boardTitle?: string;
  nodeId?: string;
  status: 'pending' | 'imported';
  assetId?: string;
  importedAt?: string;
}

export interface LegacyScanView {
  scanId: string;
  sourcePath: string;
  sourceName: string;
  sourceKind: 'tela-canvas-backup' | 'other';
  sourceBytes: number;
  exportedAt: string;
  boards: { index: number; title: string; nodeCount: number; shotCount: number }[];
  shots: LegacyShotView[];
  unclaimed: LegacyUnclaimedView[];
  summary: {
    shots: number;
    selectable: number;
    alreadyImported: number;
    duplicates: number;
    withFirstFrame: number;
    withClips: number;
    withPrompt: number;
    unclaimed: number;
    totalDuration: number;
  };
  notes: string[];
}

export interface LegacyImportedRecord {
  at: string;
  sourcePath: string;
  sourceName: string;
  boardTitle: string;
  shotNo: number | null;
  title: string;
  sceneId: string;
  shotId: string;
  takeIds: string[];
  firstFrameAssetId?: string;
  refAssetIds: string[];
}

export interface LegacyLedgerView {
  pendingUnclaimed: LegacyUnclaimedView[];
  imported: LegacyImportedRecord[];
  claimedUnclaimed: LegacyUnclaimedView[];
  updatedAt: string | null;
}

export interface LegacyImportResult {
  imported: {
    shotId: string;
    sceneId: string;
    displayNo: string;
    boardTitle: string;
    shotNo: number | null;
    title: string;
    firstFrameAssetId?: string;
    refAssetIds: string[];
    takeIds: string[];
    clipsSkipped: number;
  }[];
  skipped: { id: string; reason: string; label: string }[];
  sceneIds: string[];
  assetsAdded: number;
  takesAdded: number;
  unclaimedStored: number;
  project: import('./types').Project;
  path: string;
  changes: string[];
  warnings: string[];
}

/** Rows for the "本次会送出" preview / import notes. */
export function legacyShotNote(d: Pick<LegacyShotDraft, 'boardTitle' | 'shotNo' | 'aspect' | 'params' | 'refsText' | 'prompt'>): string {
  const parts = [`旧作迁入 · 《${d.boardTitle}》${d.shotNo != null ? `镜头 ${d.shotNo}` : ''}`.trim()];
  if (d.aspect) parts.push(`旧作画幅：${d.aspect}`);
  if (d.refsText) parts.push(`旧作素材：${d.refsText}`);
  if (d.params.length) parts.push(`旧作参数：${d.params.map((p) => `${p.label}=${p.value}`).join(' · ')}`);
  void d.prompt;
  return parts.join('；').slice(0, 2000);
}
