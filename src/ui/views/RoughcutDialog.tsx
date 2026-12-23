// Round 16 粗剪导出 dialog: first show the inspectable selection checklist (frame size, fps,
// audio, planned/actual duration, missing shots + warnings), then write exports/ only after an
// explicit click — and after acknowledging warnings when there are any. Originals never change.
import { useEffect, useState } from 'preact/hooks';
import type { RoughcutExportResult, RoughcutPlanView } from '../../core/roughcut';
import { formatFps, roughcutAspectLabel, roughcutFrameLabel } from '../../core/roughcut';
import { Btn, Spinner } from '../chrome/fields';
import { pushModal } from '../chrome/Modal';
import { errorMessage, toast } from '../chrome/Toast';
import { Icon } from '../chrome/icons';
import { call } from '../lib/transport';
import { S, episode } from '../state/store';
import { fmtSeconds } from '../lib/format';

function RoughcutForm({ close }: { close: () => void }) {
  const project = S.project.value;
  const ep = episode.value;
  const [plan, setPlan] = useState<RoughcutPlanView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<RoughcutExportResult | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  const load = async () => {
    if (!ep) return;
    setLoading(true);
    setError(null);
    try {
      const res = await call<{ plan: RoughcutPlanView }>('roughcut.plan', { episodeId: ep.id });
      setPlan(res.plan);
      setAck(false);
      setResult(null);
      setExportError(null);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ep?.id]);

  const runExport = async () => {
    if (!ep || !plan?.canExport || busy) return;
    if (plan.hasWarnings && !ack) return;
    setBusy(true);
    setExportError(null);
    try {
      const res = await call<RoughcutExportResult>('roughcut.export', {
        episodeId: ep.id,
        acknowledgeWarnings: plan.hasWarnings ? ack : true,
      });
      setResult(res);
      setPlan(res.plan);
      toast(res.copied ? '单镜粗剪已导出（复制原片，原文件未改动）' : '多镜粗剪已拼接导出（原片未改动）');
    } catch (e) {
      setExportError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <div class="row" data-roughcut-loading>
        <Spinner /> 正在检查选版清单…
      </div>
    );
  }
  if (error) {
    return (
      <div class="col" data-roughcut-dialog>
        <div class="callout danger" data-roughcut-error>
          {error}
        </div>
        <div class="row">
          <Btn kind="outline" icon="refresh" onClick={() => void load()}>
            重新检查
          </Btn>
        </div>
      </div>
    );
  }
  if (!plan) return null;

  const warnings = plan.issues.filter((i) => i.severity === 'warn');
  const infos = plan.issues.filter((i) => i.severity !== 'warn');

  return (
    <div class="col roughcut-dialog" data-roughcut-dialog data-roughcut-episode={plan.episodeId}>
      <div class="callout">
        先核对下面的选版清单：画幅、帧率、音轨、时长和缺镜都会标出来。点导出只会在项目的 <b>exports</b> 文件夹里生成成片副本和选版清单，原片不会改动。
      </div>

      <div class="roughcut-summary" data-roughcut-summary>
        <div class="roughcut-summary-item">
          <span class="small muted">集</span>
          <strong>{plan.episodeTitle || '本集'}</strong>
        </div>
        <div class="roughcut-summary-item">
          <span class="small muted">方式</span>
          <strong data-roughcut-method>
            {plan.singleClip
              ? '单镜直接复制原片'
              : plan.clips.length > 1
                ? `多镜拼接 → ${plan.targetWidth && plan.targetHeight ? `${plan.targetWidth}×${plan.targetHeight}` : '第一镜尺寸'} · ${formatFps(plan.targetFps)}`
                : '没有可导出的镜头'}
          </strong>
        </div>
        <div class="roughcut-summary-item">
          <span class="small muted">计划总长</span>
          <strong class="num" data-roughcut-planned>
            {fmtSeconds(plan.plannedSeconds)} 秒
          </strong>
        </div>
        <div class="roughcut-summary-item">
          <span class="small muted">实片总长</span>
          <strong class="num" data-roughcut-actual>
            {fmtSeconds(plan.actualSeconds)} 秒
          </strong>
        </div>
        <div class="roughcut-summary-item">
          <span class="small muted">缺镜</span>
          <strong class="num">
            <span data-roughcut-missing-count>{plan.missing.length}</span> 镜
            {plan.missing.length > 0 ? ` · 约 ${fmtSeconds(plan.missingSeconds)} 秒` : ''}
          </strong>
        </div>
      </div>

      {plan.issues.length > 0 && (
        <div class="col" style={{ gap: 4 }} data-roughcut-issues>
          {plan.issues.map((issue, i) => (
            <div
              key={`${issue.code}-${i}`}
              class={`roughcut-issue ${issue.severity === 'warn' ? 'is-warn' : 'is-info'}`}
              data-roughcut-issue
              data-roughcut-issue-code={issue.code}
              data-roughcut-issue-severity={issue.severity}
            >
              <Icon name={issue.severity === 'warn' ? 'alert' : 'info'} size={14} />
              <span>
                <b>{issue.severity === 'warn' ? '提醒' : '说明'}：</b>
                {issue.message}
              </span>
            </div>
          ))}
        </div>
      )}

      <div class="col" style={{ gap: 4 }}>
        <div class="field-label">选版清单（按剧本顺序）</div>
        <div class="roughcut-list" data-roughcut-list>
          <div class="roughcut-row roughcut-row-head">
            <span>镜号</span>
            <span>画面</span>
            <span>选用</span>
            <span>时长</span>
            <span>画幅</span>
            <span>帧率 / 音轨</span>
          </div>
          {plan.clips.map((clip) => (
            <div
              key={`${clip.shotId}-${clip.takeId}`}
              class="roughcut-row"
              data-roughcut-clip
              data-roughcut-shot={clip.shotId}
              data-roughcut-take={clip.takeId}
              data-roughcut-width={clip.width == null ? '' : String(clip.width)}
              data-roughcut-height={clip.height == null ? '' : String(clip.height)}
              data-roughcut-fps={clip.fps == null ? '' : String(clip.fps)}
              data-roughcut-audio={clip.hasAudio == null ? '' : clip.hasAudio ? '1' : '0'}
              data-roughcut-orientation={clip.orientation ?? ''}
              data-roughcut-planned={String(clip.plannedSeconds)}
              data-roughcut-actual={String(clip.actualSeconds)}
            >
              <span class="num">
                <b>{clip.shotNo}</b>
                <span class="small muted"> · {clip.sceneLabel || `第 ${clip.sceneNo} 场`}</span>
              </span>
              <span class="ellipsis" title={clip.title}>
                {clip.title}
              </span>
              <span>
                <span class="badge ok">已选 {clip.takeLabel}</span>
              </span>
              <span class="num small">
                计划 {fmtSeconds(clip.plannedSeconds)} / 实片 {fmtSeconds(clip.actualSeconds)} 秒
              </span>
              <span class="small">
                {roughcutFrameLabel(clip.width, clip.height, clip.orientation)}
                {clip.width && clip.height ? ` · ${roughcutAspectLabel(clip.width, clip.height)}` : ''}
              </span>
              <span class="small muted">
                {formatFps(clip.fps)} · {clip.hasAudio === true ? '有声' : clip.hasAudio === false ? '无声' : '音轨未知'}
              </span>
            </div>
          ))}
          {plan.missing.map((m) => (
            <div key={m.shotId} class="roughcut-row is-missing" data-roughcut-missing data-roughcut-missing-shot={m.shotId} data-roughcut-missing-reason={m.reason}>
              <span class="num">
                <b>{m.shotNo}</b>
                <span class="small muted"> · {m.sceneLabel || `第 ${m.sceneNo} 场`}</span>
              </span>
              <span class="col" style={{ gap: 1, minWidth: 0 }}>
                <span class="ellipsis" title={m.title}>
                  {m.title}
                </span>
                <span class="small muted">{m.message}</span>
              </span>
              <span>
                <span class="badge warn">缺镜</span>
              </span>
              <span class="num small">计划 {fmtSeconds(m.plannedSeconds)} 秒</span>
              <span class="small muted">—</span>
              <span class="small muted">—</span>
            </div>
          ))}
          {plan.clips.length === 0 && plan.missing.length === 0 && <div class="empty">这一集还没有镜头</div>}
        </div>
      </div>

      {plan.hasWarnings && (
        <label class="roughcut-ack">
          <input
            type="checkbox"
            class="checkbox-input"
            data-roughcut-ack
            checked={ack}
            onChange={(e) => setAck((e.currentTarget as HTMLInputElement).checked)}
            style={{ accentColor: 'var(--key)', width: 16, height: 16 }}
          />
          <span>
            我已看过上面的 {warnings.length} 条提醒（{warnings.map((w) => w.message.slice(0, 18)).join('；')}
            {warnings.length ? '…' : ''}），仍然按当前选版清单导出
          </span>
        </label>
      )}
      {infos.length > 0 && !plan.hasWarnings && (
        <div class="small muted">另有 {infos.length} 条说明，不影响导出。</div>
      )}

      <div class="row wrap">
        <Btn
          kind="primary"
          icon="download"
          data-roughcut-export
          disabled={busy || !plan.canExport || (plan.hasWarnings && !ack)}
          onClick={() => void runExport()}
        >
          {busy ? <Spinner size={14} /> : null}
          {busy ? '正在导出…' : plan.singleClip ? '导出单镜成片副本' : '拼接导出粗剪成片'}
        </Btn>
        <Btn kind="outline" icon="refresh" disabled={busy} onClick={() => void load()}>
          重新检查
        </Btn>
        <Btn kind="ghost" disabled={busy} onClick={close}>
          关闭
        </Btn>
        <span class="small muted">写入项目 exports 文件夹，文件名是英文。</span>
      </div>

      {exportError && (
        <div class="callout danger" data-roughcut-export-error>
          {exportError}
        </div>
      )}

      {result && (
        <div class="card roughcut-result" data-roughcut-result data-roughcut-copied={result.copied ? '1' : '0'}>
          <div class="card-body">
            <div class="row">
              <span class="badge ok">已导出</span>
              <span class="small muted">
                {result.copied ? '单镜直接复制（原片未改动）' : '多镜拼接（原片未改动）'} · 共 {result.files.length} 个文件
              </span>
            </div>
            {result.files.map((f) => (
              <div key={f.path} class="row small roughcut-file" data-roughcut-file data-roughcut-file-format={f.format} data-roughcut-file-path={f.path}>
                <Icon name={f.format === 'roughcut' ? 'video' : 'file-text'} size={14} />
                <span class="grow ellipsis" title={f.path}>
                  {f.path}
                </span>
                <button
                  type="button"
                  class="link"
                  onClick={() => void navigator.clipboard?.writeText(f.path).then(() => toast('路径已复制'))}
                >
                  复制路径
                </button>
              </div>
            ))}
            <div class="small muted">位置：{result.files[0]?.path.replace(/[\\/][^\\/]+$/, '')}</div>
          </div>
        </div>
      )}
      {project && (
        <div class="small faint">项目：{project.title || '未命名'} · 清单与成片都在本工程文件夹内。</div>
      )}
    </div>
  );
}

export function openRoughcutDialog() {
  if (!S.project.value) return;
  pushModal({
    title: '粗剪导出',
    size: 'lg',
    render: (close) => ({ body: <RoughcutForm close={close} /> }),
  });
}
