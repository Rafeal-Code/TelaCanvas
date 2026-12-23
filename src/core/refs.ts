// Round 19 多参考: ordinary reference images for Studio's Ref2VA / multiref path.
// They are grouped into three slots (人物 / 服饰 / 场景), ordered manually per slot and sent in the
// canonical order 人物 → 服饰 → 场景. They are never exact frames: firstFrame/lastFrame stay in the
// separate FL2VA "按首帧开始" mode. Studio only keeps the first 9 image refs, so the plan marks any
// extra image that will not be sent.
import type { Project, RefSlot, RenderMode, Shot, ShotRefItem } from './types';

export const REF_SLOTS: { id: RefSlot; label: string; hint: string }[] = [
  { id: 'character', label: '人物', hint: '角色外形 / 脸部一致' },
  { id: 'costume', label: '服饰', hint: '服装、配饰、道具' },
  { id: 'scene', label: '场景', hint: '环境、光线、氛围' },
];

export const REF_SLOT_LABELS: Record<RefSlot, string> = {
  character: '人物',
  costume: '服饰',
  scene: '场景',
};

export const MULTIREF_IMAGE_LIMIT = 9;

export const RENDER_MODE_LABELS: Record<RenderMode, string> = {
  fl2va: '按首帧开始',
  multiref: '多参考生成',
};

export function isRefSlot(v: unknown): v is RefSlot {
  return v === 'character' || v === 'costume' || v === 'scene';
}

export function isRenderMode(v: unknown): v is RenderMode {
  return v === 'fl2va' || v === 'multiref';
}

export function refSlotLabel(slot: RefSlot): string {
  return REF_SLOT_LABELS[slot] ?? slot;
}

/** Old projects / shots without renderMode keep the first-frame (FL2VA) workflow. */
export function renderModeOf(shot: Pick<Shot, 'renderMode'> | null | undefined): RenderMode {
  return shot?.renderMode === 'multiref' ? 'multiref' : 'fl2va';
}

export function canonicalRefItems(items: ShotRefItem[]): ShotRefItem[] {
  const seen = new Set<string>();
  const out: ShotRefItem[] = [];
  for (const slot of REF_SLOTS) {
    for (const it of items) {
      if (it.slot !== slot.id || seen.has(it.assetId)) continue;
      seen.add(it.assetId);
      out.push({ assetId: it.assetId, slot: it.slot });
    }
  }
  return out;
}

/** Sanitize an untrusted refItems array: valid slots, non-empty ids, no duplicate asset. */
export function normalizeRefItems(raw: unknown): ShotRefItem[] {
  if (!Array.isArray(raw)) return [];
  const items: ShotRefItem[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const o = entry as Record<string, unknown>;
    const assetId = typeof o.assetId === 'string' ? o.assetId.trim() : '';
    if (!assetId || !isRefSlot(o.slot)) continue;
    items.push({ assetId, slot: o.slot });
  }
  return canonicalRefItems(items);
}

export function refItemsOf(shot: Pick<Shot, 'refItems'> | null | undefined): ShotRefItem[] {
  return canonicalRefItems(normalizeRefItems(shot?.refItems));
}

/** Add an image asset to the end of one slot (a duplicate asset is ignored). */
export function addRefItem(items: ShotRefItem[], slot: RefSlot, assetId: string): ShotRefItem[] {
  const clean = canonicalRefItems(normalizeRefItems(items));
  const id = assetId.trim();
  if (!id || clean.some((x) => x.assetId === id)) return clean;
  return canonicalRefItems([...clean, { assetId: id, slot }]);
}

export function removeRefItem(items: ShotRefItem[], assetId: string): ShotRefItem[] {
  return canonicalRefItems(normalizeRefItems(items).filter((x) => x.assetId !== assetId));
}

/** Move one entry up/down inside its own slot; other slots keep their order. */
export function moveRefItem(items: ShotRefItem[], assetId: string, dir: -1 | 1): ShotRefItem[] {
  const list = canonicalRefItems(normalizeRefItems(items));
  const idx = list.findIndex((x) => x.assetId === assetId);
  if (idx < 0) return list;
  const slot = list[idx].slot;
  const same = list.map((it, i) => ({ it, i })).filter((x) => x.it.slot === slot);
  const pos = same.findIndex((x) => x.i === idx);
  const target = pos + dir;
  if (target < 0 || target >= same.length) return list;
  const other = same[target].i;
  const tmp = list[idx];
  list[idx] = list[other];
  list[other] = tmp;
  return canonicalRefItems(list);
}

export type RefProblem = 'missing' | 'not-image' | 'file-missing';

export interface RefPlanItem {
  assetId: string;
  slot: RefSlot;
  slotLabel: string;
  label: string;
  name: string;
  /** 1-based position in the final send order (人物 → 服饰 → 场景) */
  order: number;
  /** actually sent in this shot's mode (multiref only, within Studio's 9-image cap) */
  sent: boolean;
  /** multiref only: beyond the 9-image cap, so Studio will not receive it */
  dropped: boolean;
  problem: RefProblem | null;
}

export interface RefPlan {
  mode: RenderMode;
  limit: number;
  /** all ordered entries, including dropped and invalid ones */
  items: RefPlanItem[];
  /** positions 1..9 when in multiref mode (the ones Studio actually receives); empty in fl2va */
  sent: RefPlanItem[];
  /** multiref positions 10+ (explicitly reported as unused); empty in fl2va */
  dropped: RefPlanItem[];
  invalid: RefPlanItem[];
  total: number;
}

/** Resolve the ordered reference plan for a shot; pure and read-only. */
export function buildRefPlan(
  project: Project,
  shot: Pick<Shot, 'refItems' | 'renderMode'>,
  assetFileExists?: Record<string, boolean> | null,
): RefPlan {
  const mode = renderModeOf(shot);
  const active = mode === 'multiref';
  const raw = refItemsOf(shot);
  const items: RefPlanItem[] = raw.map((it, i) => {
    const order = i + 1;
    const asset = project.assets[it.assetId];
    let problem: RefProblem | null = null;
    let label = it.assetId;
    let name = it.assetId;
    if (!asset) {
      problem = 'missing';
      label = `未知素材 ${it.assetId}`;
    } else {
      label = asset.label || asset.name || asset.id;
      name = asset.name || asset.id;
      if (asset.kind !== 'image') problem = 'not-image';
      else if (assetFileExists && assetFileExists[it.assetId] === false) problem = 'file-missing';
    }
    const sent = active && order <= MULTIREF_IMAGE_LIMIT;
    return {
      assetId: it.assetId,
      slot: it.slot,
      slotLabel: refSlotLabel(it.slot),
      label,
      name,
      order,
      sent,
      dropped: active && !sent,
      problem,
    };
  });
  return {
    mode,
    limit: MULTIREF_IMAGE_LIMIT,
    items,
    sent: items.filter((x) => x.sent),
    dropped: items.filter((x) => x.dropped),
    invalid: items.filter((x) => x.problem),
    total: items.length,
  };
}

/** 「第 10 张「xxx」（场景）」 style list used for over-limit / missing explanations. */
export function formatRefPositions(items: Pick<RefPlanItem, 'order' | 'label' | 'slotLabel'>[]): string {
  return items.map((x) => `第 ${x.order} 张「${x.label}」（${x.slotLabel}）`).join('、');
}

/** 「1. 小满（人物） → 2. 雨衣（服饰）」 style order text. */
export function formatRefOrder(items: Pick<RefPlanItem, 'order' | 'label' | 'slotLabel'>[]): string {
  return items.map((x) => `${x.order}. ${x.label}（${x.slotLabel}）`).join(' → ');
}
