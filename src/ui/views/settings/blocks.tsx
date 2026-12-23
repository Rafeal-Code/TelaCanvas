// 「积木类型」section of the 自定义中心: user-defined script block types (id / label / kind /
// colour / hint), edited row by row and persisted through editCustom.
import type { JSX } from 'preact';
import { useState } from 'preact/hooks';
import { defaultCustom, PALETTE } from '../../../core/defaults';
import type { BlockKind } from '../../../core/types';
import { Btn, IconBtn, Select } from '../../chrome/fields';
import { confirmDialog } from '../../chrome/Modal';
import { toast } from '../../chrome/Toast';
import { S } from '../../state/store';
import { editCustom, Group, rand, Section } from './shared';

const KIND_OPTIONS: { value: BlockKind; label: string }[] = [
  { value: 'action', label: '动作' },
  { value: 'environment', label: '环境' },
  { value: 'dialogue', label: '对白' },
  { value: 'transition', label: '转场' },
  { value: 'sound', label: '声音' },
  { value: 'music', label: '音乐' },
  { value: 'lyric', label: '歌词' },
  { value: 'super', label: '字卡' },
  { value: 'shot', label: '镜头' },
  { value: 'note', label: '备注' },
  { value: 'custom', label: '自定义' },
];

const COLUMNS = '184px minmax(90px, 1fr) 120px minmax(120px, 1.6fr) 28px';

/** 8 色圆角色板：前四色即四条颜色族默认，后四色为同饱和度的中性/暖褐辅助色（避开红蓝紫抢占语义色） */
export const BLOCK_COLOR_SWATCHES: { hex: string; name: string }[] = [
  { hex: '#0E7C86', name: '画面青' },
  { hex: '#3D5A80', name: '语言蓝灰' },
  { hex: '#9A5B00', name: '声音琥珀' },
  { hex: '#8E8E93', name: '中性灰' },
  { hex: '#5E8C61', name: '苔绿' },
  { hex: '#7D6B58', name: '暖褐' },
  { hex: '#5E6D7A', name: '石灰' },
  { hex: '#48484A', name: '炭灰' },
];

export function BlocksSection() {
  const blockTypesList = S.custom.value.blockTypes;
  return (
    <Section
      title="积木类型"
      actions={
        <>
          <Btn sm icon="plus" onClick={() => editCustom((c) => ({ ...c, blockTypes: [...c.blockTypes, { id: `custom_${rand()}`, label: '新类型', kind: 'custom', color: PALETTE.neutral, builtIn: false, hint: '' }] }))}>
            新增类型
          </Btn>
          <IconBtn
            icon="undo"
            title="恢复默认"
            onClick={() =>
              void confirmDialog({ title: '恢复默认积木类型？', body: '自定义的类型会被清掉，再重新加。', okLabel: '恢复' }).then((ok) => {
                if (ok) editCustom((c) => ({ ...c, blockTypes: defaultCustom().blockTypes }), () => toast('已恢复默认积木类型'));
              })
            }
          />
        </>
      }
      note="类别的意思：动作 / 环境 / 对白 / 转场 / 声音 / 音乐 / 歌词 / 字卡 / 镜头参与导出，备注只给自己看。"
    >
      <Group>
        <div class="set-th" style={{ gridTemplateColumns: COLUMNS }}>
          <span>颜色</span>
          <span>名称</span>
          <span>类别</span>
          <span>提示</span>
          <span />
        </div>
        {blockTypesList.map((t) => (
          <BlockRow key={t.id} def={t} />
        ))}
      </Group>
    </Section>
  );
}

function BlockRow({ def }: { def: { id: string; label: string; kind: BlockKind; color: string; builtIn: boolean; hint?: string } }) {
  const [label, setLabel] = useState(def.label);
  const [hint, setHint] = useState(def.hint ?? '');
  const patch = (part: Partial<{ label: string; kind: BlockKind; color: string; hint: string }>) =>
    editCustom((c) => ({ ...c, blockTypes: c.blockTypes.map((x) => (x.id === def.id ? { ...x, ...part } : x)) }));
  const remove = () => editCustom((c) => ({ ...c, blockTypes: c.blockTypes.filter((x) => x.id !== def.id) }));
  const onSwatchKey = (e: JSX.TargetedKeyboardEvent<HTMLDivElement>) => {
    const idx = Number((e.target as HTMLElement).getAttribute('data-swatch-idx'));
    if (!Number.isInteger(idx) || idx < 0) return;
    const n = BLOCK_COLOR_SWATCHES.length;
    let next = -1;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (idx + 1) % n;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = (idx - 1 + n) % n;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = n - 1;
    if (next < 0) return;
    e.preventDefault();
    patch({ color: BLOCK_COLOR_SWATCHES[next].hex });
    e.currentTarget.querySelectorAll<HTMLButtonElement>('.swatch-dot')[next]?.focus();
  };
  return (
    <div class="edit-row block-color-row" style={{ gridTemplateColumns: COLUMNS }}>
      <div class="swatch-row" role="radiogroup" aria-label={`${def.label}颜色`} onKeyDown={onSwatchKey}>
        {BLOCK_COLOR_SWATCHES.map((sw, i) => {
          const on = def.color.trim().toLowerCase() === sw.hex.toLowerCase();
          return (
            <button
              key={sw.hex}
              type="button"
              role="radio"
              data-swatch-idx={i}
              aria-checked={on}
              aria-label={`${sw.name} ${sw.hex}`}
              title={`${sw.name} ${sw.hex}`}
              class={`swatch-dot${on ? ' is-on' : ''}`}
              style={{ background: sw.hex }}
              tabIndex={on || (!BLOCK_COLOR_SWATCHES.some((s) => s.hex.toLowerCase() === def.color.trim().toLowerCase()) && i === 0) ? 0 : -1}
              onClick={() => patch({ color: sw.hex })}
            />
          );
        })}
      </div>
      <input class="input" value={label} onInput={(e) => setLabel((e.currentTarget as HTMLInputElement).value)} onBlur={() => label !== def.label && patch({ label })} />
      <Select value={def.kind} options={KIND_OPTIONS} onChange={(v) => patch({ kind: v as BlockKind })} />
      <input class="input" placeholder="一行提示" value={hint} onInput={(e) => setHint((e.currentTarget as HTMLInputElement).value)} onBlur={() => hint !== (def.hint ?? '') && patch({ hint })} />
      {def.builtIn ? <span /> : <IconBtn icon="trash" danger small title="删除类型" onClick={remove} />}
    </div>
  );
}
