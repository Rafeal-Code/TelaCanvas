// Studio's own named recipes, spelled with the request fields Studio sends for them, so a node can
// pick one by name instead of tuning steps / sampler / CFG by hand. Mirrors Tela Studio's preset
// workshop (static/js/workspaces/preset-workshop.js: _PW_SAMPLING_PRESETS, _PW_SCENE_CARDS and
// _pwCompileToV2Payload). Only the fields that differ from Studio's request defaults are listed;
// Studio's guard engine checks the whole combination at preflight just as it does for its own UI.

import type { Json } from './contract';
import type { NodeType, VideoGenData } from './graph';

export type VideoMode = VideoGenData['mode'] | 'auto';

/**
 * What a recipe needs Studio to have actually resolved, read back from the preview's `effective`
 * block. Studio silently substitutes another LoRA (or none) when the one a recipe names is not
 * installed for the model role in play, so "recipe picked" is not "recipe runs".
 */
export interface RecipeRequirement {
  /** `effective.lora_family`: the acceleration LoRA family, or 'none' for the bare model. */
  loraFamily: string;
  /** Families with step variants (LightX2V 4 / 8): the resolved file name must contain this. */
  variantFile?: string;
  /** How the variant is called in the message. */
  variant?: string;
  /** Needs the pi-H3 DWD adapter resolved. */
  dwdAdapter?: boolean;
}

export interface StudioRecipe {
  id: string;
  task: 'image' | 'video';
  /** Name on the picker row; the wording is Studio's own so it rings a bell. */
  name: string;
  /** One plain line for someone who does not know what a step or a sampler is. */
  blurb: string;
  /** Short tags: how fast, how good, what it is for. */
  tags: string[];
  /** Node types the recipe can be picked on. */
  nodeTypes: NodeType[];
  /** Video only: the wiring modes it works on. Missing = every mode. */
  modes?: VideoMode[];
  /** Request fields, reduced to the ones that differ from Studio's defaults. */
  params: Record<string, Json>;
  /** What Studio must resolve the request to for the recipe to be the recipe. */
  requires?: RecipeRequirement;
}

const VIDEO: NodeType[] = ['video.gen'];
/**
 * Studio's 多图人物锁脸 card offers Pika 6 / LightX2V 8 / AnyFlow 6 on the Ref2VA base (多镜头
 * works the same way); its 视频无缝续拍 card offers LightX2V 8 besides the Pika default.
 */
const MULTILEREF: NodeType[] = ['video.gen', 'shots'];

/** Studio's CZX 15-step progressive sigma curve (16 knots = 15 steps). */
export const CZX15_KNOTS = '1,0.99,0.975,0.95,0.915,0.87,0.81,0.735,0.645,0.545,0.435,0.325,0.22,0.13,0.055,0';
/** Studio's Pika Flex 6-step LCM curve (7 knots = 6 steps). */
export const PIKA_6STEP_KNOTS = '1.0,0.972973,0.923077,0.8,0.571429,0.333333,0.0';

export const STUDIO_RECIPES: readonly StudioRecipe[] = [
  // -- video -------------------------------------------------------------------------
  {
    id: 'native25',
    task: 'video',
    name: '原生 25 步全质量',
    blurb: '不挂加速 LoRA，按原模型完整走 25 步。画质上限最高、也最慢；能用负面提示词。',
    tags: ['画质天花板', '慢'],
    nodeTypes: VIDEO,
    params: { lora: 'none', sampler: 'euler', steps: 25, step_cache: 'tea', spark_mode: 'on' },
    requires: { loraFamily: 'none' },
  },
  {
    id: 'czx15',
    task: 'video',
    name: 'CZX 15 步电影渐进流',
    blurb: '无 LoRA 电影质感：15 步渐进曲线，光影层次拉满。Studio 的招牌画质。',
    tags: ['电影感', '口碑'],
    nodeTypes: VIDEO,
    params: { lora: 'none', sampler: 'euler', steps: 15, knots: CZX15_KNOTS, spark_mode: 'on', spark_tau: 1.3, spark_warmup: 0.2, spark_min_rows: 12288 },
    requires: { loraFamily: 'none' },
  },
  {
    id: 'pika6',
    task: 'video',
    name: 'Pika Flex 6 步',
    blurb: '6 步快速采样，日常均衡省心；多参考生视频默认就是它。',
    tags: ['快', '日常主力'],
    nodeTypes: VIDEO,
    params: { lora: 'auto_pika', sampler: 'lcm', knots: PIKA_6STEP_KNOTS, spark_mode: 'on' },
    requires: { loraFamily: 'pika' },
  },
  {
    id: 'pika8',
    task: 'video',
    name: 'Pika Flex 8 步 HD',
    blurb: 'Pika 的 8 步版，细节和动态比 6 步好一点。',
    tags: ['较快', '更清晰'],
    nodeTypes: VIDEO,
    params: { lora: 'auto_pika_8step', sampler: 'euler', steps: 8, spark_mode: 'on' },
    requires: { loraFamily: 'pika_8step' },
  },
  {
    id: 'lightx2v8',
    task: 'video',
    name: 'LightX2V 8 步高动态',
    blurb: '官方首尾帧主力：8 步，大动作和运镜过渡更稳。',
    tags: ['快', '首尾帧主力'],
    nodeTypes: [...MULTILEREF, 'extend'],
    params: { lora: 'auto_lightx2v', sampler: 'euler', steps: 8, shift: '6/3', spark_mode: 'on' },
    requires: { loraFamily: 'lightx2v' },
  },
  {
    id: 'lightx2v4',
    task: 'video',
    name: 'LightX2V 4 步极速',
    blurb: '4 步极速，先快速看构图和动作。',
    tags: ['极快', '草稿'],
    nodeTypes: VIDEO,
    params: { lora: 'auto_lightx2v_4step', sampler: 'euler', steps: 4, shift: '6/3', spark_mode: 'on' },
    requires: { loraFamily: 'lightx2v', variantFile: '4step', variant: '4 步版' },
  },
  {
    id: 'anyflow4',
    task: 'video',
    name: 'AnyFlow2 4 步闪电',
    blurb: '4 步闪电，极速看构图，小显卡也能跑。',
    tags: ['极快', '抽卡'],
    nodeTypes: VIDEO,
    params: { lora: 'auto_anyflow2', sampler: 'euler', steps: 4, shift: '12/3', spark_mode: 'on' },
    requires: { loraFamily: 'anyflow2' },
  },
  {
    id: 'anyflow6',
    task: 'video',
    name: 'AnyFlow2 6 步均衡',
    blurb: '6 步均衡，细节更稳。',
    tags: ['快'],
    nodeTypes: [...VIDEO, 'shots'],
    params: { lora: 'auto_anyflow2', sampler: 'euler', steps: 6, shift: '12/3', spark_mode: 'on' },
    requires: { loraFamily: 'anyflow2' },
  },
  {
    id: 'anyflow8',
    task: 'video',
    name: 'AnyFlow2 8 步细看',
    blurb: '8 步细看，抽卡后精挑。',
    tags: ['较快'],
    nodeTypes: VIDEO,
    params: { lora: 'auto_anyflow2', sampler: 'euler', steps: 8, shift: '12/3', spark_mode: 'on' },
    requires: { loraFamily: 'anyflow2' },
  },
  {
    id: 'pih3_dwd',
    task: 'video',
    name: 'pi-H3 4 步免解码秒出',
    blurb: '跳过视频解码直接出片，秒看动作。要另装 pi-H3 适配器，只支持文生 / 首帧。',
    tags: ['秒出', '需装模型'],
    nodeTypes: VIDEO,
    modes: ['text', 'first', 'firstlast'],
    params: { lora: 'none', sampler: 'piflow', steps: 4, dwd_adapter: 'auto_pih3', spark_mode: 'on', window_mode: 'off', dit_quant: 'int8' },
    requires: { loraFamily: 'none', dwdAdapter: true },
  },
  // -- image -------------------------------------------------------------------------
  {
    id: 'image_poster',
    task: 'image',
    name: '4K 超分海报',
    blurb: 'H3-Image 出图后自动 RelayVSR ×2 放大，直接得到超清海报。更慢、更吃显存。',
    tags: ['超清', '慢'],
    nodeTypes: ['image.gen'],
    params: { upscaler: 'relayvsr', upscaler_scale: 2 },
  },
];

export function recipeById(id: string | undefined): StudioRecipe | undefined {
  const key = (id ?? '').trim();
  return key ? STUDIO_RECIPES.find((r) => r.id === key) : undefined;
}

/** The recipes a node of this type (and, for video, this wiring mode) may pick. */
export function recipesFor(nodeType: NodeType, mode?: VideoMode): StudioRecipe[] {
  return STUDIO_RECIPES.filter((r) => r.nodeTypes.includes(nodeType) && (!mode || !r.modes || r.modes.includes(mode)));
}

/**
 * The recipe a compiled plan used, read back from its params for display: the one whose every field
 * is present with the same value (the most complete match wins, so 4/6/8-step variants separate).
 */
export function recipeByParams(task: 'image' | 'video', params: Record<string, Json>): StudioRecipe | undefined {
  let best: StudioRecipe | undefined;
  for (const r of STUDIO_RECIPES) {
    if (r.task !== task) continue;
    const entries = Object.entries(r.params);
    if (entries.every(([k, v]) => params[k] === v) && (!best || entries.length > Object.keys(best.params).length)) best = r;
  }
  return best;
}

/** What Studio says it will actually run, as far as a recipe's requirement is concerned. */
export interface EffectiveResolution {
  lora: string;
  loraFamily: string;
  dwdAdapter: string;
}

const LORA_FAMILY_NAMES: Record<string, string> = {
  pika: 'Pika',
  pika_8step: 'Pika 8 步版',
  lightx2v: 'LightX2V',
  anyflow2: 'AnyFlow2',
  none: '原模型（不挂加速 LoRA）',
};

/** Steps a recipe runs, counted from its step field or from its sigma curve. */
export function recipeSteps(recipe: StudioRecipe): number {
  const s = recipe.params.steps;
  if (typeof s === 'number' && s > 0) return s;
  const k = recipe.params.knots;
  return typeof k === 'string' ? Math.max(0, k.split(',').length - 1) : 0;
}

/**
 * Mirrors Studio's infer_lora_family (compilers/media_grid.py) for the acceleration families its
 * recipes use; style LoRAs come back as 'style'.
 */
export function loraFamilyOfFile(name: string): string {
  const low = (name || '').trim().toLowerCase();
  if (!low || low === 'none' || low === 'auto') return 'none';
  if (low.includes('dwd') || low.includes('pi_h3')) return 'dwd';
  if (low.includes('anyflow')) return 'anyflow2';
  if (low.includes('lightx2v') || low.includes('ref2v_turbo_4step_v0.1') || /(?:ref2v|fl2v)[_-]turbo(?:[_-](?:fusion|\w+))?[_-]\d+step/.test(low)) return 'lightx2v';
  if (low.includes('pika')) return low.includes('8step') ? 'pika_8step' : 'pika';
  return 'style';
}

/**
 * The acceleration LoRAs Studio reported installed, reduced to "<line>:<family>[:<variant>]" tokens
 * such as "fl2va:lightx2v" or "ref2va:lightx2v:4step" (no file names, no paths), plus whether a DWD
 * adapter exists. Built by the host from /api/status.
 */
export interface InstalledAccel {
  loras: string[];
  dwdAdapter: boolean;
}

/** Build the tokens from Studio's status entries ({ filename, role, is_dwd_adapter }). */
export function installedAccelOf(entries: ReadonlyArray<{ filename?: unknown; role?: unknown; is_dwd_adapter?: unknown }>, dwdAdapters: ReadonlyArray<unknown>): InstalledAccel {
  const tokens = new Set<string>();
  let dwdAdapter = dwdAdapters.length > 0;
  for (const e of entries) {
    if (e.is_dwd_adapter === true) dwdAdapter = true;
    const file = typeof e.filename === 'string' ? e.filename : '';
    const family = loraFamilyOfFile(file);
    if (family === 'none' || family === 'style' || family === 'dwd') continue;
    const role = e.role === 'ref2va' || e.role === 'fl2va' ? e.role : 'any';
    const variant = family === 'lightx2v' && file.toLowerCase().includes('4step') ? ':4step' : '';
    tokens.add(`${role}:${family}${variant}`);
  }
  return { loras: [...tokens].sort(), dwdAdapter };
}

/**
 * Whether a recipe's LoRA is installed for the model line the node runs on (Studio keeps LoRAs per
 * line: Ref2VA for 多参考 / 多镜头, FL2VA for the rest). null = the host has not reported yet.
 */
export function recipeAvailable(recipe: StudioRecipe, nodeType: NodeType, mode: VideoMode | undefined, installed: InstalledAccel | null | undefined): boolean | null {
  if (!installed) return null;
  const req = recipe.requires;
  if (!req) return true;
  if (req.dwdAdapter && !installed.dwdAdapter) return false;
  if (req.loraFamily === 'none') return true;
  if (nodeType === 'video.gen' && !mode) return null;
  if (nodeType === 'swap' || nodeType === 'inpaint' || nodeType === 'dub') return null;
  const line = nodeType === 'shots' || (nodeType === 'video.gen' && mode === 'refs') ? 'ref2va' : 'fl2va';
  return installed.loras.some((t) => {
    const [role, family, variant] = t.split(':');
    return (role === line || role === 'any') && family === req.loraFamily.toLowerCase() && (!req.variantFile || variant === req.variantFile.toLowerCase());
  });
}

/**
 * The plain-language blocker for a recipe Studio could not set up as named: the LoRA (or DWD
 * adapter) it asks for is not installed for the model role in play, so Studio quietly fell back to
 * another one or to none. Undefined when what Studio resolved matches the recipe.
 */
export function recipeRequirementMissed(recipe: StudioRecipe, eff: EffectiveResolution): string | undefined {
  const req = recipe.requires;
  if (!req) return undefined;
  const want = req.loraFamily.toLowerCase();
  const got = (eff.loraFamily || '').toLowerCase();
  const name = LORA_FAMILY_NAMES[want] ?? want;
  const fix = '换一个方案，或先在 Studio 的模型页把它下载好。';
  if (req.dwdAdapter && !eff.dwdAdapter) {
    return `方案「${recipe.name}」用不了：这台电脑没装 pi-H3 免解码适配器。${fix}`;
  }
  if (got !== want) {
    if (got === 'none' || !got) {
      const steps = recipeSteps(recipe);
      return `方案「${recipe.name}」用不了：这台电脑没装 ${name} 加速 LoRA，引擎只能不带加速${steps ? `硬跑 ${steps} 步` : '硬跑'}，画面会糊。${fix}`;
    }
    return `方案「${recipe.name}」在当前连线下用不了：引擎找不到适配这条线路的 ${name} 加速 LoRA，拿 ${LORA_FAMILY_NAMES[got] ?? got} 顶替后步数对不上。换「自动」或别的方案，或先在 Studio 里补装它。`;
  }
  const variant = req.variantFile?.toLowerCase();
  if (variant && !(eff.lora || '').toLowerCase().includes(variant)) {
    return `方案「${recipe.name}」用不了：引擎没找到 ${name} 的 ${req.variant ?? req.variantFile} LoRA，拿另一版顶替后步数对不上。${fix}`;
  }
  return undefined;
}
