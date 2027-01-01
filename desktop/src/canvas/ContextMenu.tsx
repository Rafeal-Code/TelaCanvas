import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Search } from 'lucide-react';
import { cn } from '../lib/cn';
import { useShell, type MenuItem } from '../state/shell';

export function ContextMenu() {
  const contextMenu = useShell((s) => s.contextMenu);
  const set = useShell((s) => s.set);
  if (!contextMenu) return null;
  return (
    <FloatingMenu
      x={contextMenu.x}
      y={contextMenu.y}
      items={contextMenu.items}
      testId="context-menu"
      searchable={contextMenu.searchable}
      onClose={() => set({ contextMenu: null })}
    />
  );
}

export function FloatingMenu({
  x,
  y,
  items,
  onClose,
  testId,
  header,
  searchable = false,
}: {
  x: number;
  y: number;
  items: MenuItem[] | null;
  onClose: () => void;
  testId?: string;
  header?: ReactNode;
  searchable?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [pos, setPos] = useState({ x, y });
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);

  const filtered = useMemo(() => {
    if (!items) return [];
    const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!tokens.length) return items;
    return items.filter((i) => {
      const hay = `${i.label} ${i.keywords ?? ''} ${i.group ?? ''}`.toLowerCase();
      return tokens.every((t) => hay.includes(t));
    });
  }, [items, query]);

  const visible = useMemo(() => filtered.filter((i) => !i.disabled), [filtered]);

  useEffect(() => {
    setQuery('');
    setActiveIdx(0);
  }, [x, y, items]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const nx = Math.max(8, Math.min(x, window.innerWidth - r.width - 8));
    const ny = Math.max(8, Math.min(y, window.innerHeight - r.height - 8));
    setPos({ x: nx, y: ny });
    requestAnimationFrame(() => {
      if (searchable) inputRef.current?.focus();
      else el.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')?.focus();
    });
  }, [x, y, searchable, items]);

  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    const onWheel = (e: WheelEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const onBlur = () => onClose();
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('wheel', onWheel, true);
    window.addEventListener('resize', onBlur);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('wheel', onWheel, true);
      window.removeEventListener('resize', onBlur);
      window.removeEventListener('blur', onBlur);
    };
  }, [onClose]);

  if (!items) return null;

  const selectItem = (item: MenuItem | undefined) => {
    if (!item || item.disabled) return;
    onClose();
    item.onSelect();
  };

  const scrollRowIntoView = (index: number) => {
    const el = ref.current;
    if (!el) return;
    const row = el.querySelector<HTMLElement>(`[data-row="${index}"]`);
    if (!row) return;
    const top = row.offsetTop;
    const bottom = top + row.offsetHeight;
    if (top < el.scrollTop) el.scrollTop = top;
    else if (bottom > el.scrollTop + el.clientHeight) el.scrollTop = bottom - el.clientHeight;
  };

  const onMenuKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') return;
    if (!searchable) {
      const buttons = Array.from(ref.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? []);
      if (!buttons.length) return;
      const idx = buttons.indexOf(document.activeElement as HTMLButtonElement);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const next = e.key === 'ArrowDown' ? (idx + 1) % buttons.length : (idx - 1 + buttons.length) % buttons.length;
        buttons[next]?.focus();
      } else if (e.key === 'Home') {
        e.preventDefault();
        buttons[0]?.focus();
      } else if (e.key === 'End') {
        e.preventDefault();
        buttons[buttons.length - 1]?.focus();
      }
      return;
    }
    if (e.key === 'End') {
      e.preventDefault();
      if (visible.length) setActiveIdx(visible.length - 1);
      const el = ref.current;
      if (el) el.scrollTop = el.scrollHeight;
      return;
    }
    if (e.key === 'Home') {
      e.preventDefault();
      setActiveIdx(0);
      if (ref.current) ref.current.scrollTop = 0;
      return;
    }
    if (!visible.length) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next = e.key === 'ArrowDown' ? (activeIdx + 1) % visible.length : (activeIdx - 1 + visible.length) % visible.length;
      setActiveIdx(next);
      requestAnimationFrame(() => scrollRowIntoView(next));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      selectItem(visible[activeIdx] ?? visible[0]);
    }
  };

  let lastGroup: string | undefined;
  let visibleIndex = -1;

  return (
    <div
      ref={ref}
      role="menu"
      data-testid={testId}
      style={{ left: pos.x, top: pos.y, background: 'var(--tc-menu-bg)', maxHeight: 'min(540px, calc(100dvh - 24px))' }}
      onKeyDown={onMenuKeyDown}
      onContextMenu={(e) => e.preventDefault()}
      className={cn(
        'fixed z-[80] overflow-y-auto overscroll-contain rounded-2xl shadow-menu ring-1 ring-line backdrop-blur-xl',
        searchable ? 'w-[304px]' : 'min-w-[200px] max-w-[300px] p-1.5',
      )}
    >
      {(searchable || header) && (
        <div className="sticky top-0 z-10 bg-ink-5">
          {searchable && (
            <div className="flex items-center gap-2.5 border-b border-line px-3.5 py-2.5">
              <Search size={15} className="shrink-0 text-fg-3" />
              <input
                ref={inputRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜索节点或功能…"
                aria-label="搜索节点或功能"
                className="tc-palette-input w-full bg-transparent text-[13px] text-fg placeholder:text-fg-3 focus:outline-none"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery('');
                    inputRef.current?.focus();
                  }}
                  className="shrink-0 rounded px-1 text-[11px] text-fg-3 hover:text-fg"
                >
                  清空
                </button>
              )}
            </div>
          )}
          {header && <div className="border-b border-line px-2 py-1">{header}</div>}
        </div>
      )}
      <div className={searchable ? 'p-1.5' : undefined}>
        {filtered.length === 0 && <div className="px-3 py-6 text-center text-[12px] text-fg-3">没有匹配「{query}」的项</div>}
        {searchable
          ? filtered.map((item) => {
              const showGroup = !!item.group && item.group !== lastGroup;
              lastGroup = item.group;
              const vIdx = item.disabled ? -1 : ++visibleIndex;
              const active = vIdx >= 0 && vIdx === activeIdx;
              return (
                <div key={item.id}>
                  {showGroup && (
                    <div className="px-2.5 pb-1 pt-2 text-[11px] font-medium tracking-wide text-fg-3 first:pt-1">{item.group}</div>
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    disabled={item.disabled}
                    data-active={active ? 'true' : 'false'}
                    data-row={vIdx >= 0 ? String(vIdx) : undefined}
                    onMouseEnter={() => vIdx >= 0 && setActiveIdx(vIdx)}
                    onClick={() => selectItem(item)}
                    className={cn(
                      'flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[13px] transition-colors',
                      item.disabled ? 'cursor-not-allowed opacity-40' : active ? 'bg-amber-soft text-fg' : 'text-fg-2 hover:bg-ink-3 hover:text-fg',
                    )}
                  >
                    {item.icon && (
                      <span className={cn('flex h-5 w-5 shrink-0 items-center justify-center', active && !item.disabled && 'text-amber')}>
                        {item.icon}
                      </span>
                    )}
                    <span className="min-w-0 flex-1 truncate">{item.label}</span>
                    {item.shortcut && <span className="shrink-0 text-[11px] text-fg-3">{item.shortcut}</span>}
                  </button>
                </div>
              );
            })
          : filtered.map((item) => (
              <div key={item.id}>
                {item.separatorAbove && <div className="my-1 h-px bg-line" />}
                <button
                  type="button"
                  role="menuitem"
                  disabled={item.disabled}
                  onClick={() => selectItem(item)}
                  className={cn(
                    'flex w-full items-center gap-2.5 rounded-xl px-2.5 py-1.5 text-left text-[13px] transition-colors',
                    item.disabled ? 'cursor-not-allowed opacity-40' : item.danger ? 'text-danger hover:bg-ink-3' : 'text-fg-2 hover:bg-ink-3 hover:text-fg',
                  )}
                >
                  {item.icon && <span className="flex h-4 w-4 shrink-0 items-center justify-center text-fg-3">{item.icon}</span>}
                  <span className="min-w-0 flex-1 truncate">{item.label}</span>
                  {item.shortcut && <span className="shrink-0 text-[11px] text-fg-3">{item.shortcut}</span>}
                </button>
              </div>
            ))}
      </div>
      {searchable && (
        <div className="sticky bottom-0 z-10 flex items-center justify-between border-t border-line bg-ink-5 px-3.5 py-1.5 text-[11px] text-fg-3">
          <span>↑↓ 选择 · Enter 确认</span>
          <span>Esc 关闭</span>
        </div>
      )}
    </div>
  );
}
