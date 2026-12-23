// Round 21 声音与增强: 配音 / 放大 are separate actions on one archived take. The dialog freezes a
// read-only review (source take version + prompt/preset + Studio readiness) before submitting; the
// source take is never edited and the derived candidate never auto-replaces the selected version.
import { useEffect, useRef, useState } from 'preact/hooks';
import { UPSCALER_OPTIONS } from '../../core/render';
import type { EnhanceKind, EnhancePrepareView, UpscalerChoice } from '../../core/render';
import { pushModal } from '../chrome/Modal';
import { Btn, Spinner } from '../chrome/fields';
import { toast } from '../chrome/Toast';
import { S } from '../state/store';
import {
  clearEnhancePrepare,
  enhancePrepare,
  enhancePrepareError,
  enhancePreparing,
  enhanceSubmitting,
  refreshEnhancePrepare,
  renderTakes,
  submitEnhance,
  takesForShot,
} from '../state/render';
import { fmtSeconds } from '../lib/format';

function fmtBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '—';
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(n / 1024))} KB`;
}

function sourceVersionOf(shotId: string, takeId: string): number | null {
  const takes = takesForShot(shotId)
    .slice()
    .sort((a, b) => a.archivedAt.localeCompare(b.archivedAt) || a.id.localeCompare(b.id));
  const idx = takes.findIndex((t) => t.id === takeId);
  return idx >= 0 ? idx + 1 : null;
}

export function openEnhanceDialog(shotId: string, takeId: string, kind: EnhanceKind): void {
  const version = sourceVersionOf(shotId, takeId);
  const src = version != null ? `V${version}` : '原片';
  pushModal({
    title: kind === 'dub' ? `给 ${src} 配音` : `放大 ${src}`,
    render: (close) => ({
      body: <EnhanceDialog shotId={shotId} takeId={takeId} kind={kind} close={close} />,
    }),
  });
}

export function EnhanceDialog({ shotId, takeId, kind, close }: { shotId: string; takeId: string; kind: EnhanceKind; close: () => void }) {
  const shot = S.project.value?.shots[shotId];
  const prep = enhancePrepare.value;
  const preparing = enhancePreparing.value;
  const error = enhancePrepareError.value;
  const submitting = enhanceSubmitting.value;
  const takes = renderTakes.value;
  const sourceTake = takes.find((t) => t.id === takeId && t.shotId === shotId) ?? null;
  const sourceVersion = sourceVersionOf(shotId, takeId);
  const sourceLabel = sourceVersion != null ? `V${sourceVersion}` : '原片';
  const [promptDraft, setPromptDraft] = useState(() => (kind === 'dub' ? (shot?.dialogue ?? '').trim() : ''));
  const [upscaler, setUpscaler] = useState<UpscalerChoice>('relayvsr-x2');
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const runPrepare = (opts?: { prompt?: string; upscaler?: UpscalerChoice }): Promise<EnhancePrepareView | null> => {
    if (kind === 'dub') {
      const text = (opts?.prompt ?? promptDraft).trim();
      if (!text) {
        clearEnhancePrepare();
        return Promise.resolve(null);
      }
      return refreshEnhancePrepare(shotId, takeId, kind, { prompt: text });
    }
    return refreshEnhancePrepare(shotId, takeId, kind, { upscaler: opts?.upscaler ?? upscaler });
  };

  useEffect(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    if (kind === 'dub' && !promptDraft.trim()) {
      clearEnhancePrepare();
      return;
    }
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      void runPrepare();
    }, 260);
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [promptDraft, upscaler, kind, takeId]);

  useEffect(
    () => () => {
      clearEnhancePrepare();
    },
    [],
  );

  const onStart = async () => {
    if (submitting || preparing) return;
    if (kind === 'dub' && !promptDraft.trim()) {
      toast('先写下要配的台词（配音文案不能为空）', 'err');
      return;
    }
    const fresh = await runPrepare(kind === 'dub' ? { prompt: promptDraft.trim() } : { upscaler });
    if (!fresh) {
      toast(enhancePrepareError.value ?? '核对没有完成，请稍后再试', 'err');
      return;
    }
    if (!fresh.ready) {
      toast(fresh.reasons[0] ?? '现在还不能开始', 'err');
      return;
    }
    const res = await submitEnhance(fresh.prepareId);
    if (res.ok) {
      toast(
        kind === 'dub'
          ? '已提交配音任务；完成后新增一个增强候选，不会替换原片或当前选用'
          : '已提交放大任务；完成后新增一个增强候选，不会替换原片或当前选用',
      );
      close();
    } else if (res.job) {
      // Studio rejected the order: the failed job card (with sanitized reason) stays in the shot panel;
      // close the dialog so a retry starts from a fresh review instead of reusing the failed prepare.
      toast(res.error ?? '提交失败，失败原因见任务卡', 'err');
      close();
    } else {
      toast(res.error ?? '提交没有完成', 'err');
    }
  };

  const selectedOpt = UPSCALER_OPTIONS.find((o) => o.id === upscaler) ?? UPSCALER_OPTIONS[0];
  const canStart = !submitting && !preparing && !!prep && prep.ready && (kind !== 'dub' || promptDraft.trim().length > 0);
  const metaBits = [
    sourceTake && sourceTake.duration != null ? `时长 ${fmtSeconds(sourceTake.duration)} 秒` : '',
    sourceTake && sourceTake.width && sourceTake.height ? `${sourceTake.width}×${sourceTake.height}` : '',
    sourceTake ? fmtBytes(sourceTake.bytes) : '',
  ].filter(Boolean);

  return (
    <div class="enhance-dialog" data-enhance-dialog data-enhance-kind={kind} data-enhance-source={takeId}>
      <p class="enhance-lead small">
        {kind === 'dub'
          ? '配音会无损沿用原片画面，只生成新音轨。原片不会被修改；完成后新增一个增强候选，不会自动替换当前选用。'
          : '放大只处理这一版原片，输出更高分辨率的新视频（保留原帧率与原音轨）。原片不会被修改；完成后新增一个增强候选，不会自动替换当前选用。'}
      </p>
      <div class="enhance-source" data-enhance-source-info>
        <span class="shot-panel-label">处理对象</span>
        <b data-enhance-source-label>原片 {sourceLabel}</b>
        {metaBits.length > 0 && <span class="small muted num" data-enhance-source-meta>{metaBits.join(' · ')}</span>}
      </div>

      {kind === 'dub' ? (
        <div class="enhance-field">
          <label class="shot-panel-label" for="enhance-prompt-input">
            配音文案 <span class="small muted">（这段画面里要说的台词；可写语气或声音风格）</span>
          </label>
          <textarea
            id="enhance-prompt-input"
            class="input enhance-prompt"
            data-enhance-prompt
            rows={4}
            placeholder="例如：雨终于停了，我们该回去了。声音轻一点，带着疲惫。"
            value={promptDraft}
            onInput={(e) => setPromptDraft((e.currentTarget as HTMLTextAreaElement).value)}
          />
          <div class="small muted enhance-hint">
            {shot?.dialogue?.trim()
              ? '已带入这一镜的台词，可以按需要改写；画面和时长沿用原片，音轨重新生成。'
              : '这一镜还没有台词，请先写下要配的内容；画面和时长沿用原片，音轨重新生成。'}
          </div>
        </div>
      ) : (
        <div class="enhance-field">
          <div class="shot-panel-label">
            放大方式 <span class="small muted">（按模型是否已安装核对）</span>
          </div>
          <div class="enhance-options" role="radiogroup" aria-label="放大方式">
            {UPSCALER_OPTIONS.map((opt) => {
              const on = upscaler === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  class={`enhance-opt${on ? ' is-on' : ''}`}
                  data-enhance-upscaler={opt.id}
                  onClick={() => setUpscaler(opt.id)}
                >
                  <span class="enhance-opt-main">{opt.label}</span>
                  <span class="enhance-opt-sub small muted">{opt.hint}</span>
                </button>
              );
            })}
          </div>
          <div class="small muted enhance-hint" data-enhance-upscaler-hint>
            已选 {selectedOpt.label}：输出约为原片的 {selectedOpt.scale} 倍边长；保持原帧率与原音轨。
          </div>
        </div>
      )}

      <div class="enhance-review" data-enhance-review>
        {kind === 'dub' && !promptDraft.trim() ? (
          <div class="small muted" data-enhance-status>
            写下配音文案后会自动向 Studio 核对（只读，不启动任务）。
          </div>
        ) : preparing && !prep ? (
          <div class="small muted enhance-preparing" data-enhance-status>
            <Spinner size={12} /> 正在向 Studio 核对（只读，不启动任务）…
          </div>
        ) : error ? (
          <div class="callout danger small" role="alert" data-enhance-error>
            {error}
          </div>
        ) : prep ? (
          <>
            {preparing && (
              <div class="small muted enhance-preparing" data-enhance-preparing>
                <Spinner size={12} /> 正在重新核对…
              </div>
            )}
            {prep.ready ? (
              <div class="enhance-ready small" data-enhance-ready="1" data-enhance-status>
                已核对本机 Tela Studio{prep.studioVersion ? ` v${prep.studioVersion}` : ''}：可以开始{prep.kindLabel}。
                {preparing ? '（正在重新核对…）' : ''}
              </div>
            ) : (
              <div class="callout danger small" role="alert" data-enhance-ready="0" data-enhance-status>
                <b>现在还不能开始{prep.kindLabel}：</b>
                {prep.reasons.length === 0 ? ' Studio 预检未通过。' : null}
                {prep.reasons.length > 0 && (
                  <ul class="enhance-reasons">
                    {prep.reasons.map((r, i) => (
                      <li key={i} data-enhance-reason>
                        {r}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
            {prep.warnings.length > 0 && (
              <div class="callout warn small" data-enhance-warning>
                {prep.warnings.map((w, i) => (
                  <div key={i}>{w}</div>
                ))}
              </div>
            )}
          </>
        ) : null}
      </div>

      <div class="callout enhance-impact small" data-enhance-impact>
        预估影响：新建 1 个{kind === 'dub' ? '配音' : '放大'}任务 / 1 个增强候选；原片 {sourceLabel} 保留，当前选用不变（不会自动替换剪辑）。
      </div>

      <div class="row wrap enhance-actions">
        <span class="spacer" />
        <Btn kind="ghost" data-enhance-cancel disabled={submitting} onClick={close}>
          取消
        </Btn>
        <Btn kind="primary" icon={submitting ? undefined : kind === 'dub' ? 'audio' : 'maximize'} data-enhance-submit disabled={!canStart} onClick={() => void onStart()}>
          {submitting ? '正在提交…' : kind === 'dub' ? '开始配音（1 个任务）' : '开始放大（1 个任务）'}
        </Btn>
      </div>
    </div>
  );
}
