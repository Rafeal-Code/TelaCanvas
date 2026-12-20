// Shared bits of the 自定义中心 sections: editCustom (persist a Custom change immediately), NumInput
// (number input with a local text buffer so intermediate states don't fight the store) and the id
// helper. Only the section files and the settings shell import from here.
import { useEffect, useState } from 'preact/hooks';
import type { Custom } from '../../../core/types';
import { errorMessage, toast } from '../../chrome/Toast';
import { saveCustom, S } from '../../state/store';

export const rand = () => Math.random().toString(36).slice(2, 8);

/** Build the next Custom immutably and persist it. */
export function editCustom(fn: (c: Custom) => Custom, done?: () => void) {
  const next = fn(S.custom.value);
  void saveCustom(next)
    .then(() => done?.())
    .catch((e: unknown) => toast(errorMessage(e), 'err'));
}

/** Number input that keeps a local text buffer so intermediate states ('', '12.') don't fight the store. */
export function NumInput({ value, onCommit, step = 1, min, max }: { value: number; onCommit: (n: number) => void; step?: number; min?: number; max?: number }) {
  const [text, setText] = useState(String(value));
  useEffect(() => {
    const n = Number(text);
    if (!(text.trim() && Number.isFinite(n) && n === value)) setText(String(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (
    <input
      type="number"
      class="input"
      value={text}
      step={step}
      min={min}
      max={max}
      onInput={(e) => {
        const v = (e.currentTarget as HTMLInputElement).value;
        setText(v);
        const n = Number(v);
        if (v.trim() !== '' && Number.isFinite(n)) onCommit(n);
      }}
      onBlur={() => setText(String(value))}
    />
  );
}
