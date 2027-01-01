// Small building blocks in the Updream idiom: charcoal surfaces, hairline borders,
// white as the only "primary", amber only for progress and attention.

import * as React from 'react';
import { Dialog, Tooltip as RTooltip } from 'radix-ui';
import { X } from 'lucide-react';
import { cn } from '../../lib/cn';

export type ButtonVariant = 'default' | 'primary' | 'ghost' | 'danger';
export type ButtonSize = 'xs' | 'sm' | 'md';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: React.ReactNode;
}

const VARIANT: Record<ButtonVariant, string> = {
  default: 'bg-ink-3 text-fg hover:bg-ink-4 border border-line',
  primary: 'bg-fg text-[var(--color-on-fg)] hover:opacity-90 border border-transparent font-medium',
  ghost: 'bg-transparent text-fg-2 hover:bg-ink-4 hover:text-fg border border-transparent',
  danger: 'bg-transparent text-danger hover:bg-danger/10 border border-transparent',
};

const SIZE: Record<ButtonSize, string> = {
  xs: 'h-7 px-2.5 text-[12px] gap-1.5 rounded-lg',
  sm: 'h-8 px-3 text-[13px] gap-1.5 rounded-[10px]',
  md: 'h-9 px-4 text-[14px] gap-2 rounded-[10px]',
};

export function Button({ variant = 'default', size = 'sm', icon, className, children, type = 'button', ...rest }: ButtonProps) {
  return (
    <button
      type={type}
      className={cn(
        'inline-flex shrink-0 select-none items-center justify-center whitespace-nowrap transition-colors duration-150 disabled:opacity-40 disabled:hover:bg-inherit',
        VARIANT[variant],
        SIZE[size],
        className,
      )}
      {...rest}
    >
      {icon}
      {children}
    </button>
  );
}

export function IconButton({
  label,
  active,
  className,
  children,
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { label: string; active?: boolean }) {
  return (
    <Tooltip content={label}>
      <button
        type="button"
        aria-label={label}
        data-active={active ? 'true' : undefined}
        className={cn(
          'grid h-8 w-8 shrink-0 place-items-center rounded-[10px] text-fg-2 transition-colors duration-150 hover:bg-ink-4 hover:text-fg disabled:opacity-40 data-[active=true]:bg-ink-4 data-[active=true]:text-fg [&_svg]:h-[18px] [&_svg]:w-[18px]',
          className,
        )}
        {...rest}
      >
        {children}
      </button>
    </Tooltip>
  );
}

export function Tooltip({ content, children, side = 'top', className }: { content: React.ReactNode; children: React.ReactNode; side?: 'top' | 'bottom' | 'left' | 'right'; className?: string }) {
  if (!content) return <>{children}</>;
  return (
    <RTooltip.Provider delayDuration={350}>
      <RTooltip.Root>
        <RTooltip.Trigger asChild>{children}</RTooltip.Trigger>
        <RTooltip.Portal>
          <RTooltip.Content
            side={side}
            sideOffset={8}
            className={cn('tc-fade-in z-[80] rounded-lg bg-ink-5 px-2.5 py-1.5 text-[12px] text-fg shadow-menu ring-1 ring-line', className)}
          >
            {content}
            <RTooltip.Arrow className="fill-ink-5" width={10} height={5} />
          </RTooltip.Content>
        </RTooltip.Portal>
      </RTooltip.Root>
    </RTooltip.Provider>
  );
}

export interface SelectOption<V extends string | number> {
  value: V;
  label: string;
  disabled?: boolean;
}

export function Select<V extends string | number>({ value, options, onChange, className, ariaLabel }: { value: V; options: Array<SelectOption<V>>; onChange: (v: V) => void; className?: string; ariaLabel?: string }) {
  return (
    <div className={cn('relative inline-flex', className)}>
      <select
        aria-label={ariaLabel}
        value={String(value)}
        onChange={(e) => {
          const picked = options.find((o) => String(o.value) === e.target.value);
          if (picked) onChange(picked.value);
        }}
        className="nodrag h-7 w-full cursor-pointer appearance-none rounded-lg bg-transparent pl-2 pr-6 text-[12px] text-fg hover:bg-ink-4 focus:outline-none"
      >
        {options.map((o) => (
          <option key={String(o.value)} value={String(o.value)} disabled={o.disabled} className="bg-ink-1 text-fg">
            {o.label}
          </option>
        ))}
      </select>
      <svg className="pointer-events-none absolute right-1.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-3" viewBox="0 0 16 16" fill="none" aria-hidden>
        <path d="M4 6l4 4 4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </div>
  );
}

export function Slider({ value, min, max, step = 1, onChange, ariaLabel, className }: { value: number; min: number; max: number; step?: number; onChange: (v: number) => void; ariaLabel?: string; className?: string }) {
  const pct = ((value - min) / (max - min)) * 100;
  return (
    <input
      type="range"
      aria-label={ariaLabel}
      className={cn('nodrag tc-slider h-3.5 w-full cursor-pointer', className)}
      style={{ background: `linear-gradient(to right, var(--color-amber) ${pct}%, var(--color-line) ${pct}%)`, backgroundSize: '100% 5px', backgroundRepeat: 'no-repeat', backgroundPosition: 'center' }}
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(e) => onChange(Number(e.target.value))}
    />
  );
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label?: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={cn('nodrag relative h-5 w-9 shrink-0 rounded-full transition-colors duration-150', checked ? 'bg-amber' : 'bg-ink-4')}
    >
      <span className={cn('absolute top-0.5 h-4 w-4 rounded-full bg-white shadow-sm transition-all duration-150', checked ? 'left-[18px]' : 'left-0.5')} />
    </button>
  );
}

export function Field({ label, hint, children, className, row }: { label: React.ReactNode; hint?: React.ReactNode; children: React.ReactNode; className?: string; row?: boolean }) {
  return (
    <label className={cn('block', className)}>
      <span className={cn('mb-1.5 flex items-center justify-between text-[12px] text-fg-2', row && 'mb-0 flex-1')}>
        {label}
        {hint && <span className="text-[11px] text-fg-3">{hint}</span>}
      </span>
      {children}
    </label>
  );
}

export function Row({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn('flex items-center gap-2', className)}>{children}</div>;
}

export function Chip({ active, onClick, children, className, title }: { active?: boolean; onClick?: () => void; children: React.ReactNode; className?: string; title?: string }) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      className={cn(
        'nodrag inline-flex h-[26px] shrink-0 items-center whitespace-nowrap rounded-lg px-2.5 text-[12px] transition-colors duration-150',
        active ? 'bg-ink-4 text-fg' : 'bg-ink-2 text-fg-2 hover:bg-ink-3 hover:text-fg',
        className,
      )}
    >
      {children}
    </button>
  );
}

export function Modal({ open, onOpenChange, title, children, footer, width = 520, description }: { open: boolean; onOpenChange: (o: boolean) => void; title: React.ReactNode; children: React.ReactNode; footer?: React.ReactNode; width?: number; description?: React.ReactNode }) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="tc-fade-in fixed inset-0 z-[70] bg-black/60 backdrop-blur-[2px]" />
        <Dialog.Content style={{ width }} className="tc-fade-in fixed left-1/2 top-1/2 z-[71] flex max-h-[90dvh] max-w-[94vw] flex-col -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-2xl bg-ink-1 p-0 text-fg shadow-panel focus:outline-none">
          <div className="flex items-center justify-between px-5 pb-3 pt-4">
            <div className="min-w-0">
              <Dialog.Title className="truncate text-[15px] font-medium">{title}</Dialog.Title>
              {description && <Dialog.Description className="mt-0.5 text-[12px] text-fg-3">{description}</Dialog.Description>}
            </div>
            <Dialog.Close asChild>
              <IconButton label="关闭" className="-mr-2">
                <X />
              </IconButton>
            </Dialog.Close>
          </div>
          <div className="min-h-0 overflow-y-auto px-5 pb-5">{children}</div>
          {footer && <div className="flex items-center justify-end gap-2 border-t border-line px-5 py-3">{footer}</div>}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function Spinner({ className }: { className?: string }) {
  return (
    <svg className={cn('tc-spin h-4 w-4', className)} viewBox="0 0 16 16" fill="none" aria-hidden>
      <circle cx="8" cy="8" r="6" stroke="var(--color-line-strong)" strokeWidth="2" />
      <path d="M14 8a6 6 0 0 0-6-6" stroke="var(--color-fg)" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

export function Kbd({ children }: { children: React.ReactNode }) {
  return <kbd className="rounded-md border border-line-strong bg-ink-2 px-1.5 py-0.5 font-mono text-[11px] text-fg-2">{children}</kbd>;
}

export function Divider({ className }: { className?: string }) {
  return <div className={cn('h-px w-full bg-line', className)} />;
}

export function TextArea(props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={cn('nodrag nowheel w-full resize-none rounded-lg bg-transparent px-2 py-1.5 text-[13px] leading-relaxed text-fg placeholder:text-fg-3 focus:outline-none focus:ring-1 focus:ring-line-strong', props.className)} />;
}

export function TextInput(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      {...props}
      className={cn(
        'nodrag h-8 w-full rounded-lg bg-ink-3 px-2.5 text-[13px] text-fg placeholder:text-fg-3 focus:outline-none focus:ring-1 focus:ring-fg-3',
        props.className,
      )}
    />
  );
}
