// Round 11/12: the per-shot 出片 section inside 制作面板.
// Before submitting it shows the exact frozen input (actual first frame, final prompt, duration,
// aspect, audio, model, version count). One click submits once; stages + elapsed are shown in
// place (no invented percentages) and finished clips land below as 待选用 candidates.
// Round 12 adds the fault states: 提交待核对 (unknown, with read-only Studio queue + manual link),
// 归档失败 (retry archive only, never re-render), 「按旧输入生成」 diffs and 需复核 markers.
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Asset, AudioMode, Project } from '../../core/types';
import { AUDIO_MODE_LABELS, formatSizeDims, resolvedAudioMode } from '../../core/shotPreflight';
import { REF_SLOT_LABELS, renderModeOf } from '../../core/refs';
import {
  RENDER_STAGES,
  RENDER_STAGE_LABEL,
  diffRenderInputsBetween,
  formatRenderElapsed,
  renderElapsedMs,
} from '../../core/render';
import type { RenderInputDiff, RenderJobView, RenderRefView, RenderTakeView } from '../../core/render';
import { Btn, Spinner } from '../chrome/fields';
import { Icon } from '../chrome/icons';
import { errorMessage, toast } from '../chrome/Toast';
import { S, whenSaved } from '../state/store';
import { selectedShot } from '../state/shotSelection';
import { openEnvView, probeEnv } from '../state/env';
import { localPrefs, preflight, refreshPreflight } from '../state/preflight';
import { commit } from '../state/queue';
import {
  clearRenderQueue,
  clearRenderReuse,
  jobsForShot,
  linkRenderJob,
  loadRenderQueue,
  renderClock,
  renderLinkingJob,
  renderPreview,
  renderPreviewError,
  renderPreviewLoading,
  renderQueueJobId,
  renderQueueLoading,
  renderQueueView,
  renderQueueError,
  renderRetryingArchive,
  renderReuse,
  renderSubmitting,
  retryRenderArchive,
  selectTakeForShot,
  setRenderReuse,
  showEnhanceCandidates,
  submitRender,
  takesForShot,
  refreshRenderPreview,
} from '../state/render';
import { useThumb } from '../state/assets';
import { VideoPlayer } from './VideoPlayer';
import { scrollToPreflight } from './PreflightCard';
import { openEnhanceDialog } from './EnhanceDialog';

/** Absolute save location of an archived take, derived from the open project file (Round 13). */
function takeSavedPath(file: string): string {
  const projectFile = S.projectPath.value;
  if (!projectFile) return file;
  const sep = projectFile.includes('\\') ? '\\' : '/';
  const dir = projectFile.replace(/[\\/][^\\/]*$/, '');
  return `${dir}${sep}${file.split('/').join(sep)}`;
}

function takeAsset(take: RenderTakeView): Asset {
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

function InputDiff({ diff, takeId }: { diff: RenderInputDiff[]; takeId?: string }) {
  if (!diff.length) return null;
  return (
    <div class="render-diff" data-take-input-diff={takeId}>
      <div class="small render-diff-head">
        <b>按旧输入生成：</b>这一版保留提交时的内容；镜头后来改动过，下面是对比。
      </div>
      {diff.map((d) => (
        <div key={d.field} class="render-diff-row" data-diff-field={d.field}>
          <span class="render-diff-field">{d.label}</span>
          <div class="render-diff-values">
            <div class="render-diff-before" data-diff-before>
              <span class="muted">当时</span> {d.before}
            </div>
            <div class="render-diff-after" data-diff-after>
              <span class="muted">现在</span> {d.after}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

type DiffFieldAttr = 'data-version-diff-field' | 'data-reuse-diff-field';

function DiffRows({
  diff,
  beforeLabel,
  afterLabel,
  fieldAttr,
}: {
  diff: RenderInputDiff[];
  beforeLabel: string;
  afterLabel: string;
  fieldAttr: DiffFieldAttr;
}) {
  return (
    <>
      {diff.map((d) => (
        <div key={d.field} class="render-diff-row" {...({ [fieldAttr]: d.field } as Record<string, string>)}>
          <span class="render-diff-field">{d.label}</span>
          <div class="render-diff-values">
            <div class="render-diff-before">
              <span class="muted">{beforeLabel}</span> {d.before}
            </div>
            <div class="render-diff-after">
              <span class="muted">{afterLabel}</span> {d.after}
            </div>
          </div>
        </div>
      ))}
    </>
  );
}

/** Round 14: parameter differences between this take and the selected/previous version. */
function VersionDiff({ diff, takeId, version, baseVersion }: { diff: RenderInputDiff[]; takeId: string; version: number; baseVersion: number }) {
  if (!diff.length) {
    return (
      <div class="small muted render-version-same" data-take-version-same={takeId}>
        与 V{baseVersion} 的输入参数完全相同（只换了实际种子/成片）。
      </div>
    );
  }
  return (
    <div class="render-diff render-version-diff" data-take-version-diff={takeId}>
      <div class="small render-diff-head">
        <b>
          与 V{baseVersion} 相比：
        </b>
        这一版的输入参数有哪些不同。
      </div>
      <DiffRows diff={diff} beforeLabel={`V${baseVersion}`} afterLabel={`V${version}`} fieldAttr="data-version-diff-field" />
    </div>
  );
}

/** Round 14: differences between a reused take's frozen params and the shot's current input. */
function ReuseDiff({ diff, baseVersion }: { diff: RenderInputDiff[]; baseVersion: string }) {
  return (
    <div class="render-diff render-reuse-diff" data-render-reuse-diff>
      <div class="small render-diff-head">
        <b>与镜头当前内容相比：</b>本次沿用 {baseVersion} 当时的参数送出；左列是 {baseVersion} 的值，右列是镜头现在的值。
      </div>
      <DiffRows diff={diff} beforeLabel={baseVersion} afterLabel="镜头现在" fieldAttr="data-reuse-diff-field" />
    </div>
  );
}

function ReviewRefRow({ refView, index, project }: { refView: RenderRefView; index: number; project: Project }) {
  const asset = project.assets[refView.assetId];
  const image = asset && asset.kind === 'image' ? asset : undefined;
  const { url } = useThumb(image);
  const dims = refView.width && refView.height ? `${refView.width}×${refView.height}` : '';
  const kb = `${Math.max(1, Math.round(refView.bytes / 1024))} KB`;
  return (
    <li class="render-ref-row" data-review-ref-row data-ref-asset={refView.assetId} data-ref-order={index}>
      <span class="ref-order num" title="送出顺序">
        {index}
      </span>
      <span class="render-ref-thumb" aria-hidden="true">
        {url ? <img src={url} alt="" /> : <Icon name="image" size={14} />}
      </span>
      <span class="render-ref-slot">{REF_SLOT_LABELS[refView.slot]}</span>
      <span class="render-ref-name ellipsis" title={refView.name}>
        {asset?.label || refView.name}
      </span>
      <span class="small muted num render-ref-meta">{[dims, kb].filter(Boolean).join(' · ')}</span>
    </li>
  );
}

function ReviewRefs({ refs, project }: { refs: RenderRefView[]; project: Project }) {
  if (!refs.length) return null;
  return (
    <div class="render-refs" data-review-refs>
      <div class="shot-panel-label">
        普通参考 · 按顺序送出 <span class="small muted">（不是精确起始帧）</span>
      </div>
      <ol class="render-ref-list">
        {refs.map((r, i) => (
          <ReviewRefRow key={`${r.assetId}-${i}`} refView={r} index={i + 1} project={project} />
        ))}
      </ol>
    </div>
  );
}

function StageSteps({ job }: { job: RenderJobView }) {
  const curIdx = job.stage === 'failed' ? -1 : RENDER_STAGES.indexOf(job.stage);
  return (
    <ol class="render-steps" data-render-steps>
      {RENDER_STAGES.map((stage, idx) => {
        const state =
          job.stage === 'failed'
            ? 'is-failed'
            : idx < curIdx
              ? 'is-done'
              : idx === curIdx
                ? stage === 'ready'
                  ? 'is-ready'
                  : 'is-current'
                : 'is-todo';
        return (
          <li key={stage} class={`render-step ${state}`} data-render-step={stage} data-step-state={state.replace(/^is-/, '')}>
            <span class="render-step-dot" aria-hidden="true" />
            <span>{RENDER_STAGE_LABEL[stage]}</span>
          </li>
        );
      })}
    </ol>
  );
}

function QueueLinker({ job }: { job: RenderJobView }) {
  const mine = renderQueueJobId.value === job.id;
  const queue = mine ? renderQueueView.value : null;
  const loading = mine && renderQueueLoading.value;
  const queueErr = mine ? renderQueueError.value : null;
  const linking = renderLinkingJob.value === job.id;
  const [manualId, setManualId] = useState('');
  const link = (taskId: string) => {
    if (!taskId.trim() || linking) return;
    void linkRenderJob(job.id, taskId);
  };
  return (
    <div class="render-unknown-actions">
      <div class="row wrap render-unknown-buttons">
        <Btn sm kind="outline" icon="refresh" data-render-queue-open onClick={() => void loadRenderQueue(job.id)} disabled={loading}>
          {loading ? '正在读 Studio 队列…' : '查看 Studio 队列（只读）'}
        </Btn>
        {queue && (
          <Btn sm kind="ghost" data-render-queue-close onClick={() => clearRenderQueue()}>
            收起队列
          </Btn>
        )}
      </div>
      {queueErr && <div class="callout danger small">{queueErr}</div>}
      {queue && (
        <div class="render-queue" data-render-queue-list>
          {!queue.reachable ? (
            <div class="callout warn small">{queue.message ?? '暂时读不到 Studio 队列'}</div>
          ) : (
            <>
              <div class="small muted render-queue-summary">
                Studio 队列：活动 {queue.activeId ? 1 : 0} 个，等待 {queue.pendingCount} 个。插件不会改队列、不会重发；请找到对应的任务再点「关联这个任务」。
              </div>
              {queue.tasks.length === 0 ? (
                <div class="callout warn small" data-render-queue-empty>
                  Studio 队列现在是空的。任务可能已经进入历史记录（去 Studio 历史里对照编号/文案），或者当时根本没被受理；无论如何插件都不会自动重发。
                </div>
              ) : (
                <ul class="render-queue-tasks">
                  {queue.tasks.map((t) => (
                    <li key={t.id} class="render-queue-task" data-queue-task={t.id}>
                      <div class="render-queue-task-main">
                        <span class="render-queue-id num">{t.id}</span>
                        <span class="badge neutral">{t.status}</span>
                        <span class="small muted">{t.kind}</span>
                      </div>
                      {t.promptExcerpt && <div class="small render-queue-prompt">{t.promptExcerpt}</div>}
                      <Btn
                        sm
                        kind="outline"
                        data-render-queue-link={t.id}
                        disabled={linking}
                        onClick={() => link(t.id)}
                      >
                        {linking ? '正在关联…' : '关联这个任务'}
                      </Btn>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
          <div class="render-queue-manual">
            <input
              class="input"
              data-render-link-input
              placeholder="也可以手动输入 Studio 任务编号…"
              value={manualId}
              onInput={(e) => setManualId((e.currentTarget as HTMLInputElement).value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') link(manualId);
              }}
            />
            <Btn sm kind="primary" data-render-link-submit disabled={linking || !manualId.trim()} onClick={() => link(manualId)}>
              人工关联
            </Btn>
          </div>
        </div>
      )}
    </div>
  );
}

function JobCard({ job }: { job: RenderJobView }) {
  // reading the clock signal re-renders active cards once a second (elapsed only)
  const now = renderClock.value;
  const elapsed = renderElapsedMs(job, now);
  const retrying = renderRetryingArchive.value === job.id;
  const lookupNote = job.problem === 'task_not_found' || job.problem === 'studio_unreachable' ? job.problemNote : null;
  const badgeClass = job.stage === 'ready' ? 'ok' : job.stage === 'failed' || job.stage === 'unknown' || job.stage === 'archive_failed' ? 'bad' : 'neutral';
  const derived = job.derive ?? null;
  const sourceLabel = derived?.sourceVersion != null ? `V${derived.sourceVersion}` : '原片';
  return (
    <div
      class={`render-job is-${job.stage}`}
      data-render-job={job.id}
      data-render-job-shot={job.shotId}
      data-render-stage={job.stage}
      data-render-active={job.active ? '1' : '0'}
      data-render-problem={job.problem ?? ''}
      data-render-job-derive={derived?.kind ?? ''}
      aria-live="polite"
    >
      <div class="render-job-head">
        <span class="render-job-title">
          {job.active ? <Spinner size={12} /> : <Icon name={job.stage === 'failed' || job.stage === 'unknown' || job.stage === 'archive_failed' ? 'alert' : 'check'} size={13} />}
          <span>{derived ? `镜头 ${job.displayNo} · ${derived.kindLabel}任务` : `镜头 ${job.displayNo} · 出片任务`}</span>
          <span class={`badge ${badgeClass}`} data-render-stage-label>
            {RENDER_STAGE_LABEL[job.stage]}
          </span>
          {derived && (
            <span class="badge info" data-render-job-derive-badge>
              增强 · {derived.kindLabel}
            </span>
          )}
          {job.needsReview && (
            <span class="badge warn" data-job-review-badge>
              需复核
            </span>
          )}
          {job.inputStale && job.stage === 'ready' && (
            <span class="badge warn" data-job-stale-badge>
              按旧输入生成
            </span>
          )}
        </span>
        <span class="small muted num" data-render-elapsed>
          已用 {formatRenderElapsed(elapsed)}
        </span>
      </div>

      {derived && (
        <div class="small muted render-job-derive" data-render-job-derive-info>
          {derived.kindLabel} · {derived.summary} · 来自 {sourceLabel}（原片保留，不自动替换当前选用）
        </div>
      )}

      {job.taskId && (
        <div class="small muted render-job-source" data-render-job-source>
          <span class="num" data-render-task-id>
            Studio 任务 {job.taskId}
          </span>
          {job.studioVersion ? <span data-render-studio-version> · Studio v{job.studioVersion}</span> : null}
          {job.seed != null ? <span class="num"> · 种子 {job.seed}</span> : null}
        </div>
      )}

      {(job.stage === 'checking' || job.stage === 'queued' || job.stage === 'generating' || job.stage === 'saving' || job.stage === 'ready') && <StageSteps job={job} />}

      {job.stage === 'unknown' && (
        <>
          <div class="callout warn render-job-error" role="alert" data-render-unknown data-render-error>
            {job.error ?? '发送结果未知：请求已经发出，但没拿到任务编号；不会自动重发。'}
          </div>
          <p class="small muted render-job-note">
            这一步只允许核对：可以看 Studio 队列，找到对应任务后人工关联任务编号；插件不会在后台重发，也不会去停别人的任务。
          </p>
          <QueueLinker job={job} />
        </>
      )}

      {job.stage === 'archive_failed' && (
        <>
          <div class="callout danger render-job-error" role="alert" data-render-error data-render-archive-failed>
            {job.error ?? '视频已生成，但归档失败'}
          </div>
          <p class="small muted render-job-note">
            视频已经在 Studio 里生成好了，只是保存进工程目录没成功（比如复制中断或磁盘空间不足）。这里只重试保存，不会重新生成视频。
            {job.archiveAttempts > 0 ? `（已尝试保存 ${job.archiveAttempts} 次）` : ''}
          </p>
          <div class="row wrap render-unknown-buttons">
            <Btn sm kind="primary" icon="refresh" data-render-retry-archive disabled={retrying} onClick={() => void retryRenderArchive(job.id)}>
              {retrying ? '正在重新保存…' : '只重试归档（不重新生成）'}
            </Btn>
          </div>
        </>
      )}

      {job.stage === 'failed' && (
        <div class="callout danger render-job-error" role="alert" data-render-error>
          {job.error ?? '生成失败'}
        </div>
      )}

      {lookupNote && job.active && (
        <div class="callout warn small render-lookup-note" data-render-lookup-note>
          {lookupNote}
        </div>
      )}

      {job.stage === 'ready' && (
        <>
          <p class="small muted render-job-note" data-render-ready-note>
            {derived
              ? `增强候选已归档（来自 ${sourceLabel}，不会自动替换已选版本）；原片仍保留在候选里。`
              : '原片已归档到候选（不会自动替换已选版本）；可以在下面查看、播放，保存位置见候选卡。'}
          </p>
          {job.needsReview && job.reviewNote && (
            <div class="callout warn small" data-job-review-note>
              {job.reviewNote}
            </div>
          )}
          {job.inputStale && <InputDiff diff={job.inputDiff} />}
        </>
      )}

      {job.active && (
        <p class="small muted render-job-note">
          只显示阶段和耗时，不报虚假百分比。切到别的镜继续写不会打断它。取消任务请到 Tela Studio 的任务队列里操作——插件不会代你取消，避免队列切换瞬间停错任务。
        </p>
      )}
    </div>
  );
}

function TakeCard({
  take,
  version,
  selected,
  previewing,
  baseTake,
  baseVersion,
  onPreview,
  onPreviewSource,
  onSelect,
  onReuse,
}: {
  take: RenderTakeView;
  version: number;
  selected: boolean;
  previewing: boolean;
  baseTake: RenderTakeView | null;
  baseVersion: number | null;
  onPreview: () => void;
  onPreviewSource: (takeId: string) => void;
  onSelect: (takeId: string | null) => void;
  onReuse: () => void;
}) {
  const asset = takeAsset(take);
  const derived = take.derive ?? null;
  const when = take.archivedAt ? new Date(take.archivedAt) : null;
  const timeText = when && !Number.isNaN(when.getTime()) ? `${String(when.getHours()).padStart(2, '0')}:${String(when.getMinutes()).padStart(2, '0')}` : '';
  const savedPath = takeSavedPath(take.file);
  const status = selected ? 'selected' : previewing ? 'previewing' : 'new';
  const badgeText = selected ? '当前选用' : previewing ? '正在预览' : '新候选';
  const badgeClass = selected ? 'ok' : previewing ? 'info' : 'neutral';
  const srcLabel = derived?.sourceVersion != null ? `V${derived.sourceVersion}` : '原片';
  const diffVsBase = !derived && baseTake ? diffRenderInputsBetween(baseTake.input, take.input) : null;
  return (
    <div
      class={`render-take${selected ? ' is-selected' : ''}${previewing ? ' is-previewing' : ''}${derived ? ' is-derived' : ''}`}
      data-take-card={take.id}
      data-take-shot={take.shotId}
      data-take-version={version}
      data-take-selected={selected ? '1' : '0'}
      data-take-previewing={previewing ? '1' : '0'}
      data-take-available={take.available ? '1' : '0'}
      data-take-stale={take.inputStale ? '1' : '0'}
      data-take-derived={derived ? derived.kind : ''}
    >
      <div class="render-take-head">
        <span class="render-take-title" data-take-version-label>
          V{version}
        </span>
        <span class={`badge ${badgeClass}`} data-take-badge data-take-status={status}>
          {badgeText}
        </span>
        {selected && previewing && (
          <span class="badge neutral" data-take-preview-badge>
            正在预览
          </span>
        )}
        {derived && (
          <span class="badge info" data-take-derived-badge>
            增强 · {derived.kindLabel} · 来自 {srcLabel}
          </span>
        )}
        {!take.available && (
          <span class="badge bad" data-take-missing-badge>
            原片文件缺失
          </span>
        )}
        {take.inputStale && (
          <span class="badge warn" data-take-stale-badge>
            按旧输入生成
          </span>
        )}
        {take.needsReview && (
          <span class="badge warn" data-take-review-badge>
            需复核
          </span>
        )}
        <span class="small muted render-take-time num">{timeText}</span>
      </div>
      <VideoPlayer asset={asset} mediaKind="take" />
      <div class="render-take-meta small muted" data-take-meta>
        <span class="num">时长 {take.duration != null ? `${take.duration} 秒` : '—'}</span>
        <span class="num">种子 {take.seed != null ? take.seed : '—'}</span>
        <span class="ellipsis" title={take.modelLabel}>
          {take.modelLabel}
        </span>
      </div>
      {derived ? (
        <div class="render-take-provenance small muted" data-take-provenance>
          <span data-take-derived-summary>
            增强 · {derived.kindLabel} · {derived.summary} · 来自 {srcLabel}
          </span>
          {take.taskId && (
            <span class="num" data-take-task>
              Studio 任务 {take.taskId}
            </span>
          )}
          {take.studioVersion && <span data-take-studio>Studio v{take.studioVersion}</span>}
          <span data-take-original-kept>
            原片 {srcLabel} 仍保留{derived.sourceAvailable ? '' : '（原片文件缺失）'}
          </span>
        </div>
      ) : (
        <div class="render-take-provenance small muted" data-take-provenance>
          {take.taskId && (
            <span class="num" data-take-task>
              Studio 任务 {take.taskId}
            </span>
          )}
          {take.studioVersion && <span data-take-studio>Studio v{take.studioVersion}</span>}
          {take.input.firstFrame && (
            <span class="ellipsis" title={take.input.firstFrame.name} data-take-frame>
              首帧 {take.input.firstFrame.name}
            </span>
          )}
          {take.input.lastFrame && (
            <span class="ellipsis" title={take.input.lastFrame.name} data-take-last-frame>
              尾帧 {take.input.lastFrame.name}
            </span>
          )}
          {take.input.renderMode === 'multiref' && (
            <span class="ellipsis" title={(take.input.refs ?? []).map((r) => `${REF_SLOT_LABELS[r.slot]}·${r.name}`).join(' → ')} data-take-refs>
              多参考 {take.input.refs?.length ?? 0} 张
            </span>
          )}
        </div>
      )}
      <div class="render-take-saved small" data-take-saved title={savedPath}>
        保存位置：<span class="num">{savedPath}</span>
      </div>
      <div class="row wrap render-take-actions">
        {selected ? (
          <Btn sm kind="ghost" data-take-unselect={take.id} onClick={() => onSelect(null)}>
            取消选用
          </Btn>
        ) : (
          <Btn sm kind="primary" data-take-select={take.id} disabled={!take.available} onClick={() => onSelect(take.id)}>
            选用这版
          </Btn>
        )}
        <Btn sm kind="outline" data-take-preview={take.id} onClick={onPreview}>
          {previewing && !selected ? '正在预览' : '预览这版'}
        </Btn>
        {derived ? (
          <Btn
            sm
            kind="outline"
            data-take-view-source={take.id}
            disabled={!derived.sourceAvailable}
            onClick={() => onPreviewSource(derived.sourceTakeId)}
          >
            看原片 {srcLabel}
          </Btn>
        ) : (
          <Btn sm kind="soft" data-take-reuse={take.id} disabled={!take.available} onClick={onReuse}>
            按这版参数再出一版
          </Btn>
        )}
        <Btn sm kind="soft" data-take-dub={take.id} disabled={!take.available} onClick={() => openEnhanceDialog(take.shotId, take.id, 'dub')}>
          配音…
        </Btn>
        <Btn sm kind="soft" data-take-upscale={take.id} disabled={!take.available} onClick={() => openEnhanceDialog(take.shotId, take.id, 'upscale')}>
          放大…
        </Btn>
      </div>
      {derived && (
        <div class="callout small render-derived-note" data-take-derived-note>
          增强候选：由原片 {srcLabel} 派生，原片仍在候选里；选用它需要手动点「选用这版」，粗剪导出只跟随你选用的版本。
        </div>
      )}
      {take.needsReview && take.reviewNote && (
        <div class="callout warn small" data-take-review-note>
          {take.reviewNote}
        </div>
      )}
      {!derived && take.inputStale && <InputDiff diff={take.inputDiff} takeId={take.id} />}
      {!derived && baseTake && baseVersion != null && diffVsBase && (
        <VersionDiff diff={diffVsBase} takeId={take.id} version={version} baseVersion={baseVersion} />
      )}
    </div>
  );
}

export function RenderPanel({ shotId, shotNo }: { shotId: string; shotNo: string }) {
  const project = S.project.value;
  const sel = selectedShot.value;
  const shot = project?.shots[shotId];
  const pf = preflight.value && preflight.value.shotId === shotId ? preflight.value : null;
  const preview = renderPreview.value && renderPreview.value.shotId === shotId ? renderPreview.value : null;
  const loadingPreview = renderPreviewLoading.value;
  const previewError = renderPreviewError.value;
  const submitting = renderSubmitting.value;
  // Round 21: dub/upscale jobs are shown separately and never block the single-shot 「生成视频」 gate
  const allJobs = jobsForShot(shotId);
  const jobs = allJobs.filter((j) => !j.derive);
  const enhJobs = allJobs.filter((j) => !!j.derive).slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const activeJobs = jobs.filter((j) => j.active);
  const activeJob = activeJobs[0] ?? null;
  const unknownJobs = jobs.filter((j) => j.stage === 'unknown');
  const unknownJob = unknownJobs[0] ?? null;
  const unresolvedJobs = jobs.filter((j) => j.stage === 'unknown' || j.stage === 'archive_failed');
  const latestTerminal = jobs
    .filter((j) => !j.active && j.stage !== 'unknown' && j.stage !== 'archive_failed')
    .slice()
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  const shownJobs = activeJob
    ? [...activeJobs, ...unresolvedJobs.filter((j) => !activeJobs.some((a) => a.id === j.id))]
    : unresolvedJobs.length
      ? unresolvedJobs
      : latestTerminal
        ? [latestTerminal]
        : [];
  const takes = takesForShot(shotId)
    .slice()
    .sort((a, b) => a.archivedAt.localeCompare(b.archivedAt) || a.id.localeCompare(b.id));
  const frameAsset = preview?.input.firstFrame ? project?.assets[preview.input.firstFrame.assetId] : undefined;
  const lastFrameAsset = preview?.input.lastFrame ? project?.assets[preview.input.lastFrame.assetId] : undefined;

  const { url: frameUrl } = useThumb(frameAsset && frameAsset.kind === 'image' ? frameAsset : undefined);
  const { url: lastFrameUrl } = useThumb(lastFrameAsset && lastFrameAsset.kind === 'image' ? lastFrameAsset : undefined);
  const [busy, setBusy] = useState(false);
  const clickRef = useRef(false);
  const [previewPick, setPreviewPick] = useState<string | null>(null);
  // Round 14: switching shots returns the preview to that shot's selected version (never another shot's pick)
  useEffect(() => {
    setPreviewPick(null);
  }, [shotId]);
  const previewForShot = preview && preview.shotId === shotId;

  const onGenerate = async () => {
    if (clickRef.current || submitting || activeJob || unknownJob || !sel || !project) return;
    clickRef.current = true;
    setBusy(true);
    try {
      // round 12: finish saving the last keystrokes first, then re-check the frozen input
      await whenSaved();
      const report = await probeEnv();
      if (!report || !report.ready) {
        openEnvView({ fromShotNo: shotNo });
        return;
      }
      if (shot && renderModeOf(shot) === 'fl2va' && !shot.firstFrame) {
        toast('环境已就绪；这一镜还没有首帧，请先选择首帧（或切到多参考生成）');
        void refreshPreflight(shotId);
        scrollToPreflight();
        return;
      }
      const currentPf = await refreshPreflight(shotId);
      if (!currentPf) {
        toast('这一镜的预检没有完成，请在预检卡片里重新预检');
        scrollToPreflight();
        return;
      }
      if (!currentPf.ready) {
        const kind = currentPf.nextStep.action?.kind;
        if (kind === 'open-env' || kind === 'open-model-plan') {
          openEnvView({ fromShotNo: shotNo });
          return;
        }
        toast(`环境已就绪；这一镜还不能跑：${currentPf.headline.replace(/^还不能跑：/, '')}`);
        scrollToPreflight();
        return;
      }
      // the review must exist before anything is submitted: always re-freeze after the wait above
      const readyPreview = await refreshRenderPreview(shotId);
      if (!readyPreview || readyPreview.shotId !== shotId) {
        toast('本次送出的内容还没核对完，请稍候再点生成', 'err');
        return;
      }
      const ok = await submitRender(shotId);
      if (ok) toast('已提交 1 个任务（检查中）；可以切到别的镜继续写，完成后这里会出现候选');
    } catch (e) {
      toast(errorMessage(e), 'err');
    } finally {
      clickRef.current = false;
      setBusy(false);
    }
  };

  if (!shot || !project) return null;
  const buttonLabel = busy ? '正在提交…' : activeJob ? '正在出片…' : unknownJob ? '待核对提交' : '生成视频';
  const disabled = busy || submitting || !!activeJob || !!unknownJob;
  const selectedTakeId = shot.selectedTakeId ?? null;
  const selectedIdx = takes.findIndex((t) => t.id === selectedTakeId);
  const selectedTake = selectedIdx >= 0 ? takes[selectedIdx] : null;
  const selectedDerived = selectedTake?.derive ?? null;
  const showEnhanced = showEnhanceCandidates.value;
  // when 增强显示 is off, derived candidates are hidden EXCEPT the selected one (so a chosen enhanced
  // version stays visible with its link back to the original); originals are always shown
  const visibleTakes = showEnhanced ? takes : takes.filter((t) => !t.derive || t.id === selectedTakeId);
  const hiddenDerivedCount = takes.length - visibleTakes.length;
  const baseTakeCount = takes.filter((t) => !t.derive).length;
  // preview is only a view choice: default to the selected version; with no selection nothing is
  // being previewed until the user clicks 「预览这版」 (new candidates stay 新候选)
  const previewTakeId = previewPick && takes.some((t) => t.id === previewPick) ? previewPick : selectedTake?.id ?? null;
  const reuse = renderReuse.value && renderReuse.value.shotId === shotId ? renderReuse.value : null;
  const reuseIdx = reuse ? takes.findIndex((t) => t.id === reuse.takeId) : -1;
  const reuseVersion = reuseIdx >= 0 ? reuseIdx + 1 : null;
  const onPreview = (takeId: string) => setPreviewPick(takeId);
  const onSelect = (takeId: string | null) => {
    // selecting/unselecting writes the op; preview simply follows the new selected version (null =
    // follow selection), so an undo/redo of the selection also returns the preview to the restored one
    if (selectTakeForShot(shotId, takeId)) setPreviewPick(null);
  };
  const onReuse = (takeId: string) => {
    const idx = takes.findIndex((t) => t.id === takeId);
    setPreviewPick(takeId);
    if (setRenderReuse(shotId, takeId)) {
      toast(`已选择复用 V${idx + 1} 的参数核对下一版；成片只作为新候选，不会替换当前选用`);
    }
  };
  const resolvedAudio = resolvedAudioMode(shot, localPrefs.value);
  const changeAudioMode = (next: AudioMode | null) => {
    if (next === null) {
      if (!shot.audioMode) return;
      const before = resolvedAudio;
      const changes = commit([{ op: 'update_shot', id: shotId, patch: { audioMode: null as unknown as AudioMode } }]);
      if (changes) {
        toast(`声音模式：${AUDIO_MODE_LABELS[before]} → 跟随本机偏好（${AUDIO_MODE_LABELS[localPrefs.value.audioMode]}）；只改这一镜，可撤销`);
      }
      return;
    }
    if (next === resolvedAudio && (shot.audioMode === next || !shot.audioMode)) return;
    const before = resolvedAudio;
    const changes = commit([{ op: 'update_shot', id: shotId, patch: { audioMode: next } }]);
    if (changes) {
      toast(`声音模式：${AUDIO_MODE_LABELS[before]} → ${AUDIO_MODE_LABELS[next]}；只改这一镜，可撤销`);
    }
  };

  return (
    <div class="render-panel" data-render-panel={shotId}>
      {pf && !pf.ready && !previewForShot && (
        <p class="small muted render-review-hint" data-render-review-hint>
          预检通过后，这里会显示本次实际送出的图、最终文案、时长、画幅、声音、模型和版本数量。
        </p>
      )}
      {pf && pf.ready && !previewForShot && (
        <div class="render-review-loading small muted" data-render-review-loading>
          {previewError ? (
            <>
              <span>本次核对没有完成：{previewError}</span>
              <Btn sm kind="outline" icon="refresh" onClick={() => void refreshRenderPreview(shotId)}>
                重新核对
              </Btn>
            </>
          ) : (
            <>
              {loadingPreview && <Spinner size={12} />}
              <span>正在核对本次送出的内容（只读，不启动任务）…</span>
            </>
          )}
        </div>
      )}
      {previewForShot && (
        <section
          class="render-review"
          data-render-review
          data-render-review-shot={shotId}
          data-render-digest={preview.digest.slice(0, 12)}
          aria-label="本次将送出"
        >
          <div class="render-review-head">
            <span class="shot-panel-label">本次将送出</span>
            <span class={`badge ${preview.input.renderMode === 'multiref' ? 'info' : 'neutral'}`} data-review-mode={preview.input.renderMode === 'multiref' ? 'multiref' : 'fl2va'}>
              {preview.input.renderMode === 'multiref' ? '多参考生成' : '按首帧开始'}
            </span>
            <span class="badge neutral" data-review-versions>
              {preview.input.versionCount} 版
            </span>
          </div>
          {preview.input.firstFrame ? (
            <div class="render-frame">
              <div class="render-frame-thumb" data-review-frame>
                {frameUrl ? <img src={frameUrl} alt="本次实际送出的首帧" data-review-frame-img /> : <Icon name="image" size={18} />}
              </div>
              <div class="render-frame-info">
                <div class="render-frame-name ellipsis" title={preview.input.firstFrame.name}>
                  {frameAsset?.label || preview.input.firstFrame.name || '首帧'}
                </div>
                <div class="small muted">
                  {[
                    preview.input.firstFrame.width && preview.input.firstFrame.height
                      ? `${preview.input.firstFrame.width}×${preview.input.firstFrame.height}`
                      : '',
                    `${Math.max(1, Math.round(preview.input.firstFrame.bytes / 1024))} KB`,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </div>
                <div class="small muted">首帧 · 精确起始帧，实际送出的图（内容已锁定）</div>
              </div>
            </div>
          ) : preview.input.renderMode === 'multiref' ? (
            <div class="callout small render-no-frame" data-review-no-frame>
              多参考生成：不使用首帧/尾帧（精确起始帧只属于按首帧开始）；下面按顺序送出普通参考图。
            </div>
          ) : null}
          {preview.input.lastFrame && (
            <div class="render-frame" data-review-last-frame>
              <div class="render-frame-thumb" data-review-last-frame-thumb>
                {lastFrameUrl ? <img src={lastFrameUrl} alt="本次实际送出的尾帧" data-review-last-frame-img /> : <Icon name="image" size={18} />}
              </div>
              <div class="render-frame-info">
                <div class="render-frame-name ellipsis" title={preview.input.lastFrame.name}>
                  {lastFrameAsset?.label || preview.input.lastFrame.name || '尾帧'}
                </div>
                <div class="small muted">
                  {[
                    preview.input.lastFrame.width && preview.input.lastFrame.height
                      ? `${preview.input.lastFrame.width}×${preview.input.lastFrame.height}`
                      : '',
                    `${Math.max(1, Math.round(preview.input.lastFrame.bytes / 1024))} KB`,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </div>
                <div class="small muted">尾帧 · 精确结束帧，实际送出的结束画面（可选，内容已锁定）</div>
              </div>
            </div>
          )}
          <ReviewRefs refs={preview.input.refs ?? []} project={project} />
          <div class="render-facts">
            <div class="render-fact render-fact-wide">
              <span>出片方式</span>
              <b data-review-mode-label>
                {preview.input.renderMode === 'multiref'
                  ? `多参考生成 · ${preview.input.refs?.length ?? 0} 张普通参考（按顺序；首帧/尾帧不送）`
                  : '按首帧开始 · 精确起始帧'}
              </b>
            </div>
            <div class="render-fact">
              <span>时长</span>
              <b class="num" data-review-duration>
                {preview.input.duration} 秒
              </b>
            </div>
            <div class="render-fact">
              <span>画幅</span>
              <b class="num" data-review-aspect>
                {preview.input.aspect}
              </b>
            </div>
            <div class="render-fact">
              <span>声音</span>
              <b data-review-audio>{AUDIO_MODE_LABELS[preview.input.audioMode]}</b>
            </div>
            <div class="render-fact">
              <span>版本数量</span>
              <b class="num" data-review-count>
                {preview.input.versionCount} 版
              </b>
            </div>
            <div class="render-fact render-fact-wide">
              <span>模型</span>
              <b data-review-model title={[preview.input.model?.checkpoint, preview.input.model?.lora].filter(Boolean).join(' + ')}>
                {preview.input.model?.label ?? '—'}
              </b>
            </div>
            <div class="render-fact render-fact-wide">
              <span>分辨率</span>
              <b class="num">
                {preview.input.size ? formatSizeDims(preview.input.size) : '—'}
                {preview.input.mp ? ` · ${preview.input.mp} MP` : ''}
                {preview.input.frames ? ` · ${preview.input.frames} 帧` : ''}
              </b>
            </div>
          </div>
          <div>
            <div class="shot-panel-label render-prompt-label">
              最终文案 <span class="muted small">（{preview.input.promptSource === 'manual' ? '手写提示词' : '按模板组合'}）</span>
            </div>
            <p class="render-prompt" data-review-prompt>
              {preview.input.prompt || '（空）'}
            </p>
          </div>
          <p class="small muted render-review-note" data-render-review-note>
            <span data-review-studio>已核对本机 Tela Studio{preview.studioVersion ? ` v${preview.studioVersion}` : ''}（版本在已核对范围）</span>；点「生成视频」只提交这 1 个任务，同一个核对记录不会重复下单。
          </p>
        </section>
      )}

      {reuse && (
        <div class="callout render-reuse" data-render-reuse={reuse.takeId}>
          <div class="row wrap render-reuse-head">
            <span class="small">
              <b>复用 V{reuseVersion ?? '?'} 参数再出一版</b>：本次沿用这版提交时的出片方式、首帧/参考图、文案、时长、画幅、声音、分辨率和模型；成片只作为新候选，不会自动替换当前选用。
            </span>
            <span class="spacer" />
            <Btn sm kind="ghost" data-render-reuse-cancel onClick={() => clearRenderReuse()}>
              取消复用
            </Btn>
          </div>
          {preview && previewForShot && preview.reuseTakeId === reuse.takeId ? (
            preview.reuseDiff.length > 0 ? (
              <ReuseDiff diff={preview.reuseDiff} baseVersion={`V${reuseVersion ?? '?'}`} />
            ) : (
              <div class="small muted" data-render-reuse-same>
                与镜头当前内容完全一致。
              </div>
            )
          ) : null}
        </div>
      )}

      <div
        class="render-sound-mode"
        data-render-sound
        data-sound-mode-resolved={resolvedAudio}
        data-sound-mode-shot={shot.audioMode ?? ''}
      >
        <span class="shot-panel-label">声音模式</span>
        <div class="render-sound-opts" role="radiogroup" aria-label="这一镜的声音模式">
          {(['generate', 'none'] as AudioMode[]).map((m) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={resolvedAudio === m}
              class={`render-sound-opt${resolvedAudio === m ? ' is-on' : ''}`}
              data-sound-mode-opt={m}
              onClick={() => changeAudioMode(m)}
            >
              {AUDIO_MODE_LABELS[m]}
            </button>
          ))}
          {shot.audioMode && (
            <button
              type="button"
              class="render-sound-opt render-sound-inherit"
              data-sound-mode-opt="inherit"
              onClick={() => changeAudioMode(null)}
            >
              跟随本机偏好（{AUDIO_MODE_LABELS[localPrefs.value.audioMode]}）
            </button>
          )}
        </div>
        <span class="small muted" data-render-sound-note>
          {shot.audioMode
            ? '这一镜单独设置（可撤销）；配音是候选卡上的独立按钮，不跟声音模式绑在一起。'
            : `跟随本机偏好（${AUDIO_MODE_LABELS[localPrefs.value.audioMode]}）；点一下可单独设置这一镜。`}
        </span>
      </div>

      <div class="shot-generate-row render-generate-row">
        <Btn
          kind="primary"
          icon={busy || activeJob ? undefined : 'video'}
          data-shot-generate
          data-render-generate
          disabled={disabled}
          onClick={() => void onGenerate()}
        >
          {buttonLabel}
        </Btn>
        <span class="small muted" data-render-generate-hint>
          {activeJob
            ? '这一镜的 1 个任务在跑；可以切到别的镜继续写，不会打断它。'
            : unknownJob
              ? '有一条提交待核对：请先看 Studio 队列并人工关联，避免重复下单；插件不会自动重发。'
              : reuse
                ? `正在复用 V${reuseVersion ?? '?'} 的参数；点「生成视频」只提交 1 次，成片作为新候选。`
                : '点「生成视频」只提交一次；会先等当前修改保存完、再核对本次将送出。'}
        </span>
      </div>

      {shownJobs.length > 0 && (
        <div class="render-jobs" data-render-jobs-shot={shotId}>
          {shownJobs.map((job) => (
            <JobCard key={job.id} job={job} />
          ))}
        </div>
      )}

      {enhJobs.length > 0 && (
        <div class="render-jobs render-enhance-jobs" data-enhance-jobs-shot={shotId}>
          {enhJobs.map((job) => (
            <JobCard key={job.id} job={job} />
          ))}
        </div>
      )}

      {selectedTakeId && takes.length === 0 && (
        <div class="render-selected small muted" data-selected-take-section data-selected-take={selectedTakeId}>
          正在读取已选版本…
        </div>
      )}
      {takes.length > 0 && selectedTake && (
        <div
          class="render-selected"
          data-selected-take-section
          data-selected-take={selectedTake.id}
          data-selected-take-derived={selectedDerived?.kind ?? ''}
        >
          <div class="render-takes-head">
            <span class="shot-panel-label">已选版本</span>
            <span class="badge ok" data-selected-take-badge>
              当前选用
            </span>
            {selectedDerived && (
              <span class="badge info" data-selected-derived-badge>
                增强 · {selectedDerived.kindLabel}
              </span>
            )}
            {selectedTake.needsReview && <span class="badge warn">需复核</span>}
          </div>
          <div class="small render-selected-main">
            <b data-selected-version-label>V{selectedIdx + 1}</b>
            <span class="num"> · 时长 {selectedTake.duration != null ? `${selectedTake.duration} 秒` : '—'}</span>
            <span class="num"> · 种子 {selectedTake.seed != null ? selectedTake.seed : '—'}</span>
            {selectedTake.taskId && <span class="num"> · Studio 任务 {selectedTake.taskId}</span>}
          </div>
          {selectedDerived && (
            <div class="small render-selected-derived" data-selected-derived-info>
              当前选用的是增强候选（{selectedDerived.kindLabel} · {selectedDerived.summary} · 来自{' '}
              {selectedDerived.sourceVersion != null ? `V${selectedDerived.sourceVersion}` : '原片'}）；原片仍保留在候选里，不会被替换。
            </div>
          )}
          <div class="small muted">
            {selectedDerived
              ? '已选成片在下面的候选卡里播放；原片和增强候选分开保存。选用记录写在工程里，可以撤销，也可以随时点「看原片」切回原片预览。'
              : '首帧图在上面「首帧」里，已选成片在下面的候选卡里播放，两者分开保存。选用记录写在工程里，可以撤销。'}
          </div>
          <div class="row wrap render-take-actions">
            {selectedDerived ? (
              <Btn
                sm
                kind="outline"
                data-selected-view-source={selectedTake.id}
                disabled={!selectedDerived.sourceAvailable}
                onClick={() => onPreview(selectedDerived.sourceTakeId)}
              >
                看原片 {selectedDerived.sourceVersion != null ? `V${selectedDerived.sourceVersion}` : ''}
              </Btn>
            ) : (
              <Btn sm kind="soft" data-selected-reuse={selectedTake.id} onClick={() => onReuse(selectedTake.id)}>
                按这版参数再出一版
              </Btn>
            )}
            <Btn sm kind="outline" data-selected-preview={selectedTake.id} onClick={() => onPreview(selectedTake.id)}>
              预览这版
            </Btn>
            <Btn sm kind="ghost" data-selected-unselect={selectedTake.id} onClick={() => onSelect(null)}>
              取消选用
            </Btn>
          </div>
        </div>
      )}
      {!selectedTake && !(selectedTakeId && takes.length === 0) && (
        <div class="render-selected" data-selected-take-section data-selected-take="">
          <div class="render-takes-head">
            <span class="shot-panel-label">已选版本</span>
            <span class="badge neutral" data-selected-take-badge>
              未选用
            </span>
          </div>
          <p class="small muted">
            {takes.length > 0
              ? '还没有选用版本。候选默认只预览，不会自动替换；点候选里的「选用这版」才写入工程（可以撤销）。'
              : '还没有选用版本；生成后的候选默认只预览，不会自动成为已选版本。'}
          </p>
        </div>
      )}
      {selectedTakeId && takes.length > 0 && !selectedTake && (
        <div class="callout warn small" data-selected-take-missing={selectedTakeId}>
          工程里记录的选用版本 {selectedTakeId} 不在当前镜头的候选列表里（候选账本里没有它）。可以重新选用一个候选。
        </div>
      )}

      {takes.length > 0 && (
        <div class="render-takes" data-render-takes data-render-takes-shot={shotId} data-enhance-shown={showEnhanced ? '1' : '0'}>
          <div class="render-takes-head">
            <span class="shot-panel-label">候选版本</span>
            <span class="render-takes-head-right">
              <span class="small muted">
                {takes.length} 个候选 · {selectedTake ? `已选 V${selectedIdx + 1}` : '未选'}
                {hiddenDerivedCount > 0 ? ` · 已隐藏 ${hiddenDerivedCount} 个增强` : ''}
              </span>
              <label
                class="render-enhance-toggle"
                title="显示或隐藏增强候选（配音 / 放大派生）；关掉后原片仍然保留"
              >
                <input
                  type="checkbox"
                  data-enhance-toggle
                  checked={showEnhanced}
                  onChange={(e) => {
                    showEnhanceCandidates.value = (e.currentTarget as HTMLInputElement).checked;
                  }}
                />
                <span>显示增强</span>
              </label>
            </span>
          </div>
          <p class="small muted render-takes-note">
            候选已归档，不会自动替换已选版本。点「预览这版」只切换预览；点「选用这版」才写入工程（可以撤销）。原片都保留在工程目录。
            想给某一版配音或放大：点那张候选卡上的「配音…」或「放大…」，会从这版派生一个增强新候选，原片和当前选用都不变。
          </p>
          {!showEnhanced && (
            <div class="callout small enhance-off-note" data-enhance-off-note>
              已关掉增强显示：隐藏 {hiddenDerivedCount} 个增强候选；{baseTakeCount} 个原片仍在，不会被替换。
              <Btn sm kind="ghost" data-enhance-show-again onClick={() => (showEnhanceCandidates.value = true)}>
                重新显示增强
              </Btn>
            </div>
          )}
          {visibleTakes.map((take) => {
            const i = takes.indexOf(take);
            const version = i + 1;
            const selected = take.id === selectedTakeId;
            const previewing = take.id === previewTakeId;
            let baseTake: RenderTakeView | null = null;
            if (!take.derive) {
              if (selectedTake && !selectedTake.derive && selectedTake.id !== take.id) baseTake = selectedTake;
              else if (selectedTake && selectedTake.derive) baseTake = null;
              else {
                for (let j = i - 1; j >= 0; j--) {
                  if (!takes[j].derive) {
                    baseTake = takes[j];
                    break;
                  }
                }
              }
            }
            const baseVersion = baseTake ? takes.indexOf(baseTake) + 1 : null;
            return (
              <TakeCard
                key={take.id}
                take={take}
                version={version}
                selected={selected}
                previewing={previewing}
                baseTake={baseTake}
                baseVersion={baseVersion}
                onPreview={() => onPreview(take.id)}
                onPreviewSource={(id) => onPreview(id)}
                onSelect={onSelect}
                onReuse={() => onReuse(take.id)}
              />
            );
          })}
        </div>
      )}
    </div>
  );
}
