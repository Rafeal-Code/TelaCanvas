// A floating menu at the pointer. One component reads `shell.contextMenu`.

import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { MenuItem } from '../state/shell';
import { useShell } from '../state/shell';

export function ContextMenu() {
  const menu = useShell((s) => s.contextMenu);
  const close = () => useShell.getState().set({ contextMenu: null });
  return <FloatingMenu x={menu?.x ?? 0} y={menu?.y ?? 0} items={menu?.items ?? null} onClose={close} testId="context-menu" />;
}

export function FloatingMenu({ x, y, items, onClose, testId, header }: { x: number; y: number; items: MenuItem[] | null; onClose: () => void; testId?: string; header?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });

  useLayoutEffect(() => {
    if (!items) return;
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const left = Math.min(x, window.innerWidth - rect.width - 8);
    const top = Math.min(y, window.innerHeight - rect.height - 8);
    setPos({ left: Math.max(8, left), top: Math.max(8, top) });
  }, [items, x, y]);

  useEffect(() => {
    if (!items) return;
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const onWheel = () => onClose();
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey);
    window.addEventListener('wheel', onWheel, { passive: true, capture: true });
    window.addEventListener('resize', onClose);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('wheel', onWheel, true);
      window.removeEventListener('resize', onClose);
    };
  }, [items, onClose]);

  if (!items) return null;
  return createPortal(
    <div
      ref={ref}
      data-testid={testId}
      role="menu"
      style={{ left: pos.left, top: pos.top }}
      className="tc-fade-in fixed z-[85] min-w-[200px] max-w-[300px] rounded-xl bg-ink-5 p-1.5 text-fg shadow-menu ring-1 ring-white/5"
    >
      {header}
      {items.map((item) => (
        <Fragment key={item.id}>
          {item.separatorAbove && <div className="-mx-1.5 my-1 h-px bg-white/10" />}
          <button
            type="button"
            role="menuitem"
            disabled={item.disabled}
            onClick={() => {
              onClose();
              item.onSelect();
            }}
            className="flex h-[34px] w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[13px] transition-colors hover:bg-ink-4 disabled:opacity-40 disabled:hover:bg-transparent"
            style={item.danger ? { color: 'var(--color-danger)' } : undefined}
          >
            {item.icon ? <span className="grid w-4 shrink-0 place-items-center text-fg-3">{item.icon}</span> : null}
            <span className="truncate">{item.label}</span>
          </button>
        </Fragment>
      ))}
    </div>,
    document.body,
  );
}
