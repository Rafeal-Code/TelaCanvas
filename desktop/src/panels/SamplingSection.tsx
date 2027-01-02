// Right-side Inspector section: pick one of Studio's named sampling recipes by name, the way its
// own「配置中心」lists them. The raw controls (steps, sampler, CFG, turbo LoRA) sit behind a fold
// for people who want them; defaults stay untouched (0 / 'auto' / 1) so existing nodes compile
// exactly as before.

import { useEffect, useState } from 'react';
import { recipeAvailable, recipeById, recipesFor, type InstalledAccel, type VideoMode } from '../../core/studio-recipes';
import type { NodeType } from '../../core/graph';
import { Field, Select, Switch, TextInput } from '../components/ui';
import { cn } from '../lib/cn';

export interface SamplingValue {
  steps?: number;
  sampler?: string;
  cfg?: number;
  loraMode?: 'auto' | 'none';
  recipe?: string;
}

export interface SamplingPatch {
  steps?: number;
  sampler?: string;
  cfg?: number;
  loraMode?: 'auto' | 'none';
  recipe?: string;
}

const SAMPLERS = [
  { value: 'auto', label: '自动（跟随工作流默认）' },
  { value: 'lcm', label: 'lcm（加速 LoRA 常用）' },
  { value: 'euler', label: 'euler（通用）' },
  { value: 'res_multistep', label: 'res_multistep' },
  { value: 'dpmpp_2m', label: 'dpmpp_2m' },
  { value: 'euler_ancestral', label: 'euler_ancestral' },
];

const STEP_CHIPS = [4, 6, 8, 12, 16, 20, 25, 30];

const WORKFLOW_NAME: Partial<Record<NodeType, string>> = {
  'image.gen': '文生图 / 参考生图',
  'video.gen': '视频生成',
  swap: '替换人物',
  inpaint: '局部重绘',
  extend: '视频延长',
  dub: '视频配音',
  shots: '多镜头',
};

/** The first row: no recipe, Studio's own automatic choice for this workflow. */
function autoRow(nodeType: NodeType, videoMode?: VideoMode): { name: string; blurb: string } {
  if (nodeType === 'image.gen') return { name: '标准 · H3-Image 6 步精图', blurb: 'Studio 生图默认：原生 H3-Image 6 步直出，日常出图用这个。' };
  if (nodeType === 'video.gen') {
    if (videoMode === 'refs') return { name: '自动（Studio 推荐）', blurb: '多参考默认：Ref2VA 底座 + Pika 6 步快速采样。' };
    if (videoMode === 'text') return { name: '自动（Studio 推荐）', blurb: '文生视频默认：LightX2V 8 步官方极速。' };
    if (videoMode) return { name: '自动（Studio 推荐）', blurb: '首帧 / 首尾帧默认：LightX2V 8 步官方极速（官方首尾帧主力）。' };
    return { name: '自动（Studio 推荐）', blurb: '按连线方式用 Studio 的推荐流：首帧 / 首尾帧走 LightX2V 8 步，多参考走 Pika 6 步。' };
  }
  if (nodeType === 'swap' || nodeType === 'inpaint') return { name: '自动（Studio 推荐）', blurb: 'Studio 默认：自动挂参考加速 LoRA，约 6 步。' };
  return { name: '自动（Studio 推荐）', blurb: 'Studio 默认：自动挂 8 步加速 LoRA。' };
}

function defaultStepsHint(type: NodeType, d: SamplingValue, videoMode?: string): string {
  if (type === 'image.gen') return '填 0 用引擎默认步数（H3-Image 原生 6 步，Studio 的生图方案都用这个）。';
  if (d.loraMode === 'none') return '已关闭加速 LoRA：走原模型采样，建议 20～30 步（默认约 25 步）。';
  if (type === 'video.gen') {
    if (videoMode === 'refs') return '填 0 用默认：多参考自动挂 Pika 加速，约 6 步 lcm。';
    if (videoMode === 'auto') return '填 0 按连线默认：首尾帧/文生挂 8 步加速，多参考约 6 步。';
    return '填 0 用默认：自动挂 8 步加速 LoRA（euler / CFG 1.0）。';
  }
  if (type === 'swap' || type === 'inpaint') return '填 0 用默认：自动挂参考加速 LoRA，约 6 步。';
  return '填 0 用默认：自动挂 8 步加速 LoRA（euler / CFG 1.0）。';
}

/** Number input that lets the user type freely (even clear the box) and clamps on blur. */
function SmoothNumber({
  value,
  min,
  max,
  step,
  onCommit,
  ariaLabel,
  testId,
}: {
  value: number;
  min: number;
  max: number;
  step: number;
  onCommit: (v: number) => void;
  ariaLabel: string;
  testId?: string;
}) {
  const [draft, setDraft] = useState(String(value));
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) setDraft(String(value));
  }, [value, focused]);
  return (
    <TextInput
      type="number"
      min={min}
      max={max}
      step={step}
      value={draft}
      aria-label={ariaLabel}
      data-testid={testId}
      onFocus={() => setFocused(true)}
      onChange={(e) => {
        setDraft(e.target.value);
        const n = Number(e.target.value);
        if (e.target.value.trim() !== '' && Number.isFinite(n) && n >= min && n <= max) onCommit(n);
      }}
      onBlur={() => {
        setFocused(false);
        const n = Number(draft);
        const next = draft.trim() !== '' && Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : value;
        setDraft(String(next));
        onCommit(next);
      }}
    />
  );
}

/** One selectable recipe: a radio dot, Studio's name, a few tags and one plain line. */
function RecipeRow({
  selected,
  name,
  blurb,
  tags,
  missing,
  onPick,
  testId,
}: {
  selected: boolean;
  name: string;
  blurb: string;
  tags?: string[];
  /** The LoRA this recipe needs is not installed on this machine (still pickable: preflight explains). */
  missing?: boolean;
  onPick: () => void;
  testId: string;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      data-testid={testId}
      data-missing={missing ? 'true' : undefined}
      onClick={onPick}
      className={cn(
        'flex w-full flex-col gap-0.5 rounded-xl border px-2.5 py-2 text-left transition-colors',
        selected ? 'border-amber/45 bg-amber-soft' : 'border-line bg-ink-2 hover:border-line-strong hover:bg-ink-3',
        missing && !selected && 'opacity-60',
      )}
    >
      <span className="relative flex flex-wrap items-center gap-x-2 gap-y-1 pl-4">
        <span aria-hidden className={cn('absolute left-0 top-[5px] h-2 w-2 rounded-full border', selected ? 'border-amber bg-amber' : 'border-fg-3/60')} />
        <span className={cn('whitespace-nowrap text-[12px]', selected ? 'font-medium text-fg' : 'text-fg-2')}>{name}</span>
        {missing && <span className="rounded-md bg-danger/15 px-1.5 py-0.5 text-[10px] leading-none text-danger">本机没装</span>}
        {tags?.map((t) => (
          <span key={t} className="rounded-md bg-ink-3 px-1.5 py-0.5 text-[10px] leading-none text-fg-3">
            {t}
          </span>
        ))}
      </span>
      <span className="pl-4 text-[11px] leading-relaxed text-fg-3">{blurb}</span>
    </button>
  );
}

export function SamplingSection({
  nodeType,
  value,
  videoMode,
  installed,
  onPatch,
}: {
  nodeType: NodeType;
  value: SamplingValue;
  /** For video: the mode the wires resolve to, so the rows and hints can name the default. */
  videoMode?: VideoMode;
  /** What acceleration LoRAs Studio reported installed; null when the host has not said. */
  installed?: InstalledAccel | null;
  onPatch: (patch: SamplingPatch) => void;
}) {
  const steps = Math.max(0, Math.round(value.steps || 0));
  const sampler = value.sampler || 'auto';
  const cfg = typeof value.cfg === 'number' ? value.cfg : 1;
  const loraOn = value.loraMode !== 'none';
  const rawCustomized = steps > 0 || sampler !== 'auto' || Math.abs(cfg - 1) > 1e-6 || (nodeType !== 'image.gen' && !loraOn);
  // A recipe replaces the raw values; while one is set the node is on that recipe, not on "custom".
  const recipe = recipeById(value.recipe);
  const selected = recipe ? recipe.id : rawCustomized ? 'custom' : 'auto';
  const [foldOpen, setFoldOpen] = useState(selected === 'custom');

  const resetRaw = { steps: 0, sampler: 'auto', cfg: 1, ...(nodeType !== 'image.gen' ? { loraMode: 'auto' as const } : {}) };
  const pickAuto = () => onPatch({ ...resetRaw, recipe: '' });
  const pickRecipe = (id: string) => onPatch({ ...resetRaw, recipe: id });
  const patchRaw = (patch: SamplingPatch) => onPatch({ ...patch, recipe: '' });

  const summaryParts: string[] = [];
  if (steps > 0) summaryParts.push(`${steps} 步`);
  if (sampler !== 'auto') summaryParts.push(sampler);
  if (Math.abs(cfg - 1) > 1e-6) summaryParts.push(`CFG ${cfg}`);
  if (nodeType !== 'image.gen' && !loraOn) summaryParts.push('无加速 LoRA');

  const auto = autoRow(nodeType, videoMode);
  const recipes = recipesFor(nodeType, videoMode);
  const missingOf = new Map(recipes.map((r) => [r.id, recipeAvailable(r, nodeType, videoMode, installed) === false]));
  const someMissing = [...missingOf.values()].some(Boolean);

  return (
    <section className="flex flex-col gap-2 rounded-2xl border border-line bg-ink-2/60 p-3" data-testid="sampling-section">
      <div>
        <h3 className="text-[12px] font-medium text-fg-2">采样方案 · {WORKFLOW_NAME[nodeType] ?? ''}</h3>
        <p className="mt-0.5 text-[11px] leading-relaxed text-fg-3">
          点名字选一个现成方案就行，不用懂步数和采样器。选完点生成前会先帮你核对。
          {someMissing && ' 标了「本机没装」的方案，要先在 Studio 的模型页下载对应的加速 LoRA 才能用。'}
        </p>
      </div>

      <div role="radiogroup" aria-label="采样方案" className="flex flex-col gap-1.5" data-testid="sampling-recipes">
        <RecipeRow selected={selected === 'auto'} name={auto.name} blurb={auto.blurb} tags={['推荐']} onPick={pickAuto} testId="sampling-recipe-auto" />
        {recipes.map((r) => (
          <RecipeRow
            key={r.id}
            selected={selected === r.id}
            name={r.name}
            blurb={r.blurb}
            tags={r.tags}
            missing={missingOf.get(r.id)}
            onPick={() => pickRecipe(r.id)}
            testId={`sampling-recipe-${r.id}`}
          />
        ))}
        <RecipeRow
          selected={selected === 'custom'}
          name="自定义参数"
          blurb={rawCustomized ? `已自定义：${summaryParts.join(' · ')}` : '懂采样再改：步数、采样器、CFG、加速 LoRA。'}
          onPick={() => setFoldOpen((o) => !o)}
          testId="sampling-recipe-custom"
        />
      </div>

      {foldOpen && (
        <div className="mt-1 flex flex-col gap-3 border-t border-line pt-3" data-testid="sampling-custom">
          {rawCustomized && (
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-fg-3">自定义会替换掉上面选的方案。</span>
              <button type="button" data-testid="sampling-reset" onClick={pickAuto} className="rounded-md px-1.5 py-0.5 text-[11px] text-amber hover:bg-amber-soft">
                恢复默认
              </button>
            </div>
          )}

          <Field label="采样步数" hint="0 为默认">
            <SmoothNumber value={steps} min={0} max={150} step={1} ariaLabel="采样步数" testId="sampling-steps" onCommit={(n) => patchRaw({ steps: Math.round(n) })} />
          </Field>
          <p className="-mt-2 text-[11px] leading-relaxed text-fg-3">{defaultStepsHint(nodeType, value, videoMode)}</p>
          <div className="flex flex-wrap gap-1" data-testid="sampling-step-chips">
            {STEP_CHIPS.map((n) => (
              <button
                key={n}
                type="button"
                aria-pressed={steps === n}
                title={steps === n ? `当前是 ${n} 步，再点一下恢复默认` : `设为 ${n} 步`}
                onClick={() => patchRaw({ steps: steps === n ? 0 : n })}
                className={
                  steps === n
                    ? 'h-6 rounded-md bg-amber-soft px-2 text-[11px] font-medium text-amber ring-1 ring-amber/35'
                    : 'h-6 rounded-md bg-ink-3 px-2 text-[11px] text-fg-3 hover:bg-ink-4 hover:text-fg-2'
                }
              >
                {n}
              </button>
            ))}
          </div>

          <Field label="采样器">
            <Select ariaLabel="采样器" className="w-full" value={SAMPLERS.some((s) => s.value === sampler) ? sampler : 'auto'} options={SAMPLERS} onChange={(v) => patchRaw({ sampler: v })} />
          </Field>

          <Field label="CFG 引导强度" hint="默认 1.0">
            <SmoothNumber value={cfg} min={0.5} max={20} step={0.5} ariaLabel="CFG 引导强度" testId="sampling-cfg" onCommit={(v) => patchRaw({ cfg: Math.round(v * 100) / 100 })} />
          </Field>
          <p className="-mt-2 text-[11px] leading-relaxed text-fg-3">挂蒸馏加速 LoRA 时一般保持 1.0；调太高容易过饱和。</p>

          {nodeType !== 'image.gen' && (
            <div>
              <label className="flex items-center justify-between text-[12px] text-fg-2">
                使用加速 LoRA
                <Switch checked={loraOn} onChange={(on) => patchRaw({ loraMode: on ? 'auto' : 'none' })} label="使用加速 LoRA" />
              </label>
              {!loraOn && <p className="mt-1 text-[11px] leading-relaxed text-fg-3">关闭后用原模型推理，画质上限更高但更慢；建议把步数设为 20～30、采样器选 euler。</p>}
            </div>
          )}

          <p className="text-[11px] leading-relaxed text-fg-3">
            {rawCustomized ? '提交时会自动开启引擎的专家覆盖，避免被加速 LoRA 的默认步数检查拦下。' : '当前全部是工作流默认值，不额外改引擎参数。'}
          </p>
        </div>
      )}
    </section>
  );
}
