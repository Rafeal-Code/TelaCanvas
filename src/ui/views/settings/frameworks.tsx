// 「结构模板」section of the 自定义中心: story-structure frameworks (label + beats with percentage
// shares), listed and created from a `名称:百分比:提示` line block, persisted through editCustom.
import { useState } from 'preact/hooks';
import type { FrameworkDef } from '../../../core/types';
import { AutoGrow, Btn, IconBtn } from '../../chrome/fields';
import { confirmDialog } from '../../chrome/Modal';
import { toast } from '../../chrome/Toast';
import { defaultCustom } from '../../../core/defaults';
import { S } from '../../state/store';
import { editCustom, rand } from './shared';

export function FrameworksSection() {
  const frameworks = S.custom.value.frameworks;
  const [label, setLabel] = useState('');
  const [text, setText] = useState('');
  const add = () => {
    const beats = text
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const [name, pct, hint] = line.split(/[:：]/);
        const percent = Number(pct);
        return { name: (name ?? '').trim(), percent: Number.isFinite(percent) ? Math.min(100, Math.max(0, percent)) : 0, hint: (hint ?? '').trim() };
      })
      .filter((b) => b.name);
    if (!label.trim() || !beats.length) {
      toast('先填模板名称，再按「节拍名称:百分比:提示」每行写一个节拍', 'err');
      return;
    }
    const next: FrameworkDef = { id: `fw_${rand()}`, label: label.trim(), description: '', beats };
    editCustom((c) => ({ ...c, frameworks: [...c.frameworks, next] }), () => {
      setLabel('');
      setText('');
      toast('已添加结构模板');
    });
  };
  return (
    <div class="card">
      <div class="card-head">
        <h3>结构模板</h3>
        <IconBtn
          icon="undo"
          title="恢复默认"
          onClick={() =>
            void confirmDialog({ title: '恢复默认结构模板？', body: '自建的结构模板会被清掉。', okLabel: '恢复' }).then((ok) => {
              if (ok) editCustom((c) => ({ ...c, frameworks: defaultCustom().frameworks }), () => toast('已恢复默认结构模板'));
            })
          }
        />
      </div>
      <div class="card-body">
        {frameworks.map((f) => (
          <div key={f.id} class="list-row">
            <span class="row" style={{ minWidth: 0 }}>
              <strong class="ellipsis">{f.label}</strong>
              <span class="badge">{f.beats.length} 节拍</span>
            </span>
            <span class="small muted ellipsis" style={{ flex: 1 }} title={f.description}>
              {f.description || f.beats.map((b) => b.name).join(' · ')}
            </span>
            <IconBtn
              icon="trash"
              danger
              small
              title="删除模板"
              onClick={() => editCustom((c) => ({ ...c, frameworks: c.frameworks.filter((x) => x.id !== f.id) }))}
            />
          </div>
        ))}
        <div class="col" style={{ borderTop: '1px solid var(--line)', paddingTop: 'var(--space-3)' }}>
          <div class="settings-grid">
            <div class="field">
              <span class="field-label">新模板名称</span>
              <input class="input" placeholder="例如：五拍短剧" value={label} onInput={(e) => setLabel((e.currentTarget as HTMLInputElement).value)} />
            </div>
            <div class="field">
              <span class="field-label">节拍（每行：名称:百分比:提示）</span>
              <AutoGrow value={text} minHeight={64} onInput={(v) => setText(v)} />
              <span class="settings-hint">例如：开场钩子:10:三秒抓住人</span>
            </div>
          </div>
          <div class="row">
            <Btn sm kind="primary" icon="plus" onClick={add}>
              新建模板
            </Btn>
            <span class="settings-hint">节拍按百分比分享目标时长。</span>
          </div>
        </div>
      </div>
    </div>
  );
}
