// Pieces shared by the generation nodes: title, reference slots, status box, version strip.

import { Image as ImageIcon, Film, Pencil } from 'lucide-react';
import { NodeToolbar, Position } from '@xyflow/react';
import { useState } from 'react';
import type { ComponentType } from 'react';
import { NODE_LABEL, type NodeType } from '../../core/graph';
import type { ResolvedInputs, Version } from '../../core/graph';
import { portById } from '../../core/node-types';
import type { MediaRef } from '../../core/media';
import type { RunRecord } from '../../core/contract';
import { cn } from '../lib/cn';
import { InHandle, portToneOf } from './handles';
import { MediaView, useMedia } from './MediaView';
import { runSummary } from '../lib/format';
import { useShell } from '../state/shell';
import { useGraph } from '../state/graph';
import { useHost } from '../state/host';
import { useLinkTarget } from '../state/linkDrag';
import { RPC } from '../../core/contract';
import { getClient } from '../bridge';

export type IconComponent = ComponentType<{ size?: number; className?: string; strokeWidth?: number }>;

const ICONS: Record<NodeType, IconComponent> = {
  text: () => <span className="grid h-[14px] w-[14px] place-items-center font-mono text-[11px] font-semibold leading-none">T</span>,
  image: ImageIcon,
  video: Film,
  'image.gen': ImageIcon,
  'video.gen': Film,
  swap: (p) => (
    <svg width={p.size ?? 14} height={p.size ?? 14} viewBox="0 0 16 16" fill="none" className={p.className} aria-hidden>
      <circle cx="6" cy="5.5" r="2.4" stroke="currentColor" strokeWidth="1.4" />
      <path d="M1.8 13.4c.5-2.3 2.2-3.6 4.2-3.6 1 0 1.9.3 2.7.9" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      <path d="M10.5 11.5h4M12.5 9.5l2 2-2 2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
  inpaint: (p) => (
    <svg width={p.size ?? 14} height={p.size ?? 14} viewBox="0 0 16 16" fill="none" className={p.className} aria-hidden>
      <path d="M9.5 3.2 12.8 6.5 7 12.3H3.7V9z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
      <path d="M12.5 8.5v5M10 11h5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  ),
  latent: Film,
  continueAV: Film,
  decodeAV: Film,
  extend: (p) => (
    <svg width={p.size ?? 14} height={p.size ?? 14} viewBox="0 0 16 16" fill="none" className={p.className} aria-hidden>
      <rect x="1.5" y="4" width="9" height="8" rx="1.6" stroke="currentColor" strokeWidth="1.4" />
      <path d="M13 6.5 15 8l-2 1.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
  dub: (p) => (
    <svg width={p.size ?? 14} height={p.size ?? 14} viewBox="0 0 16 16" fill="none" className={p.className} aria-hidden>
      <rect x="6" y="1.8" width="4" height="7.4" rx="2" stroke="currentColor" strokeWidth="1.4" />
      <path d="M3.5 7.5a4.5 4.5 0 0 0 9 0M8 12v2.2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  ),
  upscale: (p) => (
    <svg width={p.size ?? 14} height={p.size ?? 14} viewBox="0 0 16 16" fill="none" className={p.className} aria-hidden>
      <path d="M2 9.5V14h4.5M9.5 14H14V9.5M14 6.5V2H9.5M6.5 2H2v4.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  ),
  frame: (p) => (
    <svg width={p.size ?? 14} height={p.size ?? 14} viewBox="0 0 16 16" fill="none" className={p.className} aria-hidden>
      <rect x="2" y="3" width="12" height="10" rx="1.6" stroke="currentColor" strokeWidth="1.4" />
      <path d="M6.5 6.2v3.6l3-1.8z" fill="currentColor" />
    </svg>
  ),
  trim: (p) => (
    <svg width={p.size ?? 14} height={p.size ?? 14} viewBox="0 0 16 16" fill="none" className={p.className} aria-hidden>
      <path d="M1.5 3.5v9M14.5 3.5v9" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      <rect x="4.5" y="5.5" width="7" height="5" rx="1.2" stroke="currentColor" strokeWidth="1.4" />
    </svg>
  ),
  edit: (p) => (
    <svg width={p.size ?? 14} height={p.size ?? 14} viewBox="0 0 16 16" fill="none" className={p.className} aria-hidden>
      <rect x="1.5" y="4.5" width="5.5" height="7" rx="1.2" stroke="currentColor" strokeWidth="1.4" />
      <rect x="9" y="4.5" width="5.5" height="7" rx="1.2" stroke="currentColor" strokeWidth="1.4" />
      <path d="M7.6 2v12" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeDasharray="1.5 1.8" />
    </svg>
  ),
  shots: (p) => (
    <svg width={p.size ?? 14} height={p.size ?? 14} viewBox="0 0 16 16" fill="none" className={p.className} aria-hidden>
      <rect x="1.5" y="3.5" width="7" height="9" rx="1.4" stroke="currentColor" strokeWidth="1.4" />
      <path d="M11 5h3.5M11 8h3.5M11 11h3.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  ),
};

export function nodeIcon(type: NodeType): IconComponent {
  return ICONS[type] ?? ImageIcon;
}

/** The node's frame while a dragged wire is over it: lit up when it would connect, red when it cannot. */
export function useLinkClass(id: string): string {
  const link = useLinkTarget(id);
  return link ? (link.ok ? 'tc-link-ok' : 'tc-link-no') : '';
}

/** "Let go and it lands on 首帧" (or why it cannot), shown above the node a wire is dragged over. */
export function LinkCallout({ id, type }: { id: string; type: NodeType }) {
  const link = useLinkTarget(id);
  if (!link) return null;
  const label = link.portId ? (portById(type, link.portId)?.label ?? '') : '';
  const text = link.ok ? (link.replace ? `松开：把「${label}」换成这一条` : `松开：接到「${label}」`) : link.reason;
  return (
    <NodeToolbar isVisible position={Position.Top} align="start" offset={12}>
      <div data-testid="link-callout" className={cn('tc-fade-in whitespace-nowrap rounded-[8px] px-2.5 py-1 text-[12px] font-medium shadow-menu', link.ok ? 'bg-fg text-[var(--color-on-fg)]' : 'bg-danger text-white')}>
        {text}
      </div>
    </NodeToolbar>
  );
}

/** Title line above a node. Double-click (or the pencil) renames; blank falls back to the type name. */
export function NodeLabel({ id, type, title, muted = false }: { id: string; type: NodeType; title: string; muted?: boolean }) {
  const [editing, setEditing] = useState(false);
  const Icon = nodeIcon(type);
  const shown = title.trim() || NODE_LABEL[type];
  const commit = (value: string) => {
    setEditing(false);
    const next = value.trim();
    if (next === title.trim()) return;
    useGraph.getState().updateNodeData(id, { title: next } as never);
  };
  if (editing) {
    return (
      <input
        autoFocus
        defaultValue={title}
        aria-label="节点名称"
        className="nodrag mb-1.5 h-6 w-[220px] border-b border-fg-3 bg-transparent px-0.5 text-[13px] text-fg focus:outline-none"
        onBlur={(e) => commit(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === 'Enter') e.currentTarget.blur();
          if (e.key === 'Escape') setEditing(false);
        }}
      />
    );
  }
  return (
    <div className={cn('group/label mb-2 flex h-5 items-center gap-1.5 px-0.5 text-[13px]', muted ? 'text-fg-3' : 'text-fg')}>
      <span className="grid h-5 w-5 shrink-0 place-items-center rounded-md bg-ink-3 text-fg-3">
        <Icon size={12} />
      </span>
      <button type="button" className="nodrag max-w-[280px] truncate text-left font-medium tracking-[0.01em] text-fg" onDoubleClick={() => setEditing(true)} title="双击改名">
        {shown}
      </button>
      <button type="button" aria-label="改名" className="nodrag text-fg-3 opacity-0 transition-opacity hover:text-amber group-hover/label:opacity-100" onClick={() => setEditing(true)}>
        <Pencil size={11} />
      </button>
    </div>
  );
}

export interface SlotDef {
  port: string;
  label: string;
  multi?: boolean;
}

/** Reference slots with their input rings stacked on the node's left edge. `dropPort` is the slot a dragged wire would land on. */
export function SlotRow({ nodeType, slots, inputs, missing, wired, dropPort, wiring, compatPorts, parkedSlots = [] }: { nodeType: NodeType; slots: SlotDef[]; inputs: ResolvedInputs; missing: Set<string>; wired?: Set<string>; dropPort?: string | null; wiring?: boolean; compatPorts?: Set<string>; parkedSlots?: SlotDef[] }) {
  const [hover, setHover] = useState<string | null>(null);
  const n = slots.length;
  if (!n && !parkedSlots.length) return null;
  return (
    <div className="relative -mx-3 px-3">
      {n > 0 && (
      <div className="flex flex-wrap gap-x-2 gap-y-1.5">
        {slots.map((slot) => {
          const items = inputs.media[slot.port] ?? [];
          const cells: Array<MediaRef | null> = slot.multi ? [...items.map((i) => i.media), null] : [items[0]?.media ?? null];
          // Required and not wired at all: flag it. Wired but empty just waits for the node upstream.
          const required = missing.has(slot.port) && !wired?.has(slot.port);
          const slotCompat = !wiring || !!compatPorts?.has(slot.port);
          return cells.map((media, j) => (
            <div
              key={`${slot.port}-${j}`}
              className={cn('group/slot flex w-14 flex-col items-center gap-1 transition-opacity', wiring && !slotCompat && 'tc-slot-dim')}
              onMouseEnter={() => setHover(slot.port)}
              onMouseLeave={() => setHover(null)}
            >
              <SlotCell
                media={media}
                kind={slot.port === 'guide' || slot.port === 'clip' ? 'video' : 'image'}
                alert={required && !media}
                drop={dropPort === slot.port && (!slot.multi || media === null)}
                badge={slot.multi ? j + 1 : null}
                compat={wiring && slotCompat && (!media || slot.multi)}
              />
              <span className={cn('max-w-full whitespace-nowrap text-[10px] leading-3.5', media ? 'text-fg-2' : 'text-fg-3', required && !media && 'text-amber')}>
                {cells.length > 1 && slot.multi ? `${slot.label}${j + 1}` : slot.label}
              </span>
            </div>
          )          );
        })}
      </div>
      )}
      {slots.map((slot, i) => {
        const filled = (inputs.media[slot.port] ?? []).length > 0;
        return (
          <InHandle
            key={slot.port}
            id={`in:${slot.port}`}
            label={slot.label}
            tone={portToneOf(nodeType, slot.port)}
            compat={!!wiring && !!compatPorts?.has(slot.port)}
            invalid={missing.has(slot.port) && !wired?.has(slot.port) && !filled}
            className={cn(hover === slot.port && 'visible', (filled || wired?.has(slot.port)) && 'connected', missing.has(slot.port) && !filled && 'visible')}
            // The row spans the node's full width, so -7 puts the 12px ring astride the node's left edge.
            style={{ top: `${((i + 0.5) / n) * 100}%`, left: -7 }}
          />
        );
      })}
      {/* Slots hidden by the current mode: keep anchors only for wires that already exist so old
          wires still land neatly on the left edge (and reappear when switching back). Not interactive. */}
      {parkedSlots.map((slot, i) => (
        <InHandle
          key={`parked-${slot.port}`}
          id={`in:${slot.port}`}
          label={`${slot.label}（当前模式不使用）`}
          tone={portToneOf(nodeType, slot.port)}
          className="!pointer-events-none !opacity-0"
          style={{ top: `${((i + 0.5) / parkedSlots.length) * 100}%`, left: -7 }}
        />
      ))}
    </div>
  );
}

function SlotCell({ media, kind, alert, drop, badge, compat }: { media: MediaRef | null; kind: 'image' | 'video'; alert?: boolean; drop?: boolean; badge?: number | null; compat?: boolean }) {
  const { ref } = useMedia(media);
  if (media) {
    return (
      <div className={cn('relative h-14 w-14 overflow-hidden rounded-lg bg-ink-2 ring-1 ring-line transition-shadow', drop && 'tc-slot-drop', compat && 'tc-slot-compat')}>
        <MediaView media={media} className="h-full w-full object-cover" />
        {badge !== null && badge !== undefined && (
          <span className="pointer-events-none absolute left-1 top-1 grid h-4 min-w-4 place-items-center rounded-full bg-black/75 px-1 text-[10px] font-semibold leading-none text-white">{badge}</span>
        )}
        {ref?.missing && <div className="absolute inset-0 grid place-items-center bg-black/70 text-[10px] text-white">找不到</div>}
      </div>
    );
  }
  const Icon = kind === 'video' ? Film : ImageIcon;
  return (
    <div className={cn('relative grid h-14 w-14 place-items-center rounded-lg border border-dashed transition-all', alert ? 'border-amber/60 text-amber' : 'border-line-strong text-fg-3 hover:border-amber/60 hover:text-fg-2', drop && 'tc-slot-drop', compat && 'tc-slot-compat border-solid')}>
      <Icon size={17} strokeWidth={1.6} />
      {badge !== null && badge !== undefined && (
        <span className="absolute left-1 top-0.5 text-[10px] font-medium leading-none text-fg-3">{badge}</span>
      )}
    </div>
  );
}

/** The 16:9 area that shows progress, a problem, or the current result. */
export function StatusBox({ run, onRetry, onLink }: { run: RunRecord; onRetry?: () => void; onLink?: () => void }) {
  const live = run.state === 'queued' || run.state === 'running';
  const summary = runSummary(run);
  const details = Array.from(new Set([run.message, run.error?.message, run.error?.detail])).filter(text => text && text !== summary);
  const tone = run.state === 'failed' ? 'text-danger' : run.state === 'unknown' || run.state === 'archive_failed' ? 'text-amber' : 'text-fg-2';
  return (
    <div className={cn('relative rounded-lg bg-ink-2', live ? 'aspect-video overflow-hidden' : 'nodrag nowheel max-h-52 overflow-y-auto py-3')}>
      {live && <div className="tc-wave" style={{ ['--wave-top' as string]: run.stage === 'generating' ? '48%' : '68%' }} />}
      <div className="relative grid h-full place-items-center px-4 text-center [overflow-wrap:anywhere]">
        <div>
          <div className={cn('text-[13px]', tone)}>{summary}</div>
          {live && run.progressText && <div className="mt-1 text-[11px] text-fg-3">{run.progressText}</div>}
          {!live && details.length > 0 && (
            <details className="mt-2 select-text text-[12px] text-fg-2">
              <summary className="cursor-pointer">错误详情</summary>
              {details.map(text => <p key={text} className="mt-1 text-left">{text}</p>)}
            </details>
          )}
          {(run.state === 'unknown' || run.state === 'archive_failed') && (
            <div className="nodrag mt-2 flex items-center justify-center gap-2">
              {onRetry && run.state === 'archive_failed' && (
                <button type="button" onClick={onRetry} className="rounded-lg bg-ink-3 px-2.5 py-1 text-[12px] text-fg hover:bg-ink-4">
                  重试保存
                </button>
              )}
              {onLink && (
                <button type="button" onClick={onLink} className="rounded-lg bg-ink-3 px-2.5 py-1 text-[12px] text-fg hover:bg-ink-4">
                  关联任务
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function VersionStrip({ versions, activeId, onPick, onRemove }: { versions: Version[]; activeId: string | null; onPick: (id: string) => void; onRemove?: (id: string) => void }) {
  if (versions.length < 2) return null;
  return (
    <div className="nodrag nowheel flex gap-1.5 overflow-x-auto p-0.5">
      {versions.map((v, i) => (
        <div key={v.id} className="group/v relative shrink-0">
          <button
            type="button"
            aria-haspopup={onRemove ? 'menu' : undefined}
            aria-pressed={activeId === v.id}
            onContextMenu={(e) => {
              if (!onRemove) return;
              e.stopPropagation();
              e.preventDefault();
              useShell.getState().openContextMenu({
                x: e.clientX,
                y: e.clientY,
                items: [
                  { id: 'pick', label: '使用 V' + (i + 1), disabled: activeId === v.id, onSelect: () => onPick(v.id) },
                  { id: 'remove', label: '移除版本 V' + (i + 1), danger: true, onSelect: () => onRemove(v.id) },
                ],
              });
            }}
            onClick={() => onPick(v.id)}
            title={`V${i + 1}${onRemove ? ' · 右键管理版本' : ''}${v.seed !== undefined ? ` · 种子 ${v.seed}` : ''}`}
            className={cn(
              'relative block h-11 w-11 overflow-hidden rounded-md bg-ink-2 transition-shadow',
              v.id === activeId ? 'ring-2 ring-amber' : 'ring-1 ring-line hover:ring-line-strong',
            )}
          >
            <MediaView media={v.media} className="h-full w-full object-cover" />
            <span className="absolute bottom-0.5 right-0.5 rounded bg-black/70 px-1 text-[10px] leading-4 text-white">V{i + 1}</span>
          </button>
        </div>
      ))}
    </div>
  );
}

export function EmptyHint({ message, action }: { message: string; action?: { label: string; onClick: () => void } }) {
  return (
    <div className="flex items-center justify-between gap-2 px-0.5 text-[11px] leading-snug text-fg-3">
      <span className="min-w-0">{message}</span>
      {action && (
        <button type="button" onClick={action.onClick} className="nodrag shrink-0 rounded-md bg-ink-3 px-2 py-0.5 text-[11px] text-fg hover:bg-ink-4">
          {action.label}
        </button>
      )}
    </div>
  );
}

/** "Save a copy somewhere" for a finished result. */
export async function exportMedia(media: MediaRef): Promise<void> {
  const host = useHost.getState();
  try {
    const res = await getClient().call(RPC.mediaExport, { path: media.path, suggestedName: media.path.split(/[\\/]/).pop() ?? 'export' });
    if (res.savedAs) host.toast(`已导出到 ${res.savedAs}`, 'ok');
  } catch (e) {
    host.toast(e instanceof Error ? e.message : '导出失败', 'error');
  }
}

export async function revealMedia(media: MediaRef): Promise<void> {
  try {
    await getClient().call(RPC.mediaReveal, { path: media.path });
  } catch (e) {
    useHost.getState().toast(e instanceof Error ? e.message : '找不到文件位置', 'error');
  }
}
