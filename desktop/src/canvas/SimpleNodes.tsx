// Source nodes (a picture or a clip on the canvas) and the text node.

import { Image as ImageIcon, Film } from 'lucide-react';
import { useCallback, useEffect, useRef } from 'react';
import type { ReactFlowInstance } from '@xyflow/react';
import { createNode, type CanvasNode } from '../../core/graph';
import type { ImageData, TextData, VideoData } from '../../core/graph';
import type { MediaRef } from '../../core/media';
import { fileName } from '../../core/media';
import { RPC } from '../../core/contract';
import { getClient } from '../bridge';
import { cn } from '../lib/cn';
import { OutHandle } from './handles';
import { MediaView, useMedia } from './MediaView';
import { NodeLabel, LinkCallout, useLinkClass } from './NodeParts';
import { fitWhenMeasured } from './fit';
import { mediaBox, mediaNodeSize, PLACE_GAP } from './place';
import { useGraph } from '../state/graph';
import { useHost } from '../state/host';
import { rememberRefs, ensurePoster } from '../state/media';
import { useShell } from '../state/shell';
import { nodeData } from './types';
import type { FlowNodeProps } from './types';

/** Ask the host for files (native picker) and turn them into linked references. */
export async function pickMedia(kinds: Array<'image' | 'video' | 'audio'>, multiple = false): Promise<MediaRef[]> {
  const host = useHost.getState();
  try {
    const picked = await getClient().call(RPC.dialogPickFiles, { kinds, multiple });
    if (!picked.paths.length) return [];
    const res = await getClient().call(RPC.mediaImport, { paths: picked.paths });
    rememberRefs(res.items);
    const missing = res.items.filter((i) => i.missing);
    if (missing.length) host.toast(`有 ${missing.length} 个文件找不到`, 'error');
    return res.items.filter((i) => !i.missing);
  } catch (e) {
    host.toast(e instanceof Error ? e.message : '选择文件失败', 'error');
    return [];
  }
}

/** One import is one undo step. Lay out rows using the actual image proportions. */
export function placeMedia(items: MediaRef[], at: { x: number; y: number }, rf: ReactFlowInstance): void {
  const g = useGraph.getState();
  if (!items.length || !g.doc) return;
  const columns = Math.ceil(Math.sqrt(items.length));
  let x = at.x, y = at.y, rowHeight = 0;
  const nodes = items.map((m, i) => {
    if (i && i % columns === 0) {
      y += rowHeight + PLACE_GAP;
      x = at.x;
      rowHeight = 0;
    }
    ensurePoster(m.path, m);
    const node = createNode(m.kind === 'video' ? 'video' : 'image', { x, y });
    const size = mediaNodeSize(m);
    rowHeight = Math.max(rowHeight, size.h);
    x += size.w + PLACE_GAP;
    return { ...node, data: { ...node.data, source: m, title: fileName(m.path).replace(/\.[a-z0-9]+$/i, '') } } as CanvasNode;
  });
  g.addNodes(nodes);
  const ids = nodes.map(n => n.id);
  g.setSelectedIds(ids);
  g.setSelectedEdgeIds([]);
  if (nodes.length > 1) fitWhenMeasured(rf, ids);
}

function MediaSourceNode({ id, data, selected }: FlowNodeProps) {
  const source = nodeData(data, data.type as 'image' | 'video') as ImageData | VideoData;
  const kind = source.type === 'image' ? 'image' : 'video';
  const media = source.source;
  const { ref } = useMedia(media);
  const missing = ref?.missing ?? media?.missing;
  const set = useShell((s) => s.set);

  const choose = useCallback(async () => {
    const items = await pickMedia([kind]);
    if (!items.length) return;
    const patch: Record<string, unknown> = { source: items[0] };
    if (!source.title.trim()) patch.title = fileName(items[0].path).replace(/\.[a-z]+$/i, '');
    useGraph.getState().updateNodeData(id, patch as never);
  }, [kind, id, source.title]);

  // The stored shape decides the box: landscape is capped by width, portrait by height, both sides pinned.
  const w = media?.width ?? ref?.width;
  const h = media?.height ?? ref?.height;
  const box = mediaBox(w, h);

  const linkClass = useLinkClass(id);
  return (
    <div className={cn('tc-node tc-selectable rounded-[14px] bg-ink-1 p-2.5 shadow-panel', selected && 'tc-selected', linkClass)}>
      <NodeLabel id={id} type={source.type} title={source.title} />
      <div className="relative" style={box}>
        {media ? (
          <div className="group/m relative h-full w-full overflow-hidden rounded-lg bg-ink-2 ring-1 ring-line">
            <MediaView media={media} className="!object-cover" onClick={() => !missing && set({ preview: media })} />
            {missing && <div className="absolute inset-0 grid place-items-center bg-black/70 text-[12px] text-white">文件找不到</div>}
            {kind === 'video' && !missing && (
              <>
                <div className="pointer-events-none absolute inset-0 grid place-items-center">
                  <span className="grid h-11 w-11 place-items-center rounded-full bg-black/55 text-white backdrop-blur-sm">
                    <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden>
                      <path d="M5 3.2v9.6l8-4.8z" />
                    </svg>
                  </span>
                </div>
                {media.durationSec ? <span className="absolute bottom-1.5 right-1.5 rounded bg-black/65 px-1.5 text-[11px] leading-[18px] text-white">{Math.round(media.durationSec)}s</span> : null}
              </>
            )}
            <button
              type="button"
              onClick={choose}
              className="nodrag absolute bottom-2 left-1/2 h-6 -translate-x-1/2 rounded-md bg-black/75 px-2.5 text-[12px] text-white opacity-0 transition-opacity hover:bg-black group-hover/m:opacity-100 [.tc-selected_&]:opacity-100"
            >
              替换
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={choose}
            className="grid h-full w-full place-items-center rounded-lg border border-dashed border-line-strong bg-ink-2/50 text-fg-3 transition-colors hover:border-amber/60 hover:text-fg-2"
          >
            <span className="flex flex-col items-center gap-1.5 text-[12px]">
              {kind === 'video' ? <Film size={22} strokeWidth={1.5} /> : <ImageIcon size={22} strokeWidth={1.5} />}
              点击选择{kind === 'video' ? '视频' : '图片'}
            </span>
          </button>
        )}
        <OutHandle />
      </div>
      {(w || media?.durationSec) && (
        <div className="mt-1.5 flex items-center justify-between px-0.5 text-[10px] text-fg-3">
          <span>{kind === 'video' ? '视频素材' : '图片素材'}</span>
          <span className="tabular-nums">{w && h ? `${w}×${h}` : ''}{media?.durationSec ? ` · ${media.durationSec.toFixed(1)}s` : ''}</span>
        </div>
      )}
      <LinkCallout id={id} type={source.type} />
    </div>
  );
}

function TextNode({ id, data, selected }: FlowNodeProps) {
  const d = nodeData(data, 'text') as TextData;
  const ref = useRef<HTMLTextAreaElement>(null);
  const linkClass = useLinkClass(id);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(420, Math.max(96, el.scrollHeight))}px`;
  }, [d.text]);
  return (
    <div className={cn('tc-node tc-selectable w-[250px] rounded-[14px] bg-ink-1 p-3 shadow-panel', selected && 'tc-selected', linkClass)}>
      <NodeLabel id={id} type="text" title={d.title} />
      <textarea
        ref={ref}
        onFocus={(e) => {
          // Pointer selection waits for click so the viewport cannot pan between down and up.
          if (!e.currentTarget.matches(':active')) useGraph.getState().setSelected(id);
        }}
        onClick={(e) => { e.stopPropagation(); useGraph.getState().setSelected(id); }}
        value={d.text}
        spellCheck={false}
        placeholder="写一段提示词或台词，连到别的节点…"
        onChange={(e) => useGraph.getState().updateNodeData(id, { text: e.target.value }, { group: `text:${id}` })}
        onKeyDown={(e) => e.stopPropagation()}
        className="nodrag nowheel block w-full resize-none bg-transparent text-[13px] leading-relaxed text-fg placeholder:text-fg-3 focus:outline-none"
      />
      <OutHandle style={{ top: '50%' }} />
      <LinkCallout id={id} type="text" />
    </div>
  );
}

export { MediaSourceNode, TextNode };
