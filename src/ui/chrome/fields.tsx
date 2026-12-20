// Small shared controls.
import { useLayoutEffect, useRef } from 'preact/hooks';
import type { JSX } from 'preact';
import { Icon } from './icons';
import type { IconName } from './icons';

export function IconBtn({
  icon,
  title,
  onClick,
  active,
  danger,
  small,
  disabled,
  size,
}: {
  icon: IconName;
  title?: string;
  onClick?: (e: MouseEvent) => void;
  active?: boolean;
  danger?: boolean;
  small?: boolean;
  disabled?: boolean;
  size?: number;
}) {
  return (
    <button
      type="button"
      class={`icon-btn${small ? ' icon-btn-sm' : ''}${active ? ' is-active' : ''}${danger ? ' danger' : ''}`}
      title={title}
      aria-label={title}
      disabled={disabled}
      onClick={onClick}
    >
      <Icon name={icon} size={size ?? (small ? 14 : 16)} />
    </button>
  );
}

type BtnKind = 'primary' | 'soft' | 'ghost' | 'outline' | 'danger';

interface BtnProps {
  kind?: BtnKind;
  icon?: IconName;
  sm?: boolean;
  block?: boolean;
  class?: string;
  disabled?: boolean;
  title?: string;
  type?: 'button' | 'submit';
  onClick?: (e: MouseEvent) => void;
  style?: JSX.CSSProperties;
  autoFocus?: boolean;
  id?: string;
  'aria-label'?: string;
}

export function Btn({ kind = 'outline', icon, sm, block, class: cls, type = 'button', ...rest }: BtnProps & { children?: preact.ComponentChildren }) {
  return (
    <button type={type} class={`btn btn-${kind}${sm ? ' btn-sm' : ''}${block ? ' btn-block' : ''}${cls ? ` ${cls}` : ''}`} {...rest}>
      {icon && <Icon name={icon} size={sm ? 13 : 15} />}
      {rest.children}
    </button>
  );
}

interface TextLikeProps {
  placeholder?: string;
  style?: JSX.CSSProperties;
  autoFocus?: boolean;
  id?: string;
  title?: string;
  disabled?: boolean;
  'aria-label'?: string;
  onBlur?: (e: FocusEvent) => void;
}

/** Textarea that grows with its content (Tela's `field-sizing: content` behaviour, done manually for control). */
export function AutoGrow({
  value,
  onInput,
  minHeight,
  class: cls,
  onKeyDown,
  ...rest
}: {
  value: string;
  onInput: (value: string) => void;
  minHeight?: number;
  class?: string;
  onKeyDown?: (e: JSX.TargetedKeyboardEvent<HTMLTextAreaElement>) => void;
  onBlur?: (e: FocusEvent) => void;
} & TextLikeProps) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.max(minHeight ?? 0, el.scrollHeight)}px`;
  }, [value, minHeight]);
  return (
    <textarea
      ref={ref}
      class={`textarea${cls ? ` ${cls}` : ''}`}
      value={value}
      onInput={(e) => onInput((e.currentTarget as HTMLTextAreaElement).value)}
      onKeyDown={onKeyDown}
      rows={1}
      {...rest}
    />
  );
}

export function Select({
  value,
  options,
  onChange,
  class: cls,
  ...rest
}: {
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
  class?: string;
} & TextLikeProps) {
  return (
    <select class={`select${cls ? ` ${cls}` : ''}`} value={value} onChange={(e) => onChange((e.currentTarget as HTMLSelectElement).value)} {...rest}>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

export function Bar({ value, max, over }: { value: number; max: number; over?: boolean }) {
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  return (
    <span class={`bar${over || (max > 0 && value > max) ? ' is-over' : ''}`}>
      <i style={{ '--w': `${pct}%` } as JSX.CSSProperties} />
    </span>
  );
}

export function Spinner({ size = 16 }: { size?: number }) {
  return <span class="spin" style={{ width: size, height: size }} />;
}
