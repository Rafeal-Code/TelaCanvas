// Popover (anchored menu / picker), Modal host and confirm dialog.
import { signal } from '@preact/signals';
import { createPortal } from 'preact/compat';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { ComponentChildren, JSX } from 'preact';
import { Icon } from './icons';

// ---------------------------------------------------------------------------
// Popover
// ---------------------------------------------------------------------------

export function Popover({
  trigger,
  children,
  align = 'left',
  class: cls,
  width,
  anchorClass,
}: {
  /** render the trigger; call `open` from its onClick */
  trigger: (open: () => void, isOpen: boolean) => JSX.Element;
  /** render the floating content; call `close` when done */
  children: (close: () => void) => ComponentChildren;
  align?: 'left' | 'right';
  class?: string;
  width?: number;
  /** extra class for the inline wrapper around the trigger (useful when it sits in a grid) */
  anchorClass?: string;
}) {
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const anchor = useRef<HTMLSpanElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const close = () => setPos(null);

  const open = () => {
    const r = anchor.current?.getBoundingClientRect();
    if (!r) return;
    setPos({ x: align === 'right' ? r.right : r.left, y: r.bottom + 6 });
  };

  useLayoutEffect(() => {
    if (!pos || !pop.current) return;
    const pr = pop.current.getBoundingClientRect();
    const next = { ...pos };
    if (next.y + pr.height > window.innerHeight - 8) next.y = Math.max(8, (anchor.current?.getBoundingClientRect().top ?? pr.height) - pr.height - 6);
    if (next.x + pr.width > window.innerWidth - 8) next.x = Math.max(8, window.innerWidth - pr.width - 8);
    if (next.x !== pos.x || next.y !== pos.y) setPos(next);
  }, [pos]);

  useEffect(() => {
    if (!pos) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (pop.current?.contains(t) || anchor.current?.contains(t)) return;
      close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [pos !== null]);

  return (
    <>
      <span ref={anchor} class={`pop-anchor${anchorClass ? ` ${anchorClass}` : ''}`}>
        {trigger(open, pos !== null)}
      </span>
      {pos &&
        createPortal(
          <div ref={pop} class={`pop${cls ? ` ${cls}` : ''}`} style={{ left: pos.x, top: pos.y, width }}>
            {children(close)}
          </div>,
          document.body,
        )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Modal host
// ---------------------------------------------------------------------------

interface ModalSpec {
  id: number;
  title: ComponentChildren;
  size?: 'sm' | 'lg';
  render: (close: () => void) => { body: ComponentChildren; foot?: ComponentChildren };
}

const stack = signal<ModalSpec[]>([]);
let modalSeq = 0;

function removeModal(id: number) {
  stack.value = stack.value.filter((m) => m.id !== id);
}

/** Open a modal; returns a closer. Only the top modal handles Escape. */
export function pushModal(spec: Omit<ModalSpec, 'id'>): () => void {
  const id = ++modalSeq;
  stack.value = [...stack.value, { ...spec, id }];
  return () => removeModal(id);
}

export function ModalHost() {
  return (
    <>
      {stack.value.map((m, i) => {
        const close = () => removeModal(m.id);
        const { body, foot } = m.render(close);
        return (
          <div key={m.id} class="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && close()}>
            <div class={`modal${m.size === 'lg' ? ' modal-lg' : m.size === 'sm' ? ' modal-sm' : ''}`} role="dialog" aria-modal="true">
              <div class="modal-head">
                <h2>{m.title}</h2>
                <button class="icon-btn" onClick={close} title="关闭 (Esc)" aria-label="关闭">
                  <Icon name="x" />
                </button>
              </div>
              <div class="modal-body">{body}</div>
              {foot && <div class="modal-foot">{foot}</div>}
            </div>
          </div>
        );
      })}
      <EscCloser />
    </>
  );
}

function EscCloser() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && stack.value.length) removeModal(stack.value[stack.value.length - 1].id);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  return null;
}

export function confirmDialog(opts: { title: string; body: ComponentChildren; okLabel?: string; cancelLabel?: string; danger?: boolean }): Promise<boolean> {
  return new Promise((resolve) => {
    let done = false;
    const settle = (v: boolean, close: () => void) => {
      if (done) return;
      done = true;
      close();
      resolve(v);
    };
    pushModal({
      title: opts.title,
      size: 'sm',
      render: (close) => ({
        body: <div class="confirm-body">{opts.body}</div>,
        foot: (
          <>
            <span class="spacer" />
            <button class="btn btn-ghost" onClick={() => settle(false, close)}>
              {opts.cancelLabel ?? '取消'}
            </button>
            <button class={`btn ${opts.danger ? 'btn-danger' : 'btn-primary'}`} onClick={() => settle(true, close)}>
              {opts.okLabel ?? '确定'}
            </button>
          </>
        ),
      }),
    });
  });
}
