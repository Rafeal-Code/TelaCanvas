// The two duration sections of the 自定义中心: 「本项目的时长」 (per-project settings through
// commit / commitLive set_settings ops) and 「时长预设」 (user-managed presets in Custom, saved
// via editCustom).
import { useState } from 'preact/hooks';
import { defaultCustom } from '../../../core/defaults';
import { durationLabel } from '../../../core/selectors';
import { Bar, Btn, IconBtn, Select } from '../../chrome/fields';
import { confirmDialog } from '../../chrome/Modal';
import { toast } from '../../chrome/Toast';
import { commit, commitLive, totals, S } from '../../state/store';
import { editCustom, NumInput, rand } from './shared';

export function DurationSection() {
  const s = S.project.value?.settings ?? null;
  const t = totals.value;
  const epTitle = S.project.value?.episodes.find((e) => e.id === S.episodeId.value)?.title ?? S.project.value?.episodes[0]?.title;
  if (!s) {
    return (
      <div class="card">
        <div class="card-head">
          <h3>本项目的时长</h3>
        </div>
        <div class="card-body">
          <div class="empty">先打开一个项目，再调整它的时长设置。</div>
        </div>
      </div>
    );
  }
  const commitPatch = (patch: Record<string, unknown>) => commit([{ op: 'set_settings', patch }]);
  const live = (key: string, patch: Record<string, unknown>) => commitLive(`settings:${key}`, [{ op: 'set_settings', patch }]);
  const presetOptions = S.custom.value.presets.map((p) => ({ value: p.id, label: `${p.label}（${p.seconds} 秒）` }));
  if (!presetOptions.some((o) => o.value === s.presetId)) presetOptions.push({ value: s.presetId, label: `${s.presetId}（自定义）` });
  const target = s.targetSeconds;
  return (
    <div class="card">
      <div class="card-head">
        <h3>本项目的时长{epTitle ? <span class="muted small"> · {epTitle}</span> : null}</h3>
      </div>
      <div class="card-body">
        <div class="settings-grid">
          <div class="field">
            <span class="field-label">时长预设</span>
            <Select value={s.presetId} options={presetOptions} onChange={(v) => commitPatch({ presetId: v })} />
          </div>
          <div class="field">
            <span class="field-label">单镜上限（秒）</span>
            <NumInput value={s.maxShotSeconds} step={0.5} min={0.5} max={600} onCommit={(n) => live('maxShotSeconds', { maxShotSeconds: n })} />
          </div>
          <div class="field">
            <span class="field-label">语速（字 / 秒）</span>
            <NumInput value={s.speechRate} step={0.5} min={1} max={12} onCommit={(n) => live('speechRate', { speechRate: n })} />
          </div>
          <div class="field">
            <span class="field-label">每句停顿（秒）</span>
            <NumInput value={s.padSeconds} step={0.1} min={0} max={5} onCommit={(n) => live('padSeconds', { padSeconds: n })} />
          </div>
          <div class="field">
            <span class="field-label">
              目标总时长（秒{target > 0 ? ` · ${durationLabel(target)}` : ''}）
            </span>
            <NumInput value={target} step={5} min={0} onCommit={(n) => live('targetSeconds', { targetSeconds: n })} />
          </div>
          <div class="field">
            <span class="field-label">画幅</span>
            <Select
              value={s.aspect}
              options={[
                { value: '16:9', label: '16:9（横屏）' },
                { value: '9:16', label: '9:16（竖屏）' },
                { value: '1:1', label: '1:1（方形）' },
                { value: '4:3', label: '4:3' },
                { value: '3:4', label: '3:4' },
              ]}
              onChange={(v) => commitPatch({ aspect: v })}
            />
          </div>
        </div>
        {t && (
          <div class="col">
            <div class="row">
              <span class="small muted">
                {epTitle ?? '当前集'}：{t.scenes} 场 · {t.shots} 镜 · 预计 {durationLabel(t.seconds)}
                {target > 0 ? ` · 目标 ${durationLabel(target)}` : ' · 未设目标'}
              </span>
              <span class="spacer" />
              {t.overLimit > 0 && <span class="badge warn">{t.overLimit} 个镜头超上限</span>}
            </div>
            {target > 0 && <Bar value={t.seconds} max={target} />}
          </div>
        )}
      </div>
    </div>
  );
}

export function PresetsSection() {
  const presets = S.custom.value.presets;
  return (
    <div class="card">
      <div class="card-head">
        <h3>时长预设</h3>
        <Btn
          sm
          icon="plus"
          onClick={() => editCustom((c) => ({ ...c, presets: [...c.presets, { id: `preset_${rand()}`, label: '新预设', seconds: 5, note: '' }] }))}
        >
          新增预设
        </Btn>
        <IconBtn
          icon="undo"
          title="恢复默认"
          onClick={() =>
            void confirmDialog({ title: '恢复默认预设？', body: '你改过的预设会被覆盖。', okLabel: '恢复' }).then((ok) => {
              if (ok) editCustom((c) => ({ ...c, presets: defaultCustom().presets }), () => toast('已恢复默认预设'));
            })
          }
        />
      </div>
      <div class="card-body">
        <div class="edit-row" style={{ gridTemplateColumns: 'minmax(100px, 1.4fr) 90px minmax(120px, 2fr) 28px' }}>
          <span class="settings-hint">名称</span>
          <span class="settings-hint">秒数</span>
          <span class="settings-hint">备注</span>
          <span />
        </div>
        {presets.map((p) => (
          <PresetRow key={p.id} id={p.id} label={p.label} seconds={p.seconds} note={p.note} />
        ))}
      </div>
    </div>
  );
}

function PresetRow({ id, label, seconds, note }: { id: string; label: string; seconds: number; note: string }) {
  const [name, setName] = useState(label);
  const [memo, setMemo] = useState(note);
  const patch = (part: Partial<{ label: string; seconds: number; note: string }>) =>
    editCustom((c) => ({ ...c, presets: c.presets.map((x) => (x.id === id ? { ...x, ...part } : x)) }));
  const remove = () => editCustom((c) => ({ ...c, presets: c.presets.filter((x) => x.id !== id) }));
  return (
    <div class="edit-row" style={{ gridTemplateColumns: 'minmax(100px, 1.4fr) 90px minmax(120px, 2fr) 28px' }}>
      <input class="input" value={name} onInput={(e) => setName((e.currentTarget as HTMLInputElement).value)} onBlur={() => name !== label && patch({ label: name })} />
      <NumInput value={seconds} step={1} min={1} max={600} onCommit={(n) => patch({ seconds: n })} />
      <input class="input" value={memo} onInput={(e) => setMemo((e.currentTarget as HTMLInputElement).value)} onBlur={() => memo !== note && patch({ note: memo })} />
      <IconBtn icon="trash" danger small title="删除预设" onClick={remove} />
    </div>
  );
}
