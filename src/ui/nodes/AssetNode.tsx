// Asset card: preview, label, tags, usage.
import { ASSET_KIND_LABEL } from '../../core/types';
import type { Asset, NodeBox } from '../../core/types';
import { nodeKey } from '../../core/layout';
import { assetUsage } from '../../core/selectors';
import { Icon } from '../chrome/icons';
import { confirmDialog } from '../chrome/Modal';
import { MenuItem, NodeFrame } from '../canvas/CanvasView';
import { S, commitLive, flushLive, replaceCall } from '../state/store';
import { fmtSeconds } from '../lib/format';
import { useThumb } from '../state/assets';
import { useVideoPoster } from '../state/media';
import { VideoPlayer } from '../components/VideoPlayer';

const KIND_ICON = { image: 'image', video: 'video', audio: 'audio', text: 'file-text' } as const;

export function formatBytes(n: number): string {
  if (!n) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function AssetPreview({ asset, large }: { asset: Asset; large?: boolean }) {
  const image = asset.kind === 'image' ? asset : undefined;
  const thumb = useThumb(image);
  // round 10: cards only load the poster; the media itself is requested after a click
  const poster = useVideoPoster(asset.kind === 'video' ? asset : undefined);
  if (asset.kind === 'image') return thumb.url ? <img src={thumb.url} alt={asset.label || asset.name} /> : thumb.error ? <Icon name="alert" size={28} /> : <span class="spin" />;
  if (asset.kind === 'video') {
    return (
      <span class="asset-video-poster" data-video-card-poster>
        {poster.status === 'ready' ? (
          <img src={poster.url} alt={asset.label || asset.name} />
        ) : (
          <span class="asset-video-empty">
            {poster.status === 'failed' ? <Icon name="alert" size={28} /> : <Icon name="video" size={28} />}
          </span>
        )}
        <span class="asset-video-play" aria-hidden="true">
          <Icon name="play" size={18} />
        </span>
        {poster.status === 'failed' && (
          <span class="asset-video-failed" data-video-card-failed>
            {poster.error.sourceMissing ? '原片文件丢失' : '预览失败 · 原片已保存'}
          </span>
        )}
      </span>
    );
  }
  if (asset.kind === 'audio') return <Icon name="audio" size={28} />;
  return (
    <span class="col" style={{ alignItems: 'center', gap: 4, padding: 8, textAlign: 'center' }}>
      <Icon name="file-text" size={28} />
      {large && asset.text && <span class="small" style={{ maxHeight: 220, overflow: 'auto', whiteSpace: 'pre-wrap', textAlign: 'left' }}>{asset.text}</span>}
    </span>
  );
}

export function AssetNode({ id, box }: { id: string; box: NodeBox }) {
  const key = nodeKey(id);
  const project = S.project.value!;
  const asset = project.assets[key];
  if (!asset) return null;
  const usage = assetUsage(project)[asset.id] ?? [];
  const live = (patch: { label?: string; tags?: string[] }) => commitLive(`asset:${key}:${Object.keys(patch)[0]}`, [{ op: 'update_asset', id: key, patch }]);
  // the picture itself stands in for the icon when the card is zoomed out
  const { url } = useThumb(asset.kind === 'image' ? asset : undefined);

  const remove = async () => {
    const linked = asset.linked === true;
    const ok = await confirmDialog({
      title: linked ? `解除引用「${asset.label || asset.name}」？` : `删除素材「${asset.label || asset.name}」？`,
      body: linked ? '只解除引用，不会删除你磁盘上的原文件；用到它的地方会自动解除引用。' : '文件会移到项目的回收站（.trash）里，用到它的地方会自动解除引用。',
      okLabel: linked ? '解除引用' : '删除素材',
      danger: true,
    });
    if (!ok) return;
    await replaceCall('assets.remove', { id: key });
  };

  const meta = [asset.width && asset.height ? `${asset.width}×${asset.height}` : '', asset.duration ? `${fmtSeconds(asset.duration)} 秒` : '', formatBytes(asset.bytes)].filter(Boolean).join(' · ');

  return (
    <NodeFrame
      id={id}
      box={box}
      icon={KIND_ICON[asset.kind]}
      hasIn={false}
      tile={url ? <img class="node-tile-img" src={url} alt="" /> : undefined}
      summary={`${[ASSET_KIND_LABEL[asset.kind], meta].filter(Boolean).join(' · ')}${usage.length ? ` · 用于 ${usage.length} 处` : ''}`}
      title={
        <input
          class="node-title-input"
          value={asset.label}
          placeholder="给素材起个名字"
          onInput={(e) => live({ label: (e.currentTarget as HTMLInputElement).value })}
          onBlur={() => flushLive()}
        />
      }
      menu={
        <>
          <MenuItem icon="image" onClick={() => (S.view.value = 'assets')}>
            在素材库里查看
          </MenuItem>
          <div class="menu-sep" />
          <MenuItem icon="trash" danger onClick={() => void remove()}>
            {asset.linked ? '解除引用' : '删除素材'}
          </MenuItem>
        </>
      }
    >
      <div class={`asset-preview${asset.kind === 'video' ? ' is-video' : ''}`}>
        {asset.kind === 'video' ? <VideoPlayer asset={asset} compact /> : <AssetPreview asset={asset} />}
        <span class="kind badge picture">{ASSET_KIND_LABEL[asset.kind]}</span>
      </div>
      <div class="asset-meta">
        <span class="small muted ellipsis" title={meta}>
          {meta}
        </span>
        <span class="spacer" />
        {usage.length ? (
          <span class="small" title={usage.join('\n')}>
            用于 {usage.length} 处
          </span>
        ) : (
          <span class="small faint">还没用到</span>
        )}
      </div>
      <div style={{ padding: '0 14px 12px' }}>
        <input class="input" style={{ minHeight: 28, fontSize: 'var(--text-xs)', background: 'transparent' }} placeholder="标签（逗号分隔）" value={asset.tags.join('，')} onInput={(e) => live({ tags: (e.currentTarget as HTMLInputElement).value.split(/[,，]/).map((x) => x.trim()).filter(Boolean) })} onBlur={() => flushLive()} />
      </div>
    </NodeFrame>
  );
}
