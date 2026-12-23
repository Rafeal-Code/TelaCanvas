// 素材库：默认直接引用本机原文件（不复制），可选复制进工程；搜索、筛选、详情面板（改名、标签、用法、放画布、解除引用/删除）。
import { useEffect, useRef, useState } from 'preact/hooks';
import { ASSET_KIND_LABEL } from '../../core/types';
import type { Asset, AssetKind } from '../../core/types';
import { assetNode, placeNode } from '../../core/layout';
import { assetUsage } from '../../core/selectors';
import { Btn, IconBtn } from '../chrome/fields';
import { confirmDialog, pushModal } from '../chrome/Modal';
import { errorMessage, toast } from '../chrome/Toast';
import { Icon } from '../chrome/icons';
import { S, commit, commitLive, episode, flushLive, uploadFiles, replaceCall } from '../state/store';
import { copyAssetToProject, pickLocalPaths, referencePaths } from '../state/config';
import { fmtSeconds } from '../lib/format';
import { useFullUrl } from '../state/assets';
import { AssetPreview, formatBytes } from '../nodes/AssetNode';
import { VideoPlayer } from '../components/VideoPlayer';
import { orphanTakes } from '../state/render';
import type { RenderTakeView } from '../../core/render';
import { openLegacyImportDialog } from '../components/LegacyImportDialog';
import { claimLegacyUnclaimed, dismissLegacyUnclaimed, legacyLedger, legacyLedgerError, refreshLegacyLedger } from '../state/legacy';

const KINDS: AssetKind[] = ['image', 'video', 'audio', 'text'];
const ACCEPT = 'image/*,video/*,audio/*,.md,.txt,.json,.csv,.srt';

const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
const splitTags = (s: string) => s.split(/[,，、;]/).map((x) => x.trim()).filter(Boolean);

function AssetDetail({ id, usage, onClose }: { id: string; usage: Record<string, string[]>; onClose: () => void }) {
  const asset = S.project.value?.assets[id];
  const big = useFullUrl(asset?.kind === 'image' ? asset : undefined);
  const [tagsText, setTagsText] = useState(asset?.tags.join('，') ?? '');
  if (!asset) return null;
  const live = (key: string, patch: { label?: string; tags?: string[] }) => commitLive(`asset:${id}:${key}`, [{ op: 'update_asset', id, patch }]);
  const meta = [asset.width && asset.height ? `${asset.width}×${asset.height}` : '', asset.duration ? `${fmtSeconds(asset.duration)} 秒` : '', formatBytes(asset.bytes)].filter(Boolean).join(' · ');
  const used = usage[asset.id] ?? [];

  const place = () => {
    const ep = episode.value;
    if (!ep) {
      toast('先打开一个项目，再把素材放上画布', 'err');
      return;
    }
    const nodeId = assetNode(asset.id);
    const layout = structuredClone(ep.layout);
    const box = placeNode(layout, nodeId, 260);
    commit([{ op: 'set_layout', episodeId: ep.id, nodes: { [nodeId]: box } }]);
    S.view.value = 'canvas';
    S.canvasCommand.value = { type: 'focus', nodeId };
  };

  const remove = async () => {
    const linked = asset.linked === true;
    const ok = await confirmDialog({
      title: `删除素材「${asset.label || asset.name}」？`,
      body: linked ? '只解除引用，不会删除你磁盘上的原文件；用到它的地方会自动解除引用。' : '文件会移到项目的回收站（.trash），用到它的地方会自动解除引用。',
      okLabel: linked ? '解除引用' : '删除素材',
      danger: true,
    });
    if (!ok) return;
    try {
      await replaceCall('assets.remove', { id: asset.id });
      onClose();
      toast(linked ? '已解除引用，原文件没有动' : '素材已删除');
    } catch (e) {
      toast(errorMessage(e), 'err');
    }
  };

  const copyIntoProject = async () => {
    try {
      await copyAssetToProject(asset.id);
    } catch (e) {
      toast(errorMessage(e), 'err');
    }
  };

  return (
    <div class="card" data-asset-detail={asset.id} data-asset-detail-linked={asset.linked ? '1' : '0'}>
      <div class="card-head">
        <h3 class="ellipsis">{asset.label || asset.name}</h3>
        <IconBtn icon="x" title="收起" onClick={onClose} />
      </div>
      <div class="card-body">
        <div class="detail-preview">
          {asset.kind === 'image' ? (
            big.url ? <img src={big.url} alt={asset.label || asset.name} /> : <span class="spin" />
          ) : asset.kind === 'video' ? (
            <VideoPlayer asset={asset} large />
          ) : (
            <AssetPreview asset={asset} large />
          )}
        </div>
        {asset.linked ? (
          <div class="callout small asset-linked-box" data-asset-linked-info>
            <b>直接引用原文件（未复制）</b>
            <div class="small muted ellipsis" title={asset.file} data-asset-linked-path>
              {asset.file}
            </div>
          </div>
        ) : (
          <span class="small muted">已复制进工程，不依赖原文件位置。</span>
        )}
        <div class="field">
          <span class="field-label">名称</span>
          <input
            class="input"
            value={asset.label}
            placeholder="给素材起个名字"
            onInput={(e) => live('label', { label: (e.currentTarget as HTMLInputElement).value })}
            onBlur={() => flushLive()}
          />
        </div>
        <div class="field">
          <span class="field-label">标签（逗号分隔，失焦保存）</span>
          <input class="input" value={tagsText} onInput={(e) => setTagsText((e.currentTarget as HTMLInputElement).value)} onBlur={() => live('tags', { tags: splitTags(tagsText) })} />
        </div>
        <span class="small muted">{meta || ASSET_KIND_LABEL[asset.kind]}</span>
        <div class="field">
          <span class="field-label">用于 {used.length} 处</span>
          {used.length ? (
            <div class="usage-list">
              {used.map((line) => (
                <div key={line} class="small muted ellipsis" title={line}>
                  {line}
                </div>
              ))}
            </div>
          ) : (
            <span class="small faint">还没有被人物、地点或镜头引用。</span>
          )}
        </div>
        <div class="row wrap">
          <Btn sm kind="primary" icon="layers" onClick={place}>
            放到画布
          </Btn>
          {asset.linked && (
            <Btn sm kind="outline" icon="copy" data-asset-copy-to-project onClick={() => void copyIntoProject()}>
              复制进工程
            </Btn>
          )}
          <span class="spacer" />
          <Btn sm kind="danger" icon="trash" onClick={() => void remove()}>
            {asset.linked ? '解除引用' : '删除'}
          </Btn>
        </div>
      </div>
    </div>
  );
}

function orphanAsset(take: RenderTakeView): Asset {
  return {
    id: take.id,
    file: take.file,
    name: `${take.id}.mp4`,
    kind: 'video',
    label: `候选视频 ${take.id}`,
    tags: [],
    bytes: take.bytes,
    ...(take.width != null ? { width: take.width } : {}),
    ...(take.height != null ? { height: take.height } : {}),
    ...(take.duration != null ? { duration: take.duration } : {}),
  };
}

/** Round 22: unclaimed items from legacy import — never auto-assigned; can be referenced or removed. */
function LegacyUnclaimed() {
  const ledger = legacyLedger.value;
  const err = legacyLedgerError.value;
  const [busy, setBusy] = useState('');
  const projectId = S.project.value?.id ?? '';
  useEffect(() => {
    void refreshLegacyLedger();
  }, [projectId]);
  const pending = ledger?.pendingUnclaimed ?? [];
  if (!pending.length && !err) return null;
  const claim = async (id: string) => {
    setBusy(id);
    try {
      const ok = await claimLegacyUnclaimed(id);
      if (ok) toast('已引用为素材（直接读取原文件，未复制）');
      else if (legacyLedgerError.value) toast(legacyLedgerError.value, 'err');
    } finally {
      setBusy('');
    }
  };
  const dismiss = async (id: string) => {
    setBusy(id);
    try {
      const ok = await dismissLegacyUnclaimed(id);
      if (ok) toast('已从待认领移除');
      else if (legacyLedgerError.value) toast(legacyLedgerError.value, 'err');
    } finally {
      setBusy('');
    }
  };
  return (
    <div class="card render-orphans" data-legacy-unclaimed-area>
      <div class="card-body">
        <div class="render-takes-head">
          <span class="shot-panel-label">旧作迁入 · 待认领</span>
          <span class="small muted">{pending.length} 条 · 无法确认归属，没有硬塞进镜头</span>
        </div>
        <p class="small muted render-takes-note">
          这些是旧作扫描时对不上镜头的素材/文本，先留在这里待认领；不会自动归到任何镜头，也不会改动旧文件。是素材的可以「引用为素材」，不需要的可以移除。
        </p>
        {err && <div class="callout danger small">{err}</div>}
        <div class="legacy-pending-list">
          {pending.map((item) => (
            <div key={item.id} class="legacy-pending-row" data-legacy-pending={item.id} data-legacy-pending-kind={item.kind}>
              <div class="legacy-unclaimed-main">
                <span class="legacy-unclaimed-label">{item.label}</span>
                <span class="small muted">{item.reason}</span>
                {item.filePath && (
                  <span class="small faint ellipsis" title={item.filePath}>
                    {item.filePath}
                  </span>
                )}
              </div>
              <span class={`badge ${!item.filePath ? 'warn' : item.exists ? 'warn' : 'neutral'}`}>{!item.filePath ? '待认领' : item.exists ? '待认领' : '文件不存在'}</span>
              {item.filePath && item.exists && (
                <Btn sm kind="outline" data-legacy-pending-claim={item.id} disabled={busy === item.id} onClick={() => void claim(item.id)}>
                  引用为素材
                </Btn>
              )}
              <Btn sm kind="ghost" data-legacy-pending-dismiss={item.id} disabled={busy === item.id} onClick={() => void dismiss(item.id)}>
                移除
              </Btn>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Round 12: candidates whose shot was deleted stay here for claiming (never auto-assigned). */
function OrphanTakes() {
  const takes = orphanTakes();
  if (!takes.length) return null;
  return (
    <div class="card render-orphans" data-orphan-takes>
      <div class="card-body">
        <div class="render-takes-head">
          <span class="shot-panel-label">待认领候选</span>
          <span class="small muted">{takes.length} 个 · 原镜头已删除</span>
        </div>
        <p class="small muted render-takes-note">
          这些候选的原镜头已被删除，先留在这里待认领；不会自动归到别的镜头，也不会写进别的工程。原视频仍保存在本工程目录里。
        </p>
        <div class="render-orphan-grid">
          {takes.map((take) => (
            <div key={take.id} class="render-take" data-orphan-take={take.id} data-orphan-take-shot={take.shotId}>
              <div class="render-take-head">
                <span class="render-take-title" title={take.id}>
                  候选 {take.id.replace(/^tk_/, '').slice(0, 8)}
                </span>
                <span class="badge warn" data-orphan-badge>
                  待认领
                </span>
                {take.needsReview && <span class="badge warn">需复核</span>}
              </div>
              <VideoPlayer asset={orphanAsset(take)} mediaKind="take" />
              <div class="render-take-meta small muted">
                <span>原镜头 {take.shotId}</span>
                <span class="num">时长 {take.duration != null ? `${take.duration} 秒` : '—'}</span>
                <span class="num">种子 {take.seed != null ? take.seed : '—'}</span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function ReferencePathsDialog({ close, initialError }: { close: () => void; initialError?: string }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState<'files' | 'folder' | 'text' | ''>('');
  const [error, setError] = useState(initialError ?? '');
  const parse = () =>
    text
      .split(/\r?\n/)
      .map((s) => s.trim().replace(/^["']|["']$/g, ''))
      .filter(Boolean);
  const submitPaths = async (paths: string[]): Promise<boolean> => {
    if (!paths.length) return false;
    setError('');
    try {
      const res = await referencePaths(paths);
      if (res.assets.length === 0 && res.duplicates === 0 && res.errors.length > 0) {
        setError(res.errors.map((e) => `${e.path}：${e.message}`).join('\n'));
        return false;
      }
      close();
      return true;
    } catch (e) {
      setError(errorMessage(e));
      return false;
    }
  };
  const browse = async (kind: 'files' | 'folder') => {
    if (busy) return;
    setBusy(kind);
    setError('');
    try {
      const paths = await pickLocalPaths(kind);
      if (paths.length) await submitPaths(paths);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy('');
    }
  };
  const submitText = async () => {
    if (busy) return;
    const paths = parse();
    if (!paths.length) {
      setError('先选择一个文件/文件夹，或粘贴完整路径（每行一个）');
      return;
    }
    setBusy('text');
    try {
      await submitPaths(paths);
    } finally {
      setBusy('');
    }
  };
  return (
    <div class="ref-path-dialog" data-ref-path-dialog>
      <p class="small muted">直接读取你电脑上的原文件，<b>不会复制</b>。原文件移动或删除后会提示素材缺失；需要打包时再点「复制进工程」。</p>
      <div class="row wrap">
        <Btn kind="primary" icon="link" data-ref-pick="files" disabled={!!busy} onClick={() => void browse('files')}>
          {busy === 'files' ? '正在打开选择框…' : '选择文件…'}
        </Btn>
        <Btn kind="outline" icon="folder" data-ref-pick="folder" disabled={!!busy} onClick={() => void browse('folder')}>
          {busy === 'folder' ? '正在打开选择框…' : '选择文件夹…'}
        </Btn>
      </div>
      <div class="field">
        <span class="field-label">也可以粘贴文件或文件夹的完整路径（每行一个）</span>
        <textarea
          class="input"
          rows={3}
          value={text}
          placeholder="例如：F:\\素材\\角色\\三视图.png"
          data-ref-path-input
          onInput={(e) => setText((e.currentTarget as HTMLTextAreaElement).value)}
        />
      </div>
      {error && (
        <div class="callout danger small ref-path-error" role="alert" data-ref-path-error>
          {error}
        </div>
      )}
      <div class="row">
        <span class="spacer" />
        <Btn kind="outline" icon="check" data-ref-paths-submit disabled={!!busy} onClick={() => void submitText()}>
          {busy === 'text' ? '正在引用…' : '引用这些路径'}
        </Btn>
      </div>
    </div>
  );
}

function openReferenceDialog(initialError?: string): void {
  if (!S.project.value) {
    toast('先打开一个项目，再引用本机素材', 'err');
    return;
  }
  pushModal({
    title: '引用本机素材（直接读取，不复制）',
    size: 'lg',
    render: (close) => ({ body: <ReferencePathsDialog close={close} initialError={initialError} /> }),
  });
}

export function AssetsView() {
  const project = S.project.value;
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<'all' | AssetKind>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const copyRef = useRef<HTMLInputElement>(null);

  const head = (
    <div class="page-head">
      <h1 class="page-title">素材库</h1>
      <p class="page-desc">默认直接引用你电脑上的原文件（不复制）；原文件移动或删除会提示。需要打包交付时，再点素材里的「复制进工程」。</p>
      <div class="page-actions">
        <input
          ref={copyRef}
          type="file"
          multiple
          accept={ACCEPT}
          style={{ display: 'none' }}
          onChange={() => {
            const files = Array.from(copyRef.current?.files ?? []);
            if (files.length) void uploadFiles(files).catch((e: unknown) => toast(errorMessage(e), 'err'));
            if (copyRef.current) copyRef.current.value = '';
          }}
        />
        <Btn kind="primary" icon="link" data-assets-reference onClick={() => openReferenceDialog()}>
          引用文件或文件夹
        </Btn>
        <Btn kind="outline" icon="upload" data-assets-copy-import onClick={() => copyRef.current?.click()}>
          复制进工程…
        </Btn>
        <Btn kind="outline" icon="download" data-assets-legacy onClick={() => openLegacyImportDialog()}>
          旧作迁入…
        </Btn>
      </div>
    </div>
  );

  if (!project) {
    return (
      <div class="page page-wide">
        {head}
        <div class="card">
          <div class="card-body">
            <div class="empty">先打开一个项目——素材会作为引用或副本记在项目自己的目录里。</div>
          </div>
        </div>
      </div>
    );
  }

  const usage = assetUsage(project);
  const needle = query.trim().toLowerCase();
  const assets = Object.values(project.assets).filter((a) => {
    if (kind !== 'all' && a.kind !== kind) return false;
    if (!needle) return true;
    return (
      (a.label || a.name).toLowerCase().includes(needle) ||
      a.name.toLowerCase().includes(needle) ||
      (a.linked && a.file.toLowerCase().includes(needle)) ||
      a.tags.some((tg) => tg.toLowerCase().includes(needle))
    );
  });
  const selected = selectedId ? project.assets[selectedId] : undefined;

  const onDrop = (e: DragEvent) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    setDragging(false);
    const files = Array.from(e.dataTransfer?.files ?? []);
    if (files.length) void uploadFiles(files).catch((err: unknown) => toast(errorMessage(err), 'err'));
  };

  return (
    <div
      class={`page page-wide${dragging ? ' is-dragging' : ''}`}
      onDragOver={(e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.target === e.currentTarget) setDragging(false);
      }}
      onDrop={onDrop}
    >
      {head}
      {dragging && <div class="drop-overlay">松手会把文件复制进工程；要直接读取原文件，请用「引用文件或文件夹」</div>}
      <OrphanTakes />
      <LegacyUnclaimed />
      {Object.keys(project.assets).length === 0 ? (
        <div class="card">
          <div class="card-body">
            <div class="drop-zone">
              <Icon name="link" size={30} />
              <strong>直接引用本机的图片、视频、音频或文本</strong>
              <span class="small muted">不复制文件，只记住原文件位置；拖放文件到页面则会复制进工程</span>
              <Btn kind="primary" icon="link" onClick={() => openReferenceDialog()}>
                引用文件或文件夹
              </Btn>
            </div>
          </div>
        </div>
      ) : (
        <>
          <div class="toolbar">
            <input class="input" placeholder="搜索名称、标签或原路径…" value={query} onInput={(e) => setQuery((e.currentTarget as HTMLInputElement).value)} />
            {(['all', ...KINDS] as const).map((k) => (
              <button key={k} class={`chip chip-selectable${kind === k ? ' is-on' : ''}`} onClick={() => setKind(k)}>
                {k === 'all' ? '全部' : ASSET_KIND_LABEL[k]}
              </button>
            ))}
            <span class="spacer" />
            <span class="small muted">
              {assets.length} / {Object.keys(project.assets).length} 个
            </span>
          </div>
          <div class="assets-layout">
            <div class="card">
              <div class="card-body">
                {assets.length === 0 ? (
                  <div class="empty">没有符合条件的素材，换个关键词或筛选试试。</div>
                ) : (
                  <div class="asset-grid">
                    {assets.map((a: Asset) => (
                      <button
                        key={a.id}
                        class={`asset-card${selectedId === a.id ? ' is-on' : ''}`}
                        data-asset-card={a.id}
                        data-asset-card-linked={a.linked ? '1' : '0'}
                        onClick={() => setSelectedId(a.id)}
                        title={a.linked ? `${a.label || a.name}\n${a.file}` : a.label || a.name}
                      >
                        <span class="asset-thumb">
                          <AssetPreview asset={a} />
                        </span>
                        <span class="asset-card-body">
                          <span class="row" style={{ minWidth: 0 }}>
                            <span class="ellipsis">{a.label || a.name}</span>
                            <span class="spacer" />
                            {a.linked && <span class="badge neutral" data-asset-linked-badge>引用</span>}
                            <span class="badge picture">{ASSET_KIND_LABEL[a.kind]}</span>
                          </span>
                          {a.tags.length > 0 && (
                            <span class="row wrap" style={{ gap: 4 }}>
                              {a.tags.map((tg) => (
                                <span key={tg} class="chip">
                                  {tg}
                                </span>
                              ))}
                            </span>
                          )}
                          <span class="small muted">{usage[a.id]?.length ? `用于 ${usage[a.id].length} 处` : '还没用到'}</span>
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
            {selected ? (
              <AssetDetail id={selected.id} usage={usage} onClose={() => setSelectedId(null)} />
            ) : (
              <div class="card">
                <div class="card-body">
                  <div class="empty">
                    {/* the detail panel sits to the right on wide layouts, below the grid on narrow ones */}
                    <span class="hint-side">在左边选中一张素材卡，可以改名、打标签、看它被用在哪些地方。</span>
                    <span class="hint-stack">在上方选中一张素材卡，可以改名、打标签、看它被用在哪些地方。</span>
                  </div>
                </div>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
