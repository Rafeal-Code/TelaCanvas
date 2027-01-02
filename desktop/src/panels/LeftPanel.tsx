// The floating card on the left: project library, generation history, script-to-shots.

import { useReactFlow } from '@xyflow/react';
import { pickMedia, placeMedia } from '../canvas/SimpleNodes';
import { mediaNodeSize, spotBeside } from '../canvas/place';
import { saveFavorites, toggleFavorite } from '../state/favorites';
import {
  Star,
  LocateFixed,
  Folder,
  LayoutGrid,
  Grid3X3,
  RefreshCw,
  Search,
  FolderPlus,
  History,
  Image as ImageIcon,
  Film,
  Plus,
  Scissors,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { DragEvent } from 'react';
import type { LibraryEntry, RunRecord } from '../../core/contract';
import { RPC } from '../../core/contract';
import type { CanvasDocument } from '../../core/graph';
import type { MediaRef } from '../../core/media';
import { fileName, mediaKindFromPath } from '../../core/media';
import { SCRIPT_EXAMPLE, scriptToShots, totalSeconds } from '../../core/scriptShots';
import { SECOND_PRESETS } from '../../core/options';
import { getClient } from '../bridge';
import { cn } from '../lib/cn';
import { fmtSec, relTime, runSummary } from '../lib/format';
import { Button, Select, Switch } from '../components/ui';
import { useGraph } from '../state/graph';
import { useHost } from '../state/host';
import { rememberRefs } from '../state/media';
import { selectRunList, useRuns } from '../state/runs';
import { deleteHistoryAsset, keepAsset, readDeferredAssets, unkeepAsset, writeDeferredAssets } from '../state/historyAssets';
import { useShell } from '../state/shell';
import { MediaThumb, SafeImg, useMedia } from '../canvas/MediaView';
import { DRAG_MEDIA, DRAG_MEDIA_LABEL } from '../canvas/types';
import { visibleArea, fitToNodes, fitWhenMeasured } from '../canvas/fit';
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
    if (d.source && (d.source.kind === 'image' || d.source.kind === 'video'))
      out.push({ nodeId: n.id, media: d.source, label: n.data.title || fileName(d.source.path), starred: !!d.starred, kind: d.source.kind });
    for (const [i, v] of (d.versions ?? []).entries())
      if (v.media.kind === 'image' || v.media.kind === 'video')
        out.push({ nodeId: n.id, media: v.media, label: `${n.data.title} · 结果 ${i + 1}`, starred: !!d.starred, kind: v.media.kind });
  }
  return out;
}

/** Changes only when the set of assets changes, so the panel ignores nodes merely being moved. */
function assetsSignature(doc: CanvasDocument): string {
  return canvasAssets(doc)
    .map((a) => `${a.nodeId}:${a.media.path}:${a.label}:${a.starred ? 1 : 0}`)
    .join('|');
}

export function LeftPanel() {
  const project = useHost((s) => s.projectDir);
  const open = useShell((s) => s.leftOpen);
  const tab = useShell((s) => s.leftTab);
  const [text, setText] = useState('');
  const [seconds, setSeconds] = useState(5);
  const [chain, setChain] = useState(true);
  if (!open) return null;
  return (
    <div
      data-tab={tab}
      className="tc-library tc-panel absolute bottom-[76px] left-[84px] top-[76px] z-20 flex w-[318px] flex-col overflow-hidden rounded-2xl"
    >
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
            className={cn(
              'flex h-8 flex-1 items-center justify-center gap-1.5 rounded-lg text-[13px] transition-colors',
              tab === id ? 'bg-ink-4 text-fg' : 'text-fg-2 hover:bg-ink-3 hover:text-fg',
            )}
          >
            <Icon size={15} />
            {label}
          </button>
        ))}
        <button
          type="button"
          aria-label="收起面板"
          onClick={() => useShell.getState().set({ leftOpen: false })}
          className="grid h-7 w-7 place-items-center rounded-lg text-fg-3 hover:bg-ink-3 hover:text-fg"
        >
          <X size={15} />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {tab === 'assets' && <AssetsPanel key={project} />}
        {tab === 'history' && <HistoryPanel />}
        {tab === 'script' && <ScriptPanel {...{ text, setText, seconds, setSeconds, chain, setChain }} />}
      </div>
    </div>
  );
}

function startMediaDrag(e: DragEvent, media: MediaRef, label: string) {
  e.dataTransfer.setData(DRAG_MEDIA, JSON.stringify(media));
  e.dataTransfer.setData(DRAG_MEDIA_LABEL, label);
  e.dataTransfer.effectAllowed = 'copy';
}

const groups = ['未分类', '角色', '场景', '道具', '其他'];
type Tile = { media: MediaRef; label: string; nodeId?: string; group?: string; starred?: boolean };
function AssetsPanel() {
  const signature = useGraph((s) => (s.doc ? assetsSignature(s.doc) : ''));
  const roots = useHost((s) => s.settings?.libraryRoots ?? NO_ROOTS);
  const favorites = useHost((s) => s.settings?.favorites);
  const saved = useMemo(() => new Map(favorites?.map((f) => [f.path, f])), [favorites]);
  const rf = useReactFlow();
  const [browse, setBrowse] = useState<{
    root: string;
    sub: string;
    folders: { name: string; path: string }[];
    items: LibraryEntry[];
    truncated: boolean;
    loading: boolean;
  } | null>(null);
  const [shown, setShown] = useState(LIBRARY_PAGE);
  const [source, setSource] = useState('当前画布');
  const [group, setGroup] = useState('全部分类');
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState('全部');
  const [dense, setDense] = useState(false);
  const request = useRef(0);
  const onCanvas = useMemo(() => {
    const doc = useGraph.getState().doc;
    return doc ? canvasAssets(doc).reverse() : [];
  }, [signature]);
  const library = useMemo(() => {
    const map = new Map<string, Tile>();
    for (const f of [...saved.values()].reverse()) {
      const linked = onCanvas.find((a) => a.media.path === f.path);
      map.set(f.path, { ...f, media: linked?.media ?? { path: f.path, kind: mediaKindFromPath(f.path) ?? 'image' }, nodeId: linked?.nodeId });
    }
    for (const a of onCanvas) if (a.starred && !map.has(a.media.path)) map.set(a.media.path, { ...a, group: '未分类' });
    return [...map.values()];
  }, [saved, onCanvas]);
  const changeSource = (next: string) => {
    setSource(next);
    setQuery('');
    setKind('全部');
    setGroup('全部分类');
    setShown(LIBRARY_PAGE);
  };
  const openFolder = async (root: string, sub = '') => {
    const token = ++request.current;
    changeSource('本地文件夹');
    setBrowse({ root, sub, folders: [], items: [], truncated: false, loading: true });
    try {
      const res = await getClient().call(RPC.libraryList, { root, sub });
      if (token !== request.current) return;
      rememberRefs(res.items);
      setBrowse({ ...res, root, sub, loading: false });
    } catch (e) {
      if (token !== request.current) return;
      setBrowse(null);
      useHost.getState().toast(e instanceof Error ? e.message : '无法读取文件夹', 'error');
    }
  };
  const addRoot = async () => {
    try {
      const { path } = await getClient().call(RPC.dialogPickFolder, { title: '选择素材文件夹' });
      if (!path) return;
      await useHost.getState().saveSettings({ libraryRoots: [...new Set([...roots, path])] });
      void openFolder(path);
    } catch (e) {
      useHost.getState().toast(e instanceof Error ? e.message : '无法添加文件夹', 'error');
    }
  };
  const importFiles = async () => {
    const items = await pickMedia(['image', 'video'], true);
    if (!items.length) return;
    await saveFavorites(items, group === '全部分类' ? '未分类' : group);
    changeSource('我的收藏');
  };
  const place = (media: MediaRef) => {
    if (innerWidth < 880) useShell.getState().set({ leftOpen: false });
    const view = visibleArea(rf);
    if (!view) return;
    const size = mediaNodeSize(media);
    const occupied = rf.getNodes().map((n) => ({ ...n.position, w: n.measured?.width ?? 400, h: n.measured?.height ?? 360 }));
    let at = { x: view.x + (view.w - size.w) / 2, y: view.y + (view.h - size.h) / 2 };
    const hit = occupied.find((n) => at.x < n.x + n.w && at.x + size.w > n.x && at.y < n.y + n.h && at.y + size.h > n.y);
    if (hit) at = spotBeside(hit, size, occupied, view);
    placeMedia([media], at, rf);
  };
  const locate = (id: string) => {
    if (innerWidth < 880) useShell.getState().set({ leftOpen: false });
    useGraph.getState().setSelected(id);
    void fitToNodes(rf, [id]);
  };
  const local = source === '本地文件夹';
  const mine = source === '我的收藏';
  const files = useMemo(() => (browse?.items ?? []).filter((m) => m.kind !== 'audio').map((media) => ({ media, label: media.name })), [browse]);
  const tiles: Tile[] = local ? files : mine ? library : onCanvas;
  const match = (s: string) => s.toLowerCase().includes(query.trim().toLowerCase());
  const filtered = tiles.filter(
    (t) =>
      (kind === '全部' || t.media.kind === (kind === '图片' ? 'image' : 'video')) &&
      (!mine || group === '全部分类' || group === t.group) &&
      match(t.label + ' ' + fileName(t.media.path)),
  );
  const folders = local ? (browse?.folders.filter((f) => match(f.name)) ?? []) : [];
  const parts = browse?.sub.split(/[\\/]/).filter(Boolean) ?? [];
  return (
    <div className="flex h-full min-h-0 flex-col text-[12px]">
      <div className="grid gap-2.5 px-3 pb-2 pt-3">
        <div className="flex items-center gap-4">
          {['当前画布', '我的收藏', '本地文件夹'].map((s) => (
            <button
              key={s}
              aria-pressed={s === source}
              className={cn('border-b-2 pb-1.5', s === source ? 'border-fg font-medium text-fg' : 'border-transparent text-fg-3 hover:text-fg')}
              onClick={() => changeSource(s)}
            >
              {s}
            </button>
          ))}
        </div>
        <div className="flex gap-1.5">
          <div className="relative min-w-0 flex-1">
            <Search className="absolute left-2.5 top-2 text-fg-3" size={15} />
            <input
              type="search"
              placeholder="搜索素材名称"
              value={query}
              onChange={(e) => {
                setShown(LIBRARY_PAGE);
                setQuery(e.target.value);
              }}
              className="h-8 w-full rounded-lg bg-ink-3 pl-8 pr-2 outline-none focus:ring-1 focus:ring-fg-3"
            />
          </div>
          <Button onClick={() => void (local ? addRoot() : importFiles())} icon={local ? <FolderPlus size={14} /> : <Plus size={14} />}>
            {local ? '添加文件夹' : '导入收藏'}
          </Button>
        </div>
        {local && browse && roots.length > 0 && (
          <div className="flex items-center gap-1">
            <select
              className="h-8 min-w-0 flex-1 truncate rounded-lg bg-ink-3 px-2"
              value={browse?.root ?? ''}
              onChange={(e) => void openFolder(e.target.value)}
              aria-label="选择素材文件夹"
            >
              <option value="" disabled>
                选择文件夹
              </option>
              {roots.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
            {browse && (
              <button className="p-2 text-fg-2 hover:text-fg" title="刷新文件夹" onClick={() => void openFolder(browse.root, browse.sub)}>
                <RefreshCw size={15} />
              </button>
            )}
          </div>
        )}
        {local && browse && parts.length > 0 && (
          <div className="flex items-center gap-2">
            <button className="shrink-0 text-fg-2 hover:text-fg" onClick={() => void openFolder(browse.root, parts.slice(0, -1).join('/'))}>
              ← 上一级
            </button>
            <span className="truncate text-fg-3" title={browse.sub}>
              {parts.join(' / ')}
            </span>
          </div>
        )}
        <div className="flex items-center gap-1">
          {['全部', '图片', '视频'].map((k) => (
            <Button
              key={k}
              size="xs"
              variant={kind === k ? 'default' : 'ghost'}
              onClick={() => {
                setKind(k);
                setShown(LIBRARY_PAGE);
              }}
            >
              {k}
            </Button>
          ))}
          {mine && (
            <Select
              ariaLabel="收藏分类"
              value={group}
              options={['全部分类', ...groups].map((value) => ({ value, label: value }))}
              onChange={setGroup}
            />
          )}
          <button className="ml-auto rounded p-1.5 text-fg-2 hover:bg-ink-3" title={dense ? '大图显示' : '紧凑显示'} onClick={() => setDense(!dense)}>
            {dense ? <LayoutGrid size={15} /> : <Grid3X3 size={15} />}
          </button>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3" key={[source, query, kind, group, browse?.sub].join(':')}>
        {local &&
          !browse &&
          roots.map((root) => (
            <button
              key={root}
              className="mb-1 flex w-full items-center gap-2 rounded-lg bg-ink-2 p-3 hover:bg-ink-3"
              onClick={() => void openFolder(root)}
            >
              <Folder size={16} />
              <span className="truncate">{root}</span>
            </button>
          ))}
        <div className={cn('grid gap-2', dense ? 'grid-cols-3' : 'grid-cols-2')}>
          {browse &&
            folders.map((f) => (
              <button
                key={f.path}
                title={f.name}
                className="flex items-center gap-2 rounded-lg bg-ink-2 p-2.5 hover:bg-ink-3"
                onClick={() => void openFolder(browse.root, f.path.slice(browse.root.length).replace(/^[\\/]+/, ''))}
              >
                <Folder size={17} className="shrink-0 text-amber" />
                <span className="truncate">{f.name}</span>
              </button>
            ))}
          {filtered.slice(0, shown).map((t) => (
            <LibraryCell
              key={(t.nodeId ?? '') + t.media.path + t.label}
              item={t}
              favorite={saved.has(t.media.path)}
              mine={mine}
              place={place}
              locate={locate}
            />
          ))}
        </div>
        {!filtered.length && !folders.length && !(local && !browse && roots.length > 0) && (
          <div className="grid justify-items-center gap-3 px-4 py-12 text-center leading-5 text-fg-3">
            <ImageIcon size={28} />
            {local && browse?.loading
              ? '读取中…'
              : query || kind !== '全部' || group !== '全部分类'
                ? '没有匹配的素材'
                : local
                  ? browse
                    ? '当前文件夹没有图片或视频'
                    : '添加文件夹，直接浏览本地图片和视频'
                  : mine
                    ? '点击素材上的星标，收藏后可跨画布使用'
                    : '上传图片、视频或生成作品后，会显示在这里。'}
            {!tiles.length && !local && <Button onClick={() => changeSource('本地文件夹')}>浏览本地文件夹</Button>}
          </div>
        )}
        {filtered.length > shown && (
          <Button variant="ghost" className="mt-2 w-full" onClick={() => setShown(shown + LIBRARY_PAGE)}>
            加载更多 · 剩余 {filtered.length - shown} 项
          </Button>
        )}
        {local && browse?.truncated && <p>只显示了部分文件，请进入子文件夹查看。</p>}
      </div>
      <div className="border-t border-line px-3 py-2.5 text-fg-3">
        {filtered.length} 项　{mine ? '跨画布引用原文件，请勿移动或删除' : '点击预览 · 拖到画布或节点上使用'}
      </div>
    </div>
  );
}

function LibraryCell({
  item,
  favorite,
  mine,
  place,
  locate,
}: {
  item: Tile;
  favorite: boolean;
  mine: boolean;
  place: (m: MediaRef) => void;
  locate: (id: string) => void;
}) {
  const { media, label, nodeId } = item;
  const tile = useRef<HTMLElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: '120px' },
    );
    if (tile.current) observer.observe(tile.current);
    return () => observer.disconnect();
  }, []);
  const { poster, src, ref } = useMedia(visible ? media : null);
  const current = ref ?? media;
  const missing = !!current.missing;
  const legacy = item.starred;
  const star = () => {
    if (legacy && nodeId) useGraph.getState().updateNodeData(nodeId, { starred: false } as never);
    if (!legacy || favorite) void toggleFavorite(media, label);
  };
  return (
    <article ref={tile} className="group relative min-w-0 overflow-hidden rounded-xl border border-line bg-ink-2 hover:border-line-strong">
      <button
        className="relative grid aspect-[4/3] w-full cursor-grab place-items-center overflow-hidden bg-inset active:cursor-grabbing"
        title={label + '\n' + media.path}
        disabled={missing}
        draggable={!missing}
        onDragStart={(e) => startMediaDrag(e, current, label)}
        onClick={() => useShell.getState().set({ preview: current })}
      >
        {missing ? (
          <span className="text-fg-3">文件不可用</span>
        ) : poster || src ? (
          <SafeImg
            poster={poster}
            src={src}
            path={media.path}
            kind={media.kind}
            alt={label}
            className="absolute inset-0 h-full w-full object-contain"
            fallback={
              <span className="grid h-full w-full place-items-center text-fg-3">
                {media.kind === 'video' ? <Film size={20} /> : <ImageIcon size={20} />}
              </span>
            }
          />
        ) : media.kind === 'video' ? (
          <Film size={20} />
        ) : (
          <ImageIcon size={20} />
        )}
        {media.kind === 'video' && !missing && (
          <span className="absolute bottom-1.5 left-1.5 flex items-center gap-1 rounded bg-black/70 px-1.5 py-0.5 text-[10px] text-white">
            <Film size={11} />
            {current.durationSec ? fmtSec(current.durationSec) : '视频'}
          </span>
        )}
      </button>
      <button className="tc-tile-tool right-1.5" title={favorite || legacy ? '取消收藏' : '收藏到素材库'} onClick={star}>
        <Star size={14} className={favorite || legacy ? 'fill-amber text-amber' : ''} />
      </button>
      {nodeId && (
        <button
          className="tc-tile-tool left-1.5 opacity-0 focus:opacity-100 group-hover:opacity-100"
          title="定位原节点"
          onClick={() => locate(nodeId)}
        >
          <LocateFixed size={14} />
        </button>
      )}
      <div className="flex items-center gap-1 py-1 pl-2 pr-1">
        <span className="min-w-0 flex-1 truncate text-fg-2" title={label}>
          {label}
        </span>
        <button
          title="添加到画布"
          disabled={missing}
          className="rounded-md bg-ink-4 p-1 hover:bg-fg hover:text-ink-1 disabled:opacity-40"
          onClick={() => place(current)}
        >
          <Plus size={15} />
        </button>
      </div>
      {mine && (
        <select
          aria-label="设置素材分类"
          className="w-full bg-ink-2 px-1 pb-1.5 text-xs text-fg-3"
          value={item.group}
          onChange={(e) => void saveFavorites([media], e.target.value, false, label)}
        >
          {groups.map((g) => (
            <option key={g}>{g}</option>
          ))}
        </select>
      )}
    </article>
  );
}

function HistoryPanel() {
  const list = useRuns(selectRunList);
  const rf = useReactFlow();
  const [deferred, setDeferred] = useState<Set<string>>(() => readDeferredAssets());
  const setAssetDeferred = (key: string, value: boolean) => {
    setDeferred((prev) => {
      const next = new Set(prev);
      if (value) next.add(key);
      else next.delete(key);
      writeDeferredAssets(next);
      return next;
    });
  };
  const deferredInList = list.reduce((n, r) => n + r.versions.filter((v) => deferred.has(`${r.id}:${v.id}`)).length, 0);
  return (
    <div className="flex flex-col gap-1 p-2">
      {list.length === 0 && (
        <div className="m-1 rounded-xl border border-dashed border-line-strong px-3 py-8 text-center text-[12px] leading-relaxed text-fg-3">
          还没有生成记录。
          <br />
          在节点里点白色箭头开始生成，这里会按时间记下来。
        </div>
      )}
      {deferredInList > 0 && (
        <div className="mx-1 mb-1 flex items-center justify-between rounded-lg bg-ink-2 px-2.5 py-1.5 text-[11px] text-fg-3">
          <span>已先放着 {deferredInList} 个资产</span>
          <button
            type="button"
            className="text-fg-2 hover:text-fg"
            onClick={() => {
              const next = new Set<string>();
              writeDeferredAssets(next);
              setDeferred(next);
            }}
          >
            全部重新展开
          </button>
        </div>
      )}
      {list.map((r) => (
        <HistoryRow key={r.id} runId={r.id} onLocate={() => void fitToNodes(rf, [r.nodeId])} deferred={deferred} onSetDeferred={setAssetDeferred} />
      ))}
    </div>
  );
}

function HistoryRow({
  runId,
  onLocate,
  deferred,
  onSetDeferred,
}: {
  runId: string;
  onLocate: () => void;
  deferred: Set<string>;
  onSetDeferred: (key: string, value: boolean) => void;
}) {
  const run = useRuns((s) => s.runs[runId]);
  const [promptOpen, setPromptOpen] = useState(false);
  const [promptOverflows, setPromptOverflows] = useState(false);
  const promptRef = useRef<HTMLParagraphElement | null>(null);
  const promptText = run?.plan.prompt ?? '';
  useEffect(() => {
    const el = promptRef.current;
    if (el && !promptOpen) setPromptOverflows(el.scrollHeight > el.clientHeight + 1);
  }, [promptText, promptOpen]);
  if (!run) return null;
  const live = run.state === 'queued' || run.state === 'running';
  const tone =
    run.state === 'failed'
      ? 'text-danger'
      : run.state === 'unknown' || run.state === 'archive_failed'
        ? 'text-amber'
        : run.state === 'done'
          ? 'text-ok'
          : 'text-fg-2';
  const discardEmptyRecord = async () => {
    try {
      await getClient().call(RPC.runDiscard, { runId: run.id });
      useRuns.getState().remove(run.id);
    } catch (e) {
      useHost.getState().toast(e instanceof Error ? e.message : '移除记录失败', 'error');
    }
  };
  return (
    <div className="rounded-xl px-1 py-1 transition-colors hover:bg-ink-2/50">
      <div className="flex items-start gap-1">
        <button
          type="button"
          onClick={() => {
            if (innerWidth < 880) useShell.getState().set({ leftOpen: false });
            useGraph.getState().setSelected(run.nodeId);
            onLocate();
          }}
          className="flex min-w-0 flex-1 items-start gap-2.5 rounded-lg p-1.5 text-left hover:bg-ink-2"
          title="定位到生成它的节点"
        >
          <span className="mt-0.5 grid h-10 w-14 shrink-0 place-items-center overflow-hidden rounded-md bg-ink-3">
            {run.versions[0] ? (
              <MediaThumb media={run.versions[0].media} className="h-full w-full object-cover" />
            ) : (
              <span className={cn('text-[13px]', tone)}>●</span>
            )}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] text-fg">{run.title}</span>
            <span className={cn('block text-[11px]', tone)}>
              {runSummary(run)}
              {run.state === 'done' && run.versions.length ? ` · ${run.versions.length} 个资产` : ''}
              {run.state === 'done' && run.versions.length === 0 ? ' · 资产已处理' : ''}
            </span>
          </span>
          <span className="shrink-0 text-[11px] text-fg-3">{relTime(run.createdAt)}</span>
        </button>
        {run.state === 'done' && run.versions.length === 0 && (
          <button
            type="button"
            title="清掉这条空历史记录（不影响画布）"
            onClick={() => void discardEmptyRecord()}
            className="mt-1 grid h-6 w-6 shrink-0 place-items-center rounded-md text-fg-3 hover:bg-ink-3 hover:text-fg"
          >
            <X size={13} />
          </button>
        )}
      </div>
      {promptText.trim() ? (
        <div className="px-3 pt-0.5" data-testid="history-prompt">
          <p
            ref={promptRef}
            data-testid="history-prompt-text"
            title={promptOpen ? undefined : promptText}
            onClick={() => {
              if (promptOpen || promptOverflows) setPromptOpen((v) => !v);
            }}
            className={cn(
              'text-[11px] leading-snug text-fg-3 break-words',
              promptOpen ? 'whitespace-pre-wrap' : 'tc-clamp-2',
              !promptOpen && promptOverflows && 'cursor-pointer',
            )}
          >
            {promptText}
          </p>
          {promptOverflows || promptOpen ? (
            <button
              type="button"
              data-testid="toggle-history-prompt"
              aria-expanded={promptOpen}
              onClick={() => setPromptOpen((v) => !v)}
              className="mt-0.5 text-[10px] text-fg-3 transition-colors hover:text-fg hover:underline"
            >
              {promptOpen ? '收起提示词' : '展开提示词'}
            </button>
          ) : null}
        </div>
      ) : null}
      {run.versions.length > 0 && (
        <div className={cn('mt-1.5 grid gap-2 px-1 pb-1', run.versions.length === 1 ? 'grid-cols-1' : 'grid-cols-2')}>
          {run.versions.map((v, index) => (
            <HistoryAssetCard
              key={v.id}
              run={run}
              version={v}
              index={index}
              live={live}
              deferred={deferred.has(`${run.id}:${v.id}`)}
              onSetDeferred={(value) => onSetDeferred(`${run.id}:${v.id}`, value)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function HistoryAssetCard({
  run,
  version,
  index,
  live,
  deferred,
  onSetDeferred,
}: {
  run: RunRecord;
  version: RunRecord['versions'][number];
  index: number;
  live: boolean;
  deferred: boolean;
  onSetDeferred: (value: boolean) => void;
}) {
  const favorited = !!useHost((s) => s.settings?.favorites?.some((f) => f.path === version.media.path));
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const setShell = useShell((s) => s.set);
  const label = `${run.title} · ${index + 1}`;

  const onKeepClick = () => {
    if (busy) return;
    setBusy(true);
    const p = favorited ? unkeepAsset(version.media) : keepAsset(version.media, label);
    void p.then(() => useHost.getState().toast(favorited ? '已从素材库移出（文件保留）' : '已保留到素材库', 'ok')).finally(() => setBusy(false));
  };

  const onDeleteConfirm = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await deleteHistoryAsset(run.id, version);
    } catch (e) {
      useHost.getState().toast(e instanceof Error ? e.message : '删除资产失败', 'error');
      setBusy(false);
      setConfirming(false);
    }
  };

  return (
    <div className="min-w-0 overflow-hidden rounded-xl border border-line bg-ink-2/70" data-testid="history-asset-card">
      <button
        type="button"
        className="group relative block aspect-[4/3] w-full overflow-hidden bg-inset"
        title={`${label}\n点击放大预览`}
        onClick={() => setShell({ preview: version.media })}
      >
        <MediaThumb media={version.media} className="h-full w-full object-cover transition-transform group-hover:scale-[1.03]" />
        <span className="absolute left-1 top-1 rounded bg-black/65 px-1 py-0.5 text-[10px] leading-none text-white">#{index + 1}</span>
        {favorited && (
          <span className="absolute right-1 top-1 rounded bg-black/65 p-1 text-amber" title="已保留在素材库">
            <Star size={11} className="fill-amber" />
          </span>
        )}
      </button>

      {deferred ? (
        <div className="flex items-center justify-between px-2 py-1 text-[11px] text-fg-3">
          <span>先不管</span>
          <button type="button" className="text-fg-2 hover:text-fg" onClick={() => onSetDeferred(false)}>
            展开操作
          </button>
        </div>
      ) : confirming ? (
        <div className="p-1.5 text-[11px] leading-snug" role="alertdialog" aria-label={`确认删除资产 ${index + 1}`}>
          <div className="text-fg">确认删除这个{version.media.kind === 'video' ? '视频' : '图片'}资产？</div>
          <div className="mt-0.5 text-[10px] leading-snug text-fg-3">
            {favorited ? '会同时移出素材库；' : ''}工程 outputs 内且无人引用时一并删本地文件，原图/外部文件只移除记录。
          </div>
          <div className="mt-1.5 grid grid-cols-2 gap-1.5">
            <button
              type="button"
              disabled={busy}
              onClick={() => void onDeleteConfirm()}
              className="h-7 rounded-md bg-danger/15 px-1 text-[11px] font-medium text-danger ring-1 ring-danger/30 hover:bg-danger/25 disabled:opacity-50"
            >
              {busy ? '删除中…' : '确认删除'}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirming(false)}
              className="h-7 rounded-md bg-ink-3 px-1 text-[11px] text-fg-2 hover:bg-ink-4 hover:text-fg"
            >
              取消
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-3 gap-1 p-1.5 text-[11px]">
          <button
            type="button"
            disabled={busy || live}
            onClick={onKeepClick}
            title={favorited ? '已加入素材库（点击移出素材库，不删文件）' : '保留：加入素材库'}
            aria-pressed={favorited}
            className={cn(
              'h-7 rounded-md px-0.5 transition-colors',
              favorited ? 'bg-amber-soft font-medium text-amber' : 'bg-ink-3 text-fg-2 hover:bg-ink-4 hover:text-fg',
            )}
          >
            {favorited ? '已保留' : '保留'}
          </button>
          <button
            type="button"
            disabled={busy || live}
            onClick={() => setConfirming(true)}
            title={live ? '任务进行中，结束后才能删除' : '删除这个资产（确认后生效）'}
            className="h-7 rounded-md px-0.5 text-danger/80 transition-colors hover:bg-danger/15 hover:text-danger disabled:opacity-40"
          >
            删除
          </button>
          <button
            type="button"
            onClick={() => onSetDeferred(true)}
            title="先不处理这个资产，收起选择按钮"
            className="h-7 rounded-md px-0.5 text-fg-3 transition-colors hover:bg-ink-3 hover:text-fg-2"
          >
            先不管
          </button>
        </div>
      )}
    </div>
  );
}

function ScriptPanel({
  text,
  setText,
  seconds,
  setSeconds,
  chain,
  setChain,
}: {
  text: string;
  setText: (value: string) => void;
  seconds: number;
  setSeconds: (value: number) => void;
  chain: boolean;
  setChain: (value: boolean) => void;
}) {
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
    if (innerWidth < 880) useShell.getState().set({ leftOpen: false });
    fitWhenMeasured(rf, undefined, { duration: 400, maxZoom: 0.8 });
    if (built.nodes[0]) g.setSelected(built.nodes[0].id);
    useHost.getState().toast(`放上了 ${shots.length} 个镜头节点，写好提示词后逐个生成`, 'ok');
  };

  return (
    <div className="flex flex-col gap-3 p-3">
      <p className="text-[12px] leading-relaxed text-fg-3">
        一行一个镜头。写明画面、动作和台词；括号里写 (3秒) 可以单独定时长。放上去以后每个镜头是一个视频节点。
      </p>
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
