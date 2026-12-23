// Round 18 连续性 UI: preview a tail frame extracted from the selected take before applying it
// as the next shot's first frame. Changing the previous shot's selected version only shows a
// 「可更新」 hint on the next shot (never auto-applies and never starts a render).
import { useState } from 'preact/hooks';
import { adjacentShots, incomingContinuityLink, outgoingContinuityLink, shotDisplayNo, takeVersionOf, type TailFrameCandidateView } from '../../core/continuity';
import { Btn, Spinner } from '../chrome/fields';
import { pushModal } from '../chrome/Modal';
import { Icon } from '../chrome/icons';
import { S, episode } from '../state/store';
import { renderTakes } from '../state/render';
import { applyTailFrameCandidate, extractTailFrameForShot, tailExtracting, useTailFrameImage } from '../state/continuity';

function TailFramePreview({ candidate, close }: { candidate: TailFrameCandidateView; close: () => void }) {
  const img = useTailFrameImage(candidate.id);
  const [applying, setApplying] = useState(false);
  const apply = async () => {
    if (applying || !candidate.available) return;
    setApplying(true);
    try {
      const ok = await applyTailFrameCandidate(candidate);
      if (ok) close();
    } finally {
      setApplying(false);
    }
  };
  const size = candidate.width && candidate.height ? `${candidate.width}×${candidate.height}` : '';
  return (
    <div
      class="col tail-preview"
      data-tail-dialog
      data-tail-candidate={candidate.id}
      data-tail-source-shot={candidate.shotId}
      data-tail-target-shot={candidate.targetShotId}
    >
      <div class="callout">
        这是从当前选用版本最后一帧取出的画面。先看预览，确认后才会设为下一镜的首帧；不会启动生成，也不会改动任何已生成视频。
      </div>
      <div class="tail-preview-image" data-tail-preview>
        {img.url ? (
          <img src={img.url} alt={`镜头 ${candidate.displayNo} 尾帧预览`} data-tail-preview-img />
        ) : img.error ? (
          <div class="tail-preview-missing" data-tail-preview-error>
            <Icon name="alert" size={20} />
            <span>{img.error}</span>
          </div>
        ) : (
          <div class="tail-preview-missing">
            <Spinner size={18} />
            <span class="small muted">正在读取尾帧预览…</span>
          </div>
        )}
      </div>
      <div class="tail-preview-meta">
        <div class="tail-meta-row" data-tail-source>
          <span class="muted">来源</span>
          <span>
            镜头 <b>{candidate.displayNo}</b> · 当前选用 <b>V{candidate.takeVersion ?? '?'}</b>
            {candidate.takeDuration != null ? ` · 原片 ${candidate.takeDuration} 秒` : ''}
          </span>
        </div>
        <div class="tail-meta-row" data-tail-target>
          <span class="muted">将给</span>
          <span>
            下一镜 <b>镜头 {candidate.targetDisplayNo}</b>
            {candidate.targetTitle ? `「${candidate.targetTitle}」` : ''} 作开场首帧
          </span>
        </div>
        {size && (
          <div class="tail-meta-row">
            <span class="muted">尾帧尺寸</span>
            <span class="num">
              {size} · {Math.max(1, Math.round(candidate.bytes / 1024))} KB
            </span>
          </div>
        )}
      </div>
      {candidate.targetHasFirstFrame && (
        <div class="callout warn" data-tail-replace-warning>
          下一镜（镜头 {candidate.targetDisplayNo}）已经有首帧
          {candidate.targetFirstFrameLabel ? `（${candidate.targetFirstFrameLabel}）` : ''}。继续会把它换成这张尾帧；旧首帧素材和已选视频都会保留，操作也可以撤销。
        </div>
      )}
      {!candidate.available && (
        <div class="callout danger small" data-tail-unavailable>
          尾帧预览文件已经不在工程目录里，请关闭后重新取尾帧。
        </div>
      )}
      <div class="row wrap tail-preview-actions">
        <Btn kind="primary" icon="check" data-tail-apply disabled={applying || !candidate.available || !img.url} onClick={() => void apply()}>
          {applying ? '正在设为素材…' : `给下一镜（${candidate.targetDisplayNo}）作首帧`}
        </Btn>
        <Btn kind="ghost" data-tail-cancel disabled={applying} onClick={close}>
          取消
        </Btn>
        <span class="small muted">只会改下一镜的首帧，可以撤销；不会自动生成视频。</span>
      </div>
    </div>
  );
}

/** Extract (or reuse) the current selected take's tail frame, then open the preview dialog. */
export async function openTailFramePreview(shotId: string): Promise<void> {
  if (!S.project.value?.shots[shotId] || tailExtracting.value) return;
  const candidate = await extractTailFrameForShot(shotId);
  if (!candidate) return;
  pushModal({
    title: '尾帧续接',
    size: 'lg',
    render: (close) => ({ body: <TailFramePreview candidate={candidate} close={close} /> }),
  });
}

/** Shown in the 首帧 section when this shot's first frame came from the previous shot's tail. */
export function FirstFrameContinuityHint({ shotId }: { shotId: string }) {
  const project = S.project.value;
  const ep = episode.value;
  if (!project || !ep) return null;
  const takes = renderTakes.value;
  const link = incomingContinuityLink(project, ep.id, shotId, takes);
  if (!link) return null;
  const sourceNo = shotDisplayNo(project, ep.id, link.sourceShotId);
  const busy = tailExtracting.value === link.sourceShotId;
  if (!link.outdated) {
    return (
      <div class="small muted continuity-current" data-continuity-target-current data-continuity-source-take={link.sourceTakeId}>
        当前首帧来自上一镜{sourceNo ? `（镜头 ${sourceNo}）` : ''} V{link.sourceTakeVersion ?? '?'} 的尾帧。
      </div>
    );
  }
  return (
    <div class="callout warn small continuity-hint" data-continuity-target-hint data-continuity-outdated="1" data-continuity-source-shot={link.sourceShotId} data-continuity-source-take={link.sourceTakeId} data-continuity-current-take={link.currentTakeId ?? ''}>
      <div>
        {link.noSelection
          ? `上一镜${sourceNo ? `（镜头 ${sourceNo}）` : ''}当前没有选用版本；这一镜的首帧还是旧版 V${link.sourceTakeVersion ?? '?'} 的尾帧。等上一镜选用一版后可以更新。`
          : `上一镜${sourceNo ? `（镜头 ${sourceNo}）` : ''}已换版为 V${link.currentTakeVersion ?? '?'}；这一镜的首帧还是旧版 V${link.sourceTakeVersion ?? '?'} 的尾帧，可更新（不会自动替换，也不会重跑）。`}
      </div>
      {!link.noSelection && (
        <div class="row wrap continuity-hint-actions">
          <Btn sm kind="soft" icon="image" data-continuity-update-from-prev disabled={busy} onClick={() => void openTailFramePreview(link.sourceShotId)}>
            {busy ? '正在取尾帧…' : '取上一镜新尾帧…'}
          </Btn>
        </div>
      )}
    </div>
  );
}

/** Shown in the 尾帧 section: extract this shot's tail for the next shot + outdated hint. */
export function ContinuitySourceBlock({ shotId }: { shotId: string }) {
  const project = S.project.value;
  const ep = episode.value;
  if (!project || !ep) return null;
  const shot = project.shots[shotId];
  if (!shot) return null;
  const takes = renderTakes.value;
  const { next } = adjacentShots(project, ep.id, shotId);
  if (!next) {
    return (
      <div class="small muted" data-continuity-source-block data-continuity-no-next="1">
        这已经是本集最后一镜，没有下一镜可接。
      </div>
    );
  }
  const selectedTakeId = shot.selectedTakeId ?? null;
  const currentVersion = takeVersionOf(takes, selectedTakeId);
  const busy = tailExtracting.value === shotId;
  const outgoing = outgoingContinuityLink(project, ep.id, shotId, takes);
  if (!selectedTakeId) {
    return (
      <div class="continuity-source" data-continuity-source-block data-continuity-next-shot={next.shotId}>
        <p class="small muted">这一镜还没有选用版本；在出片区选用一版后，可以从它的最后一帧生成下一镜（镜头 {next.displayNo}）的首帧。</p>
      </div>
    );
  }
  return (
    <div class="continuity-source" data-continuity-source-block data-continuity-next-shot={next.shotId}>
      {outgoing?.outdated && (
        <div class="callout warn small" data-continuity-next-outdated data-continuity-old-take={outgoing.sourceTakeId} data-continuity-new-take={outgoing.currentTakeId ?? ''}>
          下一镜（镜头 {next.displayNo}）的首帧来自本镜旧版 V{outgoing.sourceTakeVersion ?? '?'}，现在本镜选用的是 V{currentVersion ?? '?'}；可以取新尾帧更新下一镜（不会自动替换或重跑）。
        </div>
      )}
      <div class="row wrap continuity-source-row">
        <Btn sm kind="soft" icon="image" data-continuity-extract disabled={busy} onClick={() => void openTailFramePreview(shotId)}>
          {busy ? '正在取尾帧…' : '从已选版本取尾帧…'}
        </Btn>
        <span class="small muted">
          取当前已选版本 V{currentVersion ?? '?'} 的最后一帧，先看预览，再决定是否给下一镜（镜头 {next.displayNo}）作首帧。
        </span>
      </div>
    </div>
  );
}
