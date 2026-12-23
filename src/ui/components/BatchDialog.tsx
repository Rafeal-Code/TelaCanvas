// Round 20 整场批量: pick shots from one scene, review missing items/count/impact, then watch
// the sequential run (pause/resume, retry failed only) inside one modal. The batch keeps running
// server-side when the modal closes; the board card strip shows progress and quick controls.
import { useEffect, useState } from 'preact/hooks';
import { BATCH_STATUS_LABEL, isActiveBatchItem } from '../../core/batch';
import type { BatchItemView, BatchPlanShot, BatchView } from '../../core/batch';
import { formatFrameElapsed } from '../../core/frameGen';
import { RENDER_STAGE_LABEL } from '../../core/render';
import { RENDER_MODE_LABELS, renderModeOf } from '../../core/refs';
import { pushModal } from '../chrome/Modal';
import { Btn, Spinner } from '../chrome/fields';
import { S, whenSaved } from '../state/store';
import { batchActing, batchPlan, batchPlanError, batchPlanLoading, batchViews, clearBatchPlan, loadBatchPlan, pauseBatch, resumeBatch, retryFailedBatch, startBatch } from '../state/batch';
import { renderJobs } from '../state/render';
import { locateShot } from '../state/shotSelection';
import { fmtSeconds } from '../lib/format';

function shotDurationText(seconds: number): string {
  return `${fmtSeconds(seconds)} 秒`;
}

function checkClass(s: BatchPlanShot): string {
  if (!s.selectable) return 'batch-row is-locked';
  return 'batch-row';
}

function PlanRow({ shot, checked, disabled, onToggle }: { shot: BatchPlanShot; checked: boolean; disabled: boolean; onToggle: (on: boolean) => void }) {
  const modeLabel = RENDER_MODE_LABELS[renderModeOf({ renderMode: shot.renderMode })];
  const badge = shot.skipReason === 'running' ? '运行中' : shot.skipReason === 'needs_review' ? '待处理' : null;
  return (
    <div class={`${checkClass(shot)}${checked ? ' is-checked' : ''}`} data-batch-shot={shot.shotId} data-batch-default-selected={shot.defaultSelected ? '1' : '0'} data-batch-selectable={shot.selectable ? '1' : '0'} data-batch-skip-reason={shot.skipReason ?? ''}>
      <label class="batch-row-check">
        <input
          type="checkbox"
          data-batch-check={shot.shotId}
          checked={checked}
          disabled={!shot.selectable || disabled}
          onChange={(e) => onToggle((e.currentTarget as HTMLInputElement).checked)}
        />
        <span class="batch-row-main">
          <span class="batch-row-head">
            <span class="batch-row-no">{shot.displayNo}</span>
            <span class="batch-row-title" title={shot.summary}>{shot.summary}</span>
            <span class="badge neutral">{modeLabel}</span>
            {shot.hasSelectedTake && <span class="badge info" data-batch-badge="selected">已选版本</span>}
            {badge && (
              <span class="badge warn" data-batch-badge={shot.skipReason}>
                {badge}
              </span>
            )}
            {shot.selectable && !shot.preflightReady && (
              <span class="badge bad" data-batch-badge="missing">
                缺 {shot.missing.length} 项
              </span>
            )}
            {shot.selectable && shot.preflightReady && <span class="badge ok">可生成</span>}
            <span class="small muted num">{shotDurationText(shot.duration)}</span>
          </span>
          {shot.skipLabel && (
            <span class="small muted batch-row-skip" data-batch-skip-label>
              {shot.skipLabel}
            </span>
          )}
          {shot.missing.length > 0 && (
            <span class="batch-missing" data-batch-missing>
              {shot.missing.map((m) => (
                <span key={m.id} class="batch-missing-item" data-batch-missing-item>
                  <b>{m.label}</b>：{m.message}
                </span>
              ))}
            </span>
          )}
          {shot.warnings.length > 0 && <span class="small muted batch-row-warn">提醒：{shot.warnings.join('；')}</span>}
        </span>
      </label>
    </div>
  );
}

function BatchPlanView({ sceneId, close, onStarted }: { sceneId: string; close: () => void; onStarted: () => void }) {
  const plan = batchPlan.value;
  const loading = batchPlanLoading.value;
  const error = batchPlanError.value;
  const acting = batchActing.value === sceneId;
  const [checked, setChecked] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    let alive = true;
    clearBatchPlan();
    setChecked(new Set());
    void loadBatchPlan(sceneId).then((p) => {
      if (alive && p) setChecked(new Set(p.defaultSelectedIds));
    });
    return () => {
      alive = false;
    };
  }, [sceneId]);

  if (loading && !plan) {
    return (
      <div class="batch-dialog" data-batch-dialog>
        <div class="empty batch-loading" data-batch-plan-loading>
          <Spinner size={18} /> 正在逐镜核对缺项与可跑状态…
        </div>
      </div>
    );
  }
  if (error && !plan) {
    return (
      <div class="batch-dialog" data-batch-dialog>
        <div class="callout danger small" role="alert" data-batch-plan-error>
          {error}
        </div>
        <div class="row">
          <Btn kind="outline" icon="refresh" onClick={() => void loadBatchPlan(sceneId).then((p) => p && setChecked(new Set(p.defaultSelectedIds)))}>
            重新核对
          </Btn>
          <Btn kind="ghost" onClick={close}>
            关闭
          </Btn>
        </div>
      </div>
    );
  }
  if (!plan) return null;

  const checkedShots = plan.shots.filter((s) => checked.has(s.shotId));
  const ready = checkedShots.filter((s) => s.preflightReady && s.selectable);
  const missing = checkedShots.filter((s) => !s.preflightReady);
  const totalSeconds = Math.round(ready.reduce((n, s) => n + s.duration, 0) * 10) / 10;
  const defaultSkippedSelected = plan.shots.filter((s) => s.hasSelectedTake && !checked.has(s.shotId)).length;
  const defaultSkippedRunning = plan.shots.filter((s) => s.skipReason === 'running' && !checked.has(s.shotId)).length;
  const defaultSkippedNeedsReview = plan.shots.filter((s) => s.skipReason === 'needs_review' && !checked.has(s.shotId)).length;
  const canStart = ready.length > 0 && missing.length === 0 && !acting && !loading;

  const toggle = (shotId: string, on: boolean) => {
    setChecked((prev) => {
      const next = new Set(prev);
      if (on) next.add(shotId);
      else next.delete(shotId);
      return next;
    });
  };
  const submit = async () => {
    if (!canStart) return;
    await whenSaved();
    const b = await startBatch(sceneId, ready.map((s) => s.shotId));
    if (b) onStarted();
  };

  return (
    <div class="batch-dialog" data-batch-dialog data-batch-view="plan">
      <div class="callout small batch-intro">
        勾选要生成的镜头，{plan.sceneTitle ? `「${plan.sceneTitle}」` : '这一场'}的镜头会按顺序一镜一镜提交给 Studio：同一时间只跑 1 镜，每镜 1 版，不会自动替换已选版本，也不改工程文件。已选版本和运行中的镜头默认跳过；缺项镜头不会提交。暂停只停止排下一镜，不取消正在生成的那一镜，也不影响其他任务。
      </div>
      <div class="batch-list" data-batch-list>
        {plan.shots.map((shot) => (
          <PlanRow key={shot.shotId} shot={shot} checked={checked.has(shot.shotId)} disabled={acting} onToggle={(on) => toggle(shot.shotId, on)} />
        ))}
        {!plan.shots.length && <div class="empty">这一场还没有镜头。</div>}
      </div>
      <div class="batch-summary" data-batch-summary>
        <div class="row wrap batch-summary-head">
          <b data-batch-selected-count>已勾选 {checkedShots.length} 镜</b>
          <span class="small muted" data-batch-ready-count>
            可生成 {ready.length} 镜
          </span>
          <span class="small muted num" data-batch-total-seconds>
            成片合计 {shotDurationText(totalSeconds)}
          </span>
        </div>
        <div class="small batch-impact" data-batch-impact>
          预估影响：新建 <b>{ready.length}</b> 个生成任务 / <b>{ready.length}</b> 个候选（每镜 1 版）；按顺序一镜一镜跑，同一时间只占 1 个生成，不并行；完成后候选待选用，不自动替换。
        </div>
        {(defaultSkippedSelected > 0 || defaultSkippedRunning > 0 || defaultSkippedNeedsReview > 0 || plan.counts.missing > 0) && (
          <div class="small muted batch-skip-summary" data-batch-skip-summary>
            {defaultSkippedSelected > 0 && `已选版本默认跳过 ${defaultSkippedSelected} 镜`}
            {defaultSkippedSelected > 0 && (defaultSkippedRunning > 0 || defaultSkippedNeedsReview > 0) && '；'}
            {defaultSkippedRunning > 0 && `运行中默认跳过 ${defaultSkippedRunning} 镜`}
            {defaultSkippedRunning > 0 && defaultSkippedNeedsReview > 0 && '；'}
            {defaultSkippedNeedsReview > 0 && `待处理默认跳过 ${defaultSkippedNeedsReview} 镜`}
            {(defaultSkippedSelected > 0 || defaultSkippedRunning > 0 || defaultSkippedNeedsReview > 0) && plan.counts.missing > 0 && '；'}
            {plan.counts.missing > 0 && `缺项 ${plan.counts.missing} 镜默认未勾选`}
          </div>
        )}
        {missing.length > 0 && (
          <div class="callout danger small" role="alert" data-batch-missing-block>
            勾选的镜头里有 {missing.length} 镜还有缺项（{missing.map((s) => s.displayNo).join('、')}）：先处理缺项或取消勾选，再开始批量。
          </div>
        )}
        <div class="row wrap batch-actions">
          <Btn kind="primary" icon="play" data-batch-start disabled={!canStart} onClick={() => void submit()}>
            {acting ? <Spinner size={14} /> : null}
            {acting ? '正在开始批量…' : `开始批量（${ready.length} 镜）`}
          </Btn>
          <Btn kind="ghost" disabled={acting} onClick={close}>
            取消
          </Btn>
          <span class="small muted">开始时每镜仍会重新预检并冻结提交时的输入</span>
        </div>
      </div>
    </div>
  );
}

function itemLiveText(item: BatchItemView): string {
  const job = item.jobId ? renderJobs.value.find((j) => j.id === item.jobId) : undefined;
  if (item.status === 'running') {
    const stage = job?.stage ?? item.jobStage;
    const label = stage ? RENDER_STAGE_LABEL[stage] : '等待 Studio 任务';
    return job ? `${label} · 已用 ${formatFrameElapsed(job.elapsedMs)}` : label;
  }
  if (item.status === 'dispatching') return '正在上传输入并提交给 Studio…';
  if (item.status === 'pending') return '等待前面的镜头完成';
  if (item.status === 'done') return item.takeId ? `候选 ${item.takeId.replace(/^tk_/, '').slice(0, 8)} 已归档，待选用` : '候选已归档，待选用';
  if (item.status === 'failed') return item.error || '生成失败';
  if (item.status === 'needs_attention') return item.reason || '需要到这一镜处理';
  return item.reason || '已跳过';
}

function BatchProgress({ batch, sceneId, close, onNew }: { batch: BatchView; sceneId: string; close: () => void; onNew: () => void }) {
  const acting = batchActing.value === sceneId;
  const runningItem = batch.items.find((i) => i.status === 'running' || i.status === 'dispatching');
  const pending = batch.counts.pending;
  const jump = (shotId: string) => {
    close();
    locateShot(shotId);
  };
  const pct = batch.items.length ? Math.round((batch.counts.done / batch.items.length) * 100) : 0;
  return (
    <div class="batch-dialog" data-batch-dialog data-batch-view="progress" data-batch-status={batch.status}>
      <div class="batch-progress-head">
        <span class={`badge ${batch.status === 'running' ? 'info' : batch.status === 'paused' ? 'warn' : batch.counts.failed || batch.counts.needsAttention ? 'warn' : 'ok'}`} data-batch-status-badge>
          {BATCH_STATUS_LABEL[batch.status]}
        </span>
        <b data-batch-progress-count>
          已完成 {batch.counts.done} / {batch.items.length} 镜
        </b>
        {batch.counts.failed > 0 && <span class="badge bad">失败 {batch.counts.failed}</span>}
        {batch.counts.needsAttention > 0 && <span class="badge warn">需处理 {batch.counts.needsAttention}</span>}
        {batch.skipped.length > 0 && <span class="badge neutral">跳过 {batch.skipped.length}</span>}
        <span class="spacer" />
        <span class="small muted num">成片 {shotDurationText(batch.totalSeconds)}</span>
      </div>
      <div class="batch-progress-bar" aria-hidden="true">
        <span style={{ width: `${pct}%` }} />
      </div>
      {batch.status === 'running' && (
        <div class="small muted batch-run-note" data-batch-pause-note>
          暂停只停止排下一镜：正在生成的这一镜会继续跑完并自动保存，不会取消 Studio 任务，也不影响其他镜头/任务。
        </div>
      )}
      {batch.status === 'paused' && (
        <div class="callout warn small batch-run-note" data-batch-paused-note>
          已暂停：{runningItem ? '正在生成的这一镜会继续跑完并自动保存；' : ''}后面还没开始的 {pending} 镜不会提交。暂停不影响其他镜头或单独提交的任务。
        </div>
      )}
      <div class="batch-items" data-batch-items>
        {batch.items.map((it) => (
          <div class={`batch-item is-${it.status}`} data-batch-item={it.shotId} data-batch-item-status={it.status} data-batch-item-job={it.jobId ?? ''}>
            <div class="batch-item-main">
              <div class="batch-item-head">
                <span class="batch-row-no">{it.displayNo}</span>
                <span class="batch-row-title" title={it.summary}>{it.summary}</span>
                <span class="small muted num">{shotDurationText(it.duration)}</span>
                {it.status === 'done' && <span class="badge ok" data-batch-item-badge>已完成</span>}
                {it.status === 'failed' && <span class="badge bad" data-batch-item-badge>生成失败</span>}
                {it.status === 'needs_attention' && <span class="badge warn" data-batch-item-badge>需人工处理</span>}
                {it.status === 'skipped' && <span class="badge neutral" data-batch-item-badge>已跳过</span>}
                {it.status === 'pending' && <span class="badge neutral" data-batch-item-badge>待开始</span>}
                {isActiveBatchItem(it.status) && (
                  <span class="badge info" data-batch-item-badge>
                    {it.status === 'dispatching' ? '正在提交' : '生成中'}
                  </span>
                )}
                {isActiveBatchItem(it.status) && <Spinner size={13} />}
              </div>
              <div class={`small batch-item-detail${it.status === 'failed' ? ' is-error' : ''}`} data-batch-item-detail>
                {itemLiveText(it)}
              </div>
              {it.status === 'failed' && <div class="small muted batch-item-hint">可点下方「只补失败镜头」重试这一镜；其他已完成镜头不会重跑。</div>}
              {it.status === 'needs_attention' && (
                <div class="small muted batch-item-hint">请到这一镜的任务卡处理：提交待核对/归档失败不会在批量里自动重发或重新渲染。</div>
              )}
            </div>
            <div class="batch-item-side">
              {!it.orphan && (it.status === 'done' || it.status === 'failed' || it.status === 'needs_attention') && (
                <Btn sm kind="ghost" icon="arrow-right" data-batch-open-shot={it.shotId} onClick={() => jump(it.shotId)}>
                  看这一镜
                </Btn>
              )}
            </div>
          </div>
        ))}
      </div>
      {batch.skipped.length > 0 && (
        <div class="batch-skipped" data-batch-skipped>
          <div class="shot-panel-label">开始前跳过</div>
          {batch.skipped.map((s) => (
            <div key={s.shotId} class="small muted" data-batch-skipped-item={s.shotId}>
              {s.displayNo} {s.summary}：{s.reason}
            </div>
          ))}
        </div>
      )}
      <div class="batch-summary" data-batch-summary>
        {batch.status === 'done' && batch.counts.failed === 0 && batch.counts.needsAttention === 0 && (
          <div class="small muted" data-batch-done-note>
            整场批量完成：{batch.counts.done} 镜的候选都已归档到工程，等待你在各镜里查看和选用；本流程没有自动替换任何已选版本。
          </div>
        )}
        {batch.status === 'done' && batch.counts.needsAttention > 0 && (
          <div class="small muted" data-batch-attention-note>
            有 {batch.counts.needsAttention} 镜需要到对应镜头手动处理（提交待核对/归档失败），批量不会自动重发或重新渲染。
          </div>
        )}
        <div class="row wrap batch-actions">
          {batch.status === 'running' && (
            <Btn kind="outline" icon="pause" data-batch-pause disabled={acting} onClick={() => void pauseBatch(sceneId)}>
              {acting ? '正在暂停…' : '暂停批量'}
            </Btn>
          )}
          {batch.status === 'paused' && (
            <Btn kind="primary" icon="play" data-batch-resume disabled={acting} onClick={() => void resumeBatch(sceneId)}>
              {acting ? '正在继续…' : '继续批量'}
            </Btn>
          )}
          {batch.status !== 'running' && batch.retryableFailed > 0 && (
            <Btn kind={batch.status === 'done' ? 'primary' : 'outline'} icon="refresh" data-batch-retry-failed disabled={acting || batch.counts.running > 0} onClick={() => void retryFailedBatch(sceneId)}>
              {acting ? '正在补…' : `只补失败镜头（${batch.retryableFailed} 镜）`}
            </Btn>
          )}
          {batch.status === 'done' && (
            <Btn kind="outline" icon="plus" data-batch-new disabled={acting} onClick={onNew}>
              再跑一批…
            </Btn>
          )}
          <span class="spacer" />
          <Btn kind="ghost" data-batch-close onClick={close}>
            {batch.status === 'running' ? '关闭（后台继续）' : '关闭'}
          </Btn>
        </div>
      </div>
    </div>
  );
}

function BatchDialog({ sceneId, close }: { sceneId: string; close: () => void }) {
  const batch = batchViews.value[sceneId];
  const [showPlan, setShowPlan] = useState(false);
  return showPlan ? (
    <BatchPlanView sceneId={sceneId} close={close} onStarted={() => setShowPlan(false)} />
  ) : batch ? (
    <BatchProgress
      batch={batch}
      sceneId={sceneId}
      close={close}
      onNew={() => {
        clearBatchPlan();
        setShowPlan(true);
      }}
    />
  ) : (
    <BatchPlanView sceneId={sceneId} close={close} onStarted={() => setShowPlan(false)} />
  );
}

export function openBatchDialog(sceneId: string): void {
  const project = S.project.value;
  if (!project?.scenes[sceneId]) return;
  pushModal({
    title: '整场批量出片',
    size: 'lg',
    render: (close) => ({
      body: <BatchDialog sceneId={sceneId} close={close} />,
    }),
  });
}
