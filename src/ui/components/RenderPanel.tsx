// Round 11 先用假 Studio 跑通一镜: the per-shot 出片 section inside 制作面板.
// Before submitting it shows the exact frozen input (actual first frame, final prompt, duration,
// aspect, audio, model, version count). One click submits once; stages + elapsed are shown in
// place (no invented percentages) and finished clips land below as 待选用 candidates.
import { useRef, useState } from 'preact/hooks';
import type { Asset } from '../../core/types';
import { AUDIO_MODE_LABELS, formatSizeDims } from '../../core/shotPreflight';
import {
  RENDER_STAGES,
  RENDER_STAGE_LABEL,
  formatRenderElapsed,
  renderElapsedMs,
} from '../../core/render';
import type { RenderJobView, RenderTakeView } from '../../core/render';
import { Btn, Spinner } from '../chrome/fields';
import { Icon } from '../chrome/icons';
import { errorMessage, toast } from '../chrome/Toast';
import { S } from '../state/store';
import { selectedShot } from '../state/shotSelection';
import { openEnvView, probeEnv } from '../state/env';
import { preflight, refreshPreflight } from '../state/preflight';
import {
  jobsForShot,
  renderClock,
  renderPreview,
  renderPreviewError,
  renderPreviewLoading,
  renderSubmitting,
  submitRender,
  takesForShot,
  refreshRenderPreview,
} from '../state/render';
import { useThumb } from '../state/assets';
import { VideoPlayer } from './VideoPlayer';
import { scrollToPreflight } from './PreflightCard';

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

function JobCard({ job }: { job: RenderJobView }) {
  // reading the clock signal re-renders active cards once a second (elapsed only)
  const now = renderClock.value;
  const elapsed = renderElapsedMs(job, now);
  return (
    <div
      class={`render-job is-${job.stage}`}
      data-render-job={job.id}
      data-render-job-shot={job.shotId}
      data-render-stage={job.stage}
      data-render-active={job.active ? '1' : '0'}
      aria-live="polite"
    >
      <div class="render-job-head">
        <span class="render-job-title">
          {job.active ? <Spinner size={12} /> : <Icon name={job.stage === 'failed' ? 'alert' : 'check'} size={13} />}
          <span>镜头 {job.displayNo} · 出片任务</span>
          <span class={`badge ${job.stage === 'failed' ? 'bad' : job.stage === 'ready' ? 'ok' : 'neutral'}`} data-render-stage-label>
            {RENDER_STAGE_LABEL[job.stage]}
          </span>
        </span>
        <span class="small muted num" data-render-elapsed>
          已用 {formatRenderElapsed(elapsed)}
        </span>
      </div>
      <StageSteps job={job} />
      {job.stage === 'failed' && (
        <div class="callout danger render-job-error" role="alert" data-render-error>
          {job.error ?? '任务失败'}
        </div>
      )}
      {job.stage === 'ready' && (
        <p class="small muted render-job-note" data-render-ready-note>
          已归档到候选（不会自动替换已选版本）；可以在下面查看或播放。
        </p>
      )}
      {job.active && <p class="small muted render-job-note">只显示阶段和耗时，不报虚假百分比。切到别的镜继续写不会打断它。</p>}
    </div>
  );
}

function TakeCard({ take, index }: { take: RenderTakeView; index: number }) {
  const asset = takeAsset(take);
  const when = take.archivedAt ? new Date(take.archivedAt) : null;
  const timeText = when && !Number.isNaN(when.getTime()) ? `${String(when.getHours()).padStart(2, '0')}:${String(when.getMinutes()).padStart(2, '0')}` : '';
  return (
    <div class="render-take" data-take-card={take.id} data-take-shot={take.shotId}>
      <div class="render-take-head">
        <span class="render-take-title">候选 {index + 1}</span>
        <span class="badge ok" data-take-badge>
          待选用
        </span>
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
  const jobs = jobsForShot(shotId);
  const activeJobs = jobs.filter((j) => j.active);
  const activeJob = activeJobs[0] ?? null;
  const latestTerminal = jobs
    .filter((j) => !j.active)
    .slice()
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  const shownJobs = activeJob ? activeJobs : latestTerminal ? [latestTerminal] : [];
  const takes = takesForShot(shotId).slice().sort((a, b) => a.archivedAt.localeCompare(b.archivedAt));
  const frameAsset = preview?.input.firstFrame ? project?.assets[preview.input.firstFrame.assetId] : undefined;
  const { url: frameUrl } = useThumb(frameAsset && frameAsset.kind === 'image' ? frameAsset : undefined);
  const [busy, setBusy] = useState(false);
  const clickRef = useRef(false);
  const previewForShot = preview && preview.shotId === shotId;

  const onGenerate = async () => {
    if (clickRef.current || submitting || activeJob || !sel || !project) return;
    clickRef.current = true;
    setBusy(true);
    try {
      const report = await probeEnv();
      if (!report || !report.ready) {
        openEnvView({ fromShotNo: shotNo });
        return;
      }
      if (!shot?.firstFrame) {
        toast('环境已就绪；这一镜还没有首帧，请先选择首帧');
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
      // the review must exist before anything is submitted: it shows the exact frozen input
      let readyPreview = renderPreview.value;
      if (!readyPreview || readyPreview.shotId !== shotId) readyPreview = await refreshRenderPreview(shotId);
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
  const buttonLabel = busy ? '正在提交…' : activeJob ? '正在出片…' : '生成视频';
  const disabled = busy || submitting || !!activeJob;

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
            <span class="badge neutral" data-review-versions>
              {preview.input.versionCount} 版
            </span>
          </div>
          <div class="render-frame">
            <div class="render-frame-thumb" data-review-frame>
              {frameUrl ? <img src={frameUrl} alt="本次实际送出的首帧" data-review-frame-img /> : <Icon name="image" size={18} />}
            </div>
            <div class="render-frame-info">
              <div class="render-frame-name ellipsis" title={preview.input.firstFrame?.name}>
                {frameAsset?.label || preview.input.firstFrame?.name || '首帧'}
              </div>
              <div class="small muted">
                {preview.input.firstFrame
                  ? [
                      preview.input.firstFrame.width && preview.input.firstFrame.height
                        ? `${preview.input.firstFrame.width}×${preview.input.firstFrame.height}`
                        : '',
                      `${Math.max(1, Math.round(preview.input.firstFrame.bytes / 1024))} KB`,
                    ]
                      .filter(Boolean)
                      .join(' · ')
                  : '首帧不可用'}
              </div>
              <div class="small muted">实际送出的图（内容已锁定）</div>
            </div>
          </div>
          <div class="render-facts">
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
          <p class="small muted render-review-note">点「生成视频」只提交这 1 个任务；同一个核对记录不会重复下单。</p>
        </section>
      )}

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
        <span class="small muted">
          {activeJob
            ? '这一镜的 1 个任务在跑；可以切到别的镜继续写，不会打断它。'
            : '点「生成视频」只提交一次；提交前请先核对上面的本次将送出。'}
        </span>
      </div>

      {shownJobs.length > 0 && (
        <div class="render-jobs" data-render-jobs-shot={shotId}>
          {shownJobs.map((job) => (
            <JobCard key={job.id} job={job} />
          ))}
        </div>
      )}

      {takes.length > 0 && (
        <div class="render-takes" data-render-takes data-render-takes-shot={shotId}>
          <div class="render-takes-head">
            <span class="shot-panel-label">候选版本</span>
            <span class="small muted">{takes.length} 个候选 · 待选用</span>
          </div>
          <p class="small muted render-takes-note">候选已归档，不会自动替换已选版本。</p>
          {takes.map((take, i) => (
            <TakeCard key={take.id} take={take} index={i} />
          ))}
        </div>
      )}
    </div>
  );
}
