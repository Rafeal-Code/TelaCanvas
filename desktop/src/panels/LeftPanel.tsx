// The floating card on the left: project library, generation history, script-to-shots.

import { useReactFlow } from '@xyflow/react';
import { FolderPlus, History, Image as ImageIcon, Film, Plus, Scissors, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { DragEvent } from 'react';
import type { LibraryEntry } from '../../core/contract';
import { RPC } from '../../core/contract';
import type { CanvasDocument } from '../../core/graph';
import type { MediaRef } from '../../core/media';
import { fileName } from '../../core/media';
import { SCRIPT_EXAMPLE, scriptToShots, totalSeconds } from '../../core/scriptShots';
import { SECOND_PRESETS } from '../../core/options';
import { getClient } from '../bridge';
import { cn } from '../lib/cn';
import { fmtSec, relTime } from '../lib/format';
import { Button, Chip, Select, Switch } from '../components/ui';
import { useGraph } from '../state/graph';
import { useHost } from '../state/host';
import { rememberRefs } from '../state/media';
import { selectRunList, useRuns } from '../state/runs';
import { useShell } from '../state/shell';
import { MediaThumb, useMedia } from '../canvas/MediaView';
import { DRAG_MEDIA, DRAG_MEDIA_LABEL } from '../canvas/types';
import { fitToNodes, fitWhenMeasured } from '../canvas/fit';
import { buildShotNodes } from '../lib/scriptToCanvas';

type CanvasAsset = { nodeId: string; media: MediaRef; label: string; starred: boolean; kind: 'image' | 'video' };
// A shared empty list, so a selector returning it stays stable while there are no folders.
const NO_ROOTS: string[] = [];
const LIBRARY_PAGE = 60;

/** Everything on the canvas that can be dragged back out as a picture or clip. */
function canvasAssets(doc: CanvasDocument): CanvasAsset[] {
  const out: CanvasAsset[] = [];
  for (const n of doc.nodes) {
    const d = n.data as { source?: MediaRef | null; versions?: Array<{ media: MediaRef }>; title: string; starred?: boolean };
    if (d.source && (d.source.kind === 'image' || d.source.kind === 'video')) out.push({ nodeId: n.id, media: d.source, label: n.data.title || fileName(d.source.path), starred: !!d.starred, kind: d.source.kind });
    for (const v of d.versions ?? []) if (d.starred && (v.media.kind === 'image' || v.media.kind === 'video')) out.push({ nodeId: n.id, media: v.media, label: `${n.data.title} · 结果`, starred: true, kind: v.media.kind });
  }
  return out;
}

/** Changes only when the set of assets changes, so the panel ignores nodes merely being moved. */
function assetsSignature(doc: CanvasDocument): string {
  return canvasAssets(doc)
    .map((a) => `${a.nodeId}:${a.media.path}:${a.starred ? 1 : 0}`)
    .join('|');
}

export function LeftPanel() {
  const open = useShell((s) => s.leftOpen);
  const tab = useShell((s) => s.leftTab);
  if (!open) return null;
  return (
    <div className="tc-panel absolute bottom-[76px] left-[84px] top-[76px] z-20 flex w-[318px] flex-col overflow-hidden rounded-2xl">
      <div className="flex items-center gap-1 border-b border-line px-3 py-2.5">
        {(
          [
            ['assets', '素材库', FolderPlus],
            ['history', '历史', History],
            ['script', '剧本', Scissors],
          ] as const
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            data-testid={`left-tab-${id}`}
            onClick={() => useShell.getState().set({ leftTab: id })}
            className={cn('flex h-8 flex-1 items-center justify-center gap-1.5 rounded-lg text-[13px] transition-colors', tab === id ? 'bg-ink-4 text-fg' : 'text-fg-2 hover:bg-ink-3 hover:text-fg')}
          >
            <Icon size={15} />
            {label}
          </button>
        ))}
        <button type="button" aria-label="收起面板" onClick={() => useShell.getState().set({ leftOpen: false })} className="grid h-7 w-7 place-items-center rounded-lg text-fg-3 hover:bg-ink-3 hover:text-fg">
          <X size={15} />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {tab === 'assets' && <AssetsPanel />}
        {tab === 'history' && <HistoryPanel />}
        {tab === 'script' && <ScriptPanel />}
      </div>
    </div>
  );
}

function startMediaDrag(e: DragEvent, media: MediaRef, label: string) {
  e.dataTransfer.setData(DRAG_MEDIA, JSON.stringify(media));
  e.dataTransfer.setData(DRAG_MEDIA_LABEL, label);
  e.dataTransfer.effectAllowed = 'copy';
}

function AssetsPanel() {
  const signature = useGraph((s) => (s.doc ? assetsSignature(s.doc) : ''));
  const roots = useHost((s) => s.settings?.libraryRoots ?? NO_ROOTS);
  const rf = useReactFlow();
  const [browse, setBrowse] = useState<{ root: string; sub: string; folders: Array<{ name: string; path: string }>; items: LibraryEntry[]; truncated: boolean; loading: boolean } | null>(null);
  const [shown, setShown] = useState(LIBRARY_PAGE);

  const onCanvas = useMemo(() => {
    const doc = useGraph.getState().doc;
    return doc ? canvasAssets(doc) : [];
  }, [signature]);

  const openFolder = async (root: string, sub = '') => {
    setShown(LIBRARY_PAGE);
    setBrowse({ root, sub, folders: [], items: [], truncated: false, loading: true });
    try {
      const res = await getClient().call(RPC.libraryList, { root, sub });
      rememberRefs(res.items.map((i) => ({ path: i.path, kind: i.kind, bytes: i.bytes })));
      setBrowse({ root, sub, folders: res.folders, items: res.items, truncated: res.truncated, loading: false });
    } catch (e) {
      useHost.getState().toast(e instanceof Error ? e.message : '读不到这个文件夹', 'error');
      setBrowse(null);
    }
  };

  const addRoot = async () => {
    try {
      const picked = await getClient().call(RPC.dialogPickFolder, { title: '选择素材文件夹（只读取，不会移动里面的文件）' });
      if (!picked.path) return;
      await useHost.getState().saveSettings({ libraryRoots: [...roots, picked.path] });
      void openFolder(picked.path);
    } catch (e) {
      useHost.getState().toast(e instanceof Error ? e.message : '没能添加文件夹', 'error');
    }
  };

  const place = (media: MediaRef) => {
    const at = rf.screenToFlowPosition({ x: window.innerWidth / 2 - 160, y: window.innerHeight / 2 - 120 });
    const g = useGraph.getState();
    const created = g.addNode(media.kind === 'video' ? 'video' : 'image', at, { source: media } as never);
    if (created) g.setSelected(created.id);
  };

  return (
    <div className="flex flex-col gap-4 p-3">
      <div className="flex flex-wrap items-center gap-1.5">
        <Button size="xs" icon={<FolderPlus size={14} />} onClick={() => void addRoot()}>
          添加文件夹
        </Button>
        {roots.map((r) => (
          <Chip key={r} active={browse?.root === r} onClick={() => void openFolder(r)} title={r} className="max-w-[150px]">
            <span className="truncate">{fileName(r)}</span>
            <span
              role="button"
              tabIndex={0}
              className="ml-1 text-fg-3 hover:text-danger"
              onClick={(e) => {
                e.stopPropagation();
                void useHost.getState().saveSettings({ libraryRoots: roots.filter((x) => x !== r) });
                if (browse?.root === r) setBrowse(null);
              }}
            >
              ×
            </span>
          </Chip>
        ))}
      </div>
      <p className="text-[12px] leading-relaxed text-fg-3">素材直接读原文件，不会复制或移动。拖到画布上，或点一下放到画布中间。</p>

      {browse && (
        <section>
          <div className="mb-2 flex items-center gap-1 text-[12px] text-fg-2">
            <button type="button" className="hover:text-fg" onClick={() => void openFolder(browse.root)}>
              {fileName(browse.root)}
            </button>
            {browse.sub &&
              browse.sub.split(/[\\/]/).filter(Boolean).map((part, i, arr) => (
                <span key={i} className="flex items-center gap-1">
                  /
                  <button type="button" className="hover:text-fg" onClick={() => void openFolder(browse.root, arr.slice(0, i + 1).join('/'))}>
                    {part}
                  </button>
                </span>
              ))}
            {browse.loading && <span className="text-fg-3">读取中…</span>}
          </div>
          {browse.folders.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-1">
              {browse.folders.map((f) => (
                <Chip key={f.path} onClick={() => void openFolder(browse.root, f.path.slice(browse.root.length).replace(/^[\\/]+/, ''))}>
                  {f.name}
                </Chip>
              ))}
            </div>
          )}
          {browse.items.length === 0 && !browse.loading ? (
            <div className="rounded-xl border border-dashed border-line-strong px-3 py-6 text-center text-[12px] text-fg-3">这个文件夹里没有图片或视频</div>
          ) : (
            <div className="grid grid-cols-3 gap-1.5">
              {/* A page at a time: each tile asks the host for a small preview, and those are made one by one. */}
              {browse.items.slice(0, shown).map((item) => (
                <LibraryCell key={item.path} media={{ path: item.path, kind: item.kind, bytes: item.bytes }} label={fileName(item.path)} onPlace={place} />
              ))}
            </div>
          )}
          {browse.items.length > shown && (
            <Button size="xs" variant="ghost" className="mt-2 w-full" onClick={() => setShown((n) => n + LIBRARY_PAGE)}>
              再显示 {Math.min(LIBRARY_PAGE, browse.items.length - shown)} 个（还有 {browse.items.length - shown} 个）
            </Button>
          )}
          {browse.truncated && <div className="mt-2 text-[11px] text-fg-3">文件太多，只列出前面一部分。可以进子文件夹再看。</div>}
        </section>
      )}

      <section>
        <h3 className="mb-2 text-[12px] font-medium text-fg-2">画布上的素材{onCanvas.length ? ` · ${onCanvas.length}` : ''}</h3>
        {onCanvas.length === 0 ? (
          <div className="rounded-xl border border-dashed border-line-strong px-3 py-5 text-center text-[12px] leading-relaxed text-fg-3">
            还没有素材。
            <br />
            点左侧工具栏最上面的上传按钮，或者把文件夹里的图拖到画布上。
          </div>
        ) : (
          <div className="grid grid-cols-3 gap-1.5">
            {onCanvas.map((item) => (
              <LibraryCell
                key={`${item.nodeId}-${item.media.path}`}
                media={item.media}
                label={item.label}
                starred={item.starred}
                onPlace={place}
                onLocate={() => {
                  useGraph.getState().setSelected(item.nodeId);
                  void fitToNodes(rf, [item.nodeId]);
                }}
              />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function LibraryCell({ media, label, starred, onPlace, onLocate }: { media: MediaRef; label: string; starred?: boolean; onPlace: (m: MediaRef) => void; onLocate?: () => void }) {
  const { poster, src } = useMedia(media);
  const url = poster || (media.kind === 'image' ? src : '');
  return (
    <button
      type="button"
      draggable
      onDragStart={(e) => startMediaDrag(e, media, label)}
      onClick={() => (onLocate ? onLocate() : onPlace(media))}
      onDoubleClick={() => onPlace(media)}
      title={`${label}\n单击${onLocate ? '在画布上定位' : '放到画布'}，双击拖拽都可以放到画布`}
      className="group/cell relative flex flex-col gap-1 rounded-lg p-1 text-left hover:bg-ink-2"
    >
      <span className="relative grid aspect-square place-items-center overflow-hidden rounded-md bg-ink-3">
        {url ? <img src={url} alt="" loading="lazy" className="h-full w-full object-cover" draggable={false} /> : media.kind === 'video' ? <Film size={18} className="text-fg-3" /> : <ImageIcon size={18} className="text-fg-3" />}
        {media.kind === 'video' && (
          <span className="absolute bottom-1 right-1 rounded bg-black/60 p-0.5 text-fg">
            <Film size={11} />
          </span>
        )}
        {starred && <span className="absolute left-1 top-1 rounded bg-black/60 p-0.5 text-amber">★</span>}
      </span>
      <span className="truncate text-[11px] text-fg-2">{label}</span>
    </button>
  );
}

function HistoryPanel() {
  const list = useRuns(selectRunList);
  const rf = useReactFlow();
  return (
    <div className="flex flex-col gap-1 p-2">
      {list.length === 0 && (
        <div className="m-1 rounded-xl border border-dashed border-line-strong px-3 py-8 text-center text-[12px] leading-relaxed text-fg-3">
          还没有生成记录。
          <br />
          在节点里点白色箭头开始生成，这里会按时间记下来。
        </div>
      )}
      {list.map((r) => (
        <HistoryRow key={r.id} runId={r.id} onLocate={() => void fitToNodes(rf, [r.nodeId])} />
      ))}
    </div>
  );
}

function HistoryRow({ runId, onLocate }: { runId: string; onLocate: () => void }) {
  const run = useRuns((s) => s.runs[runId]);
  if (!run) return null;
  const tone = run.state === 'failed' ? 'text-danger' : run.state === 'unknown' || run.state === 'archive_failed' ? 'text-amber' : run.state === 'done' ? 'text-ok' : 'text-fg-2';
  return (
    <button
      type="button"
      onClick={() => {
        useGraph.getState().setSelected(run.nodeId);
        onLocate();
      }}
      className="flex items-start gap-2.5 rounded-xl p-2 text-left hover:bg-ink-2"
    >
      <span className="mt-0.5 grid h-10 w-14 shrink-0 place-items-center overflow-hidden rounded-md bg-ink-3">
        {run.versions[0] ? <MediaThumb media={run.versions[0].media} className="h-full w-full object-cover" /> : <span className={cn('text-[13px]', tone)}>●</span>}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] text-fg">{run.title}</span>
        <span className={cn('block text-[11px]', tone)}>
          {run.message}
          {run.state === 'done' && run.elapsedSec ? ` · ${fmtSec(run.elapsedSec)}` : ''}
        </span>
        {run.plan.prompt ? <span className="mt-0.5 line-clamp-2 block text-[11px] leading-snug text-fg-3">{run.plan.prompt}</span> : null}
      </span>
      <span className="shrink-0 text-[11px] text-fg-3">{relTime(run.createdAt)}</span>
    </button>
  );
}

function ScriptPanel() {
  const [text, setText] = useState('');
  const [seconds, setSeconds] = useState(5);
  const [chain, setChain] = useState(true);
  const rf = useReactFlow();
  const shots = useMemo(() => scriptToShots(text, seconds), [text, seconds]);
  const busy = useHost((s) => s.projectDir === null);

  const place = () => {
    if (!shots.length) return;
    const g = useGraph.getState();
    const doc = g.doc;
    if (!doc) return;
    const centre = rf.screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 });
    // The new shots go below everything already on the canvas, at the leftmost node's edge,
    // so they never land on top of earlier work. Sizes are the real ones when known.
    const bottom = Math.max(centre.y, ...doc.nodes.map((n) => n.position.y + (rf.getInternalNode(n.id)?.measured.height ?? 620)));
    const left = doc.nodes.length ? Math.min(...doc.nodes.map((n) => n.position.x)) : centre.x;
    const built = buildShotNodes(shots, { x: left, y: bottom + 120 }, chain);
    g.addNodes(built.nodes, built.edges);
    fitWhenMeasured(rf, undefined, { duration: 400, maxZoom: 0.8 });
    if (built.nodes[0]) g.setSelected(built.nodes[0].id);
    useHost.getState().toast(`放上了 ${shots.length} 个镜头节点，写好提示词后逐个生成`, 'ok');
  };

  return (
    <div className="flex flex-col gap-3 p-3">
      <p className="text-[12px] leading-relaxed text-fg-3">一行一个镜头。写明画面、动作和台词；括号里写 (3秒) 可以单独定时长。放上去以后每个镜头是一个视频节点。</p>
      <textarea
        value={text}
        spellCheck={false}
        data-testid="script-input"
        onChange={(e) => setText(e.target.value)}
        placeholder={'第1场 夜港栈桥 · 外 · 夜\n1. 远景，雨后的栈桥亮着暖黄路灯，镜头缓缓推进。\n2. 中景，少女提灯走来，停下抬头看灯塔。（3秒）'}
        className="h-56 w-full resize-none rounded-xl bg-ink-2 p-3 text-[13px] leading-relaxed text-fg placeholder:text-fg-3 focus:outline-none focus:ring-1 focus:ring-line-strong"
      />
      <div className="flex items-center justify-between text-[12px] text-fg-2">
        <span data-testid="script-summary">
          {shots.length ? `识别到 ${shots.length} 个镜头 · 共 ${totalSeconds(shots).toFixed(1).replace(/\.0$/, '')} 秒` : '还没有识别到镜头'}
        </span>
        <button type="button" className="text-fg-3 hover:text-fg" onClick={() => setText(SCRIPT_EXAMPLE)}>
          填入示例
        </button>
      </div>
      <label className="flex items-center justify-between text-[13px] text-fg-2">
        默认每镜时长
        <Select
          ariaLabel="默认每镜时长"
          value={seconds}
          options={SECOND_PRESETS.map((s) => ({ value: s, label: `${s} 秒` }))}
          onChange={(v) => setSeconds(Number(v))}
        />
      </label>
      <label className="flex items-center justify-between gap-3 text-[13px] text-fg-2">
        <span>
          首尾相接
          <span className="block text-[11px] text-fg-3">每镜之间自动加一个「抽尾帧」节点，下一镜从上一镜的最后一帧开始</span>
        </span>
        <Switch checked={chain} onChange={setChain} label="首尾相接" />
      </label>
      <Button variant="primary" icon={<Plus size={15} />} disabled={!shots.length || busy} onClick={place} className="w-full">
        {shots.length ? `把 ${shots.length} 个镜头放到画布` : '放到画布（先写几个镜头）'}
      </Button>
    </div>
  );
}
