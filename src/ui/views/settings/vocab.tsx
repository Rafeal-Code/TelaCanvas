// 「词表」section of the 自定义中心: the comma-separated word lists (景别 / 角度 / 运镜 / 转场 /
// 时间) that feed the shot table's dropdown suggestions, saved on blur through editCustom.
import { useState } from 'preact/hooks';
import { splitList } from '../../../core/text';
import { S } from '../../state/store';
import { editCustom } from './shared';

const VOCAB_FIELDS: { key: 'sizes' | 'angles' | 'movements' | 'transitions' | 'times'; label: string }[] = [
  { key: 'sizes', label: '景别' },
  { key: 'angles', label: '角度' },
  { key: 'movements', label: '运镜' },
  { key: 'transitions', label: '转场' },
  { key: 'times', label: '时间' },
];

function VocabField({ field, label, value }: { field: 'sizes' | 'angles' | 'movements' | 'transitions' | 'times'; label: string; value: string[] }) {
  const [text, setText] = useState(value.join('，'));
  return (
    <div class="field">
      <span class="field-label">{label}（逗号分隔）</span>
      <input
        class="input"
        value={text}
        onInput={(e) => setText((e.currentTarget as HTMLInputElement).value)}
        onBlur={() => {
          const list = splitList(text);
          if (list.join('，') !== value.join('，')) editCustom((c) => ({ ...c, vocab: { ...c.vocab, [field]: list } }));
        }}
      />
    </div>
  );
}

export function VocabSection() {
  const vocab = S.custom.value.vocab;
  return (
    <div class="card">
      <div class="card-head">
        <h3>词表</h3>
      </div>
      <div class="card-body">
        <div class="settings-grid">
          {VOCAB_FIELDS.map((f) => (
            <VocabField key={f.key} field={f.key} label={f.label} value={vocab[f.key]} />
          ))}
        </div>
        <span class="settings-hint">输入框失焦后保存；这些词会出现在分镜表的下拉建议里。</span>
      </div>
    </div>
  );
}
