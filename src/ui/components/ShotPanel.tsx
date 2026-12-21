// 单镜制作面板: opens on the canvas while one shot is selected. Wide screens dock it on the right
// (closable, clear of the host chat reserve and the dock); below 800px the same content becomes a
// full-width detail with 返回画布 (styles in nodes.css). Selection state only — no generation yet.
import { useEffect } from 'preact/hooks';
import type { JSX } from 'preact';
import { shotSummary } from '../../core/selectors';
import { SHOT_STATUS_LABEL, type ShotStatus } from '../../core/types';
import { Icon } from '../chrome/icons';
import { Btn } from '../chrome/fields';
import { toast } from '../chrome/Toast';
import { Popover } from '../chrome/Modal';
import { EntityPicker } from './EntityPicker';
import { STATUS_CUE } from './ShotTable';
import { S, commit, episode, sceneNo } from '../state/store';
import { locateShot, selectShot, selectedShot } from '../state/shotSelection';
import { hostReserve } from '../state/canvasPrefs';
import { fmtSeconds } from '../lib/format';
import { useThumb } from '../state/assets';

const asStyle = (obj: Record<string, string>) => obj as unknown as JSX.CSSProperties;

function aspectCss(aspect: string): string {
  const m = /^\s*(\d+(?:\.\d+)?)\s*[:：]\s*(\d+(?:\.\d+)?)\s*$/.exec(aspect);
  return m ? `${m[1]} / ${m[2]}` : '16 / 9';
}

export function ShotPanel() {
  const project = S.project.value;
  const ep = episode.value;
  const sel = selectedShot.value;
  const shotId = S.selectedShotId.value;

  // leaving the episode / deleting the shot / replacing the project makes the old pick invalid
  useEffect(() => {
    if (!shotId) return;
    const info = selectedShot.value;
    if (!info || !ep || info.episodeId !== ep.id) S.selectedShotId.value = null;
  }, [shotId, ep?.id, project]);

  if (!project || !ep || !sel) return null;

  const { shot, scene } = sel;
  const asset = shot.firstFrame ? project.assets[shot.firstFrame] : undefined;
  const image = asset && asset.kind === 'image' ? asset : undefined;
  const { url } = useThumb(image);
  const pref = hostReserve.value;
  const hostH = pref.enabled ? pref.height : 0;
  const sceneTitle = `第 ${sceneNo(project, scene.id)} 场${scene.title ? ` · ${scene.title}` : ''}`;
  const meta = [shot.size, shot.angle, shot.movement].filter(Boolean).join(' · ') || '—';
  const episodeIndex = project.episodes.indexOf(ep) + 1;
  const refText = `镜头 ${sel.no}（第 ${episodeIndex} 集「${ep.title}」· 第 ${sceneNo(project, scene.id)} 场${scene.title ? `「${scene.title}」` : ''}）·《${project.title}》`;

  const pickFrame = (value: string | string[]) => {
    const id = typeof value === 'string' ? value : '';
    commit([{ op: 'update_shot', id: shot.id, patch: { firstFrame: id } }]);
  };

  const copyRef = () => {
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard
        .writeText(refText)
        .then(() => toast(`已复制镜头引用：镜头 ${sel.no}`))
        .catch(() => toast(`复制失败，当前镜头是 ${sel.no}`, 'err'));
    } else {
      toast(`当前镜头：${refText}`);
    }
  };

  return (
    <aside
      class={`shot-panel${S.transport?.mode === 'mock' ? ' is-mock' : ''}`}
      aria-label="单镜制作面板"
      data-shot-panel={shot.id}
      data-shot-panel-no={sel.no}
      style={asStyle({ '--shot-panel-host': `${hostH}px` })}
      onPointerDown={(e) => e.stopPropagation()}
      onDblClick={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
    >
      <header class="shot-panel-head">
        <button class="btn btn-ghost btn-sm shot-panel-back" title="返回画布" aria-label="返回画布" onClick={() => selectShot(null)}>
          <Icon name="chevron-left" size={15} />
          返回画布
        </button>
        <div class="shot-panel-title">
          <span class="shot-panel-eyebrow">当前镜头</span>
          <h2>
            <span class="shot-panel-no">{sel.no}</span>{' '}
            <span class="shot-panel-name">{shotSummary(shot)}</span>
          </h2>
        </div>
        <button class="icon-btn shot-panel-close" title="关闭制作面板" aria-label="关闭制作面板" onClick={() => selectShot(null)}>
          <Icon name="x" size={16} />
        </button>
      </header>

      <div class="shot-panel-body">
        <section class="shot-panel-section">
          <div class="shot-panel-label">首帧</div>
          <div class="shot-preview" style={{ aspectRatio: aspectCss(project.settings.aspect) }}>
            {url ? (
              <img src={url} alt={`${sel.no} 首帧`} />
            ) : (
              <div class="shot-preview-empty">
                <Icon name="image" size={22} />
                <span>{shot.firstFrame ? '首帧素材不可用' : '还没有首帧'}</span>
              </div>
            )}
          </div>
          <div class="row wrap shot-panel-frame-row">
            <Popover
              trigger={(open) => (
                <Btn sm kind={shot.firstFrame ? 'outline' : 'primary'} icon="image" onClick={open}>
                  {shot.firstFrame ? '更换首帧' : '选择首帧'}
                </Btn>
              )}
            >
              {() => <EntityPicker kinds={['asset']} imagesOnly value={shot.firstFrame ?? ''} onChange={pickFrame} />}
            </Popover>
            <span class="small muted ellipsis">{asset ? asset.label || asset.name : '从素材里选一张图作为这一镜的开场画面'}</span>
          </div>
        </section>

        <section class="shot-panel-section">
          <div class="shot-panel-label">镜头信息</div>
          <div class="shot-facts">
            <div class="shot-fact">
              <span>场次</span>
              <b>{sceneTitle}</b>
            </div>
            <div class="shot-fact">
              <span>时长</span>
              <b class="num">{fmtSeconds(shot.duration)} 秒</b>
            </div>
            <div class="shot-fact">
              <span>状态</span>
              <b>
                <span class={`shot-status is-${shot.status}`} style={asStyle({ '--cue': STATUS_CUE[shot.status as ShotStatus] })}>
                  {SHOT_STATUS_LABEL[shot.status]}
                </span>
              </b>
            </div>
            <div class="shot-fact">
              <span>景别 / 运镜</span>
              <b>{meta}</b>
            </div>
          </div>
        </section>

        <div class="shot-panel-actions">
          <Btn sm kind="outline" icon="map-pin" title="在画布上定位这一镜" onClick={() => locateShot(shot.id)}>
            定位
          </Btn>
          <Btn sm kind="soft" icon="table" title="切换这一场的分镜卡到完整表格并定位到此镜" onClick={() => locateShot(shot.id, { table: true })}>
            在表格中编辑
          </Btn>
          <Btn sm kind="ghost" icon="copy" title="复制这一镜的可读镜号和短引用，可粘贴到对话里" onClick={copyRef}>
            引用此镜
          </Btn>
        </div>

        <section class="shot-panel-section">
          <div class="shot-panel-label">画面</div>
          <p class="shot-panel-text">{shot.visual || '还没写画面描述'}</p>
          {shot.dialogue && (
            <>
              <div class="shot-panel-label" style={{ marginTop: 10 }}>
                台词 / 旁白
              </div>
              <p class="shot-panel-text">{shot.dialogue}</p>
            </>
          )}
          <div class="shot-panel-label" style={{ marginTop: 10 }}>
            提示词
          </div>
          <p class="shot-panel-text muted">{shot.prompt || '还没写提示词；可切到表格或让 AI 补全。'}</p>
        </section>

        <p class="small muted shot-panel-note">右下角对话会只读读取当前选中的这一镜；也可点「引用此镜」把镜号贴进对话。首帧与手动修改都会写回同一个镜头；切到表格可以编辑全部字段、拆镜和导出。</p>
      </div>
    </aside>
  );
}
