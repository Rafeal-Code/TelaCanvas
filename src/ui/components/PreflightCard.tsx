// Round 09 把「模型齐了」和「这镜能跑」分开: the per-shot preflight card inside the 制作面板,
// plus the two explicit confirmation dialogs it can open — 本机偏好 (resolution / audio diff) and
// 修改时长前核对 (old → new diff). Every fix shows its diff first; nothing is applied silently,
// nothing writes Studio settings, and no dialog can start generation.
import { useState } from 'preact/hooks';
import { Icon } from '../chrome/icons';
import { Btn, Spinner } from '../chrome/fields';
import { pushModal } from '../chrome/Modal';
import { errorMessage, toast } from '../chrome/Toast';
import {
  AUDIO_MODE_LABELS,
  describeEffectiveModel,
  diffLocalPrefs,
  formatMpChoice,
  formatSizeDims,
  normalizeAspectKey,
  precisionChoiceLabel,
  VIDEO_MP_TIERS,
  videoSizeFor,
} from '../../core/shotPreflight';
import type { AudioMode, LocalPrefs, PreflightAction, PreflightCheck, VideoMpTier } from '../../core/shotPreflight';
import { S, commit } from '../state/store';
import { openEnvView } from '../state/env';
import { selectedShot } from '../state/shotSelection';
import {
  applyLocalPrefs,
  lastPrefChange,
  localPrefs,
  preflight,
  preflightError,
  preflightLoading,
  preflightSimVram,
  refreshPreflight,
  revertLastPrefChange,
} from '../state/preflight';
import { pendingSettingsSection } from '../state/settingsNav';

const CHECK_STATE_LABEL: Record<PreflightCheck['state'], string> = { ok: '通过', warn: '提醒', fix: '待处理' };
const CHECK_BADGE: Record<PreflightCheck['state'], string> = { ok: 'ok', warn: 'warn', fix: 'bad' };

export function scrollToPreflight(): void {
  const el = document.querySelector<HTMLElement>('[data-preflight]');
  const scroller = document.querySelector<HTMLElement>('.shot-panel-body');
  if (!el || !scroller) return;
  const top = el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop - 12;
  scroller.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
}

export interface PrefsDialogOptions {
  suggestMp?: VideoMpTier;
  /** Studio's VRAM explanation shown at the top of the dialog */
  context?: string;
}

export function openPrefsDialog(opts: PrefsDialogOptions = {}): void {
  pushModal({
    title: '本机偏好（只存这台电脑）',
    size: 'lg',
    render: (close) => ({ body: <PrefsDialogBody opts={opts} onClose={close} /> }),
  });
}

function PrefsDialogBody({ opts, onClose }: { opts: PrefsDialogOptions; onClose: () => void }) {
  const current = localPrefs.value;
  const aspect = S.project.value?.settings.aspect ?? '16:9';
  const [draft, setDraft] = useState<LocalPrefs>(() => ({ ...current, ...(opts.suggestMp ? { videoMp: opts.suggestMp } : {}) }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const diffs = diffLocalPrefs(current, draft, aspect);
  const mpOrder = [...VIDEO_MP_TIERS].reverse() as VideoMpTier[];

  const apply = async () => {
    if (busy || diffs.length === 0) return;
    setBusy(true);
    setError(null);
    const res = await applyLocalPrefs(draft);
    setBusy(false);
    if (!res.ok) {
      setError(res.error ?? '保存没有完成');
      return;
    }
    toast('已保存本机偏好（没有改动工程文件）');
    onClose();
  };

  return (
    <div class="prefs-dialog" data-prefs-dialog>
      <p class="prefs-lead">
        分辨率、声音等设备与工作流偏好只保存在这台电脑的 StoryDesk 数据里；工程文件只保留时长、画幅、首帧、提示词这些能带走的创作选择。
      </p>
      {opts.context && (
        <div class="callout warn prefs-suggest" data-prefs-suggest>
          {opts.context}
        </div>
      )}
      <div class="prefs-section">
        <div class="prefs-section-head">
          <h4>视频分辨率档位</h4>
          <span class="small muted">画幅 {normalizeAspectKey(aspect) || aspect} · 档位越高越清晰，也更吃显存</span>
        </div>
        <div class="prefs-grid" role="radiogroup" aria-label="视频分辨率档位">
          {mpOrder.map((mp) => {
            const size = videoSizeFor(aspect, mp);
            const on = draft.videoMp === mp;
            return (
              <button
                key={mp}
                type="button"
                role="radio"
                aria-checked={on}
                class={`prefs-opt${on ? ' is-on' : ''}`}
                data-prefs-mp={mp}
                onClick={() => setDraft({ ...draft, videoMp: mp })}
              >
                <span class="prefs-opt-main">
                  {mp} MP{mp === '0.98' ? ' · 默认' : ''}
                </span>
                <span class="prefs-opt-sub num">{size ? formatSizeDims(size) : '—'}</span>
                {opts.suggestMp === mp && <span class="badge ok prefs-opt-tag">Studio 建议</span>}
              </button>
            );
          })}
        </div>
      </div>
      <div class="prefs-section">
        <div class="prefs-section-head">
          <h4>输出声音</h4>
          <span class="small muted">是否让视频模型同时生成音轨</span>
        </div>
        <div class="prefs-row" role="radiogroup" aria-label="输出声音">
          {(['generate', 'none'] as AudioMode[]).map((m) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={draft.audioMode === m}
              class={`prefs-opt prefs-opt-inline${draft.audioMode === m ? ' is-on' : ''}`}
              data-prefs-audio={m}
              onClick={() => setDraft({ ...draft, audioMode: m })}
            >
              <span class="prefs-opt-main">{AUDIO_MODE_LABELS[m]}</span>
            </button>
          ))}
        </div>
      </div>
      <div class="prefs-device small muted" data-prefs-device>
        设备偏好：模型精度 {precisionChoiceLabel(current.precision)}
        {current.gpuIndex != null ? ` · 规划显卡 #${current.gpuIndex}` : ' · 显卡跟随 Studio 当前设置'}。在「环境与模型」里改，同样只存这台电脑。
      </div>
      <div class={`prefs-diff${diffs.length ? ' has-diff' : ''}`} data-prefs-diff data-diff-count={diffs.length}>
        <div class="prefs-diff-title">{diffs.length ? '将修改（只存本机，不进工程）' : '还没有修改'}</div>
        {diffs.length > 0 && (
          <ul class="prefs-diff-list">
            {diffs.map((r) => (
              <li key={r.field} data-prefs-diff-row={r.field}>
                <span class="prefs-diff-label">{r.label}</span>
                <span class="prefs-diff-old" data-diff-old>
                  {r.oldText}
                </span>
                <Icon name="arrow-right" size={12} class="proposal-arrow" />
                <span class="prefs-diff-new" data-diff-new>
                  {r.newText}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
      {error && (
        <div class="callout danger" role="alert" data-prefs-error>
          {error}
        </div>
      )}
      <div class="install-foot prefs-foot">
        <span class="small muted">只改这台电脑的偏好；不会改工程里的时长、画幅或 Studio 设置。</span>
        <div class="install-foot-btns">
          <Btn kind="ghost" data-prefs-cancel disabled={busy} onClick={onClose}>
            取消
          </Btn>
          <Btn kind="primary" data-prefs-apply disabled={busy || diffs.length === 0} onClick={() => void apply()}>
            {busy ? <Spinner size={14} /> : null}
            应用（仅本机）
          </Btn>
        </div>
      </div>
    </div>
  );
}

export interface DurationFixOptions {
  shotId: string;
  shotNo: string;
  current: number;
  target: number;
  cap: number;
}

export function openDurationFixDialog(opts: DurationFixOptions): void {
  pushModal({
    title: '修改时长前核对',
    render: (close) => ({ body: <DurationFixBody opts={opts} onClose={close} /> }),
  });
}

function DurationFixBody({ opts, onClose }: { opts: DurationFixOptions; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const apply = () => {
    if (busy) return;
    setBusy(true);
    try {
      commit([{ op: 'update_shot', id: opts.shotId, patch: { duration: opts.target } }]);
      toast(`已把镜头 ${opts.shotNo} 的时长从 ${opts.current} 秒改到 ${opts.target} 秒（可撤销；没有启动生成）`);
      onClose();
    } catch (e) {
      setBusy(false);
      toast(errorMessage(e), 'err');
    }
  };
  return (
    <div class="prefs-dialog duration-fix" data-duration-dialog>
      <p class="prefs-lead">镜头 {opts.shotNo} 的时长超过工程单镜上限（{opts.cap} 秒）。确认后只改这一镜的时长，可以撤销；不会自动改，也不会启动生成。</p>
      <div class="prefs-diff has-diff">
        <div class="prefs-diff-title">将修改（写回工程，可撤销）</div>
        <ul class="prefs-diff-list">
          <li data-duration-diff>
            <span class="prefs-diff-label">时长</span>
            <span class="prefs-diff-old" data-diff-old>
              {opts.current} 秒
            </span>
            <Icon name="arrow-right" size={12} class="proposal-arrow" />
            <span class="prefs-diff-new" data-diff-new>
              {opts.target} 秒
            </span>
          </li>
        </ul>
      </div>
      <div class="install-foot prefs-foot">
        <span class="small muted">只改这一镜的时长；其他参数不动。</span>
        <div class="install-foot-btns">
          <Btn kind="ghost" data-duration-cancel disabled={busy} onClick={onClose}>
            取消
          </Btn>
          <Btn kind="primary" data-duration-apply disabled={busy} onClick={apply}>
            确认修改
          </Btn>
        </div>
      </div>
    </div>
  );
}

export function PreflightCard({ shotId }: { shotId: string }) {
  const raw = preflight.value;
  const pf = raw && raw.shotId === shotId ? raw : null;
  const loading = preflightLoading.value;
  const err = preflightError.value;
  const prefs = localPrefs.value;
  const change = lastPrefChange.value;
  const isMock = S.transport?.mode === 'mock';
  const project = S.project.value;
  const shot = project?.shots[shotId];
  const aspect = project?.settings.aspect ?? '';

  const runAction = (a: PreflightAction) => {
    switch (a.kind) {
      case 'select-frame': {
        const selector = /尾帧/.test(a.label ?? '') ? '[data-shot-last-frame-picker]' : '[data-shot-frame-picker]';
        const btn = document.querySelector<HTMLElement>(`.shot-panel ${selector}`);
        if (btn) {
          // jump straight to the picker (a smooth scroll would leave the anchor off-screen while the
          // popover measures it, and the popover closes itself when its anchor is outside the viewport)
          btn.scrollIntoView({ block: 'center', behavior: 'auto' });
          window.setTimeout(() => btn.click(), 30);
        }
        break;
      }
      case 'open-refs': {
        const section = document.querySelector<HTMLElement>('.shot-panel [data-shot-refs-section]');
        const scroller = document.querySelector<HTMLElement>('.shot-panel-body');
        if (section && scroller) {
          const top = section.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop - 12;
          scroller.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
        } else section?.scrollIntoView({ block: 'center' });
        break;
      }
      case 'open-env':
      case 'open-model-plan':
        openEnvView({ fromShotNo: pf?.displayNo ?? selectedShot.value?.no });
        break;
      case 'open-resolution':
        openPrefsDialog({ suggestMp: a.suggestMp, context: pf?.checks.find((c) => c.id === 'vram')?.message });
        break;
      case 'fix-duration':
        if (shot && a.seconds != null) {
          openDurationFixDialog({
            shotId: shot.id,
            shotNo: pf?.displayNo ?? selectedShot.value?.no ?? '',
            current: shot.duration,
            target: a.seconds,
            cap: project?.settings.maxShotSeconds ?? a.seconds,
          });
        }
        break;
      case 'open-bible':
        S.view.value = 'bible';
        break;
      case 'open-settings':
        pendingSettingsSection.value = 'duration';
        S.view.value = 'settings';
        break;
      case 'retry-preflight':
        void refreshPreflight(shotId);
        break;
    }
  };

  const warns = pf ? pf.checks.filter((c) => c.state === 'warn').length : 0;
  const fixes = pf ? pf.checks.filter((c) => c.state === 'fix').length : 0;
  const actualBits: string[] = [];
  let actualTitle = '';
  if (pf) {
    const label = pf.params.actualCheckpoint
      ? describeEffectiveModel({
          checkpoint: pf.params.actualCheckpoint,
          lora: pf.params.actualLora ?? '',
          size: pf.params.actualSize ?? '',
          frames: pf.params.frames,
          gpuDevice: null,
        }) ?? pf.params.actualCheckpoint
      : '';
    if (label) actualBits.push(label);
    if (pf.params.actualSize) actualBits.push(formatSizeDims(pf.params.actualSize));
    if (pf.params.frames > 0) actualBits.push(`${pf.params.frames} 帧`);
    actualTitle = [pf.params.actualCheckpoint, pf.params.actualLora].filter(Boolean).join(' + ');
  }

  return (
    <div
      class={`preflight${pf ? (pf.ready ? (warns ? ' is-warn' : ' is-ok') : ' is-fix') : ' is-loading'}`}
      data-preflight
      data-preflight-shot={shotId}
      data-preflight-ready={pf ? String(pf.ready) : undefined}
      data-preflight-sim={pf?.simulated ? '1' : undefined}
    >
      <div class="preflight-head">
        <span class="shot-panel-label">开拍前预检</span>
        <div class="preflight-head-right">
          {pf && (
            <span class={`badge ${fixes ? 'bad' : warns ? 'warn' : 'ok'}`} data-preflight-badge>
              {fixes ? `${fixes} 项待处理` : warns ? `可跑 · ${warns} 条提醒` : '可跑'}
            </span>
          )}
          <button
            type="button"
            class="icon-btn preflight-refresh"
            title="重新预检这一镜（只读，不启动任务）"
            aria-label="重新预检"
            data-preflight-refresh
            disabled={loading}
            onClick={() => void refreshPreflight(shotId)}
          >
            <Icon name="refresh" size={13} />
          </button>
        </div>
      </div>

      {!pf && loading && (
        <div class="preflight-loading" data-preflight-loading>
          <Spinner size={14} />
          <span>正在预检这一镜（只读，不启动任务）…</span>
        </div>
      )}
      {!pf && !loading && err && (
        <div class="callout danger preflight-error" role="alert" data-preflight-error>
          预检没有完成：{err}
          <Btn sm kind="outline" icon="refresh" data-preflight-retry onClick={() => void refreshPreflight(shotId)}>
            重新预检
          </Btn>
        </div>
      )}

      {pf && (
        <>
          <p class="preflight-headline" data-preflight-headline>
            {pf.headline}
          </p>
          <div class={`preflight-next${pf.ready ? ' is-ok' : ''}${pf.ready && !pf.nextStep.action ? ' is-plain' : ''}`} data-preflight-next>
            <div class="preflight-next-title" data-preflight-next-title>
              {pf.nextStep.title}
            </div>
            <p class="preflight-next-detail" data-preflight-next-detail>
              {pf.nextStep.detail}
            </p>
            {pf.nextStep.action && (
              <div class="preflight-next-actions">
                <Btn
                  sm
                  kind="primary"
                  class="preflight-action preflight-action-next"
                  data-preflight-next-action={pf.nextStep.action.kind}
                  onClick={() => runAction(pf.nextStep.action!)}
                >
                  {pf.nextStep.action.label}
                </Btn>
              </div>
            )}
          </div>
          <ul class="preflight-checks" data-preflight-checks>
            {pf.checks.map((c) => {
              const isNext = pf.nextCheckId === c.id;
              return (
                <li key={c.id} class={`preflight-check is-${c.state}`} data-preflight-check={c.id} data-check-state={c.state} data-check-next={isNext ? '1' : undefined}>
                  <span class="preflight-dot" aria-hidden="true" />
                  <div class="preflight-check-main">
                    <div class="preflight-check-line">
                      <span class="preflight-check-label">{c.label}</span>
                      <span class={`badge ${CHECK_BADGE[c.state]}`} data-check-badge>
                        {CHECK_STATE_LABEL[c.state]}
                      </span>
                    </div>
                    <div class="preflight-check-msg" data-check-short={c.short} data-check-message>
                      {c.message}
                    </div>
                    {c.detail && !isNext && (
                      <div class="preflight-check-detail" data-check-detail>
                        {c.detail}
                      </div>
                    )}
                    {c.action && !isNext && (
                      <div class="preflight-check-actions">
                        <Btn
                          sm
                          kind="outline"
                          class="preflight-action"
                          data-preflight-row-action={c.action.kind}
                          onClick={() => runAction(c.action!)}
                        >
                          {c.action.label}
                        </Btn>
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
          {(pf.renderMode === 'multiref' || pf.refs.length > 0) && (
            <div
              class={`preflight-refs${pf.refsDropped.length ? ' has-over' : ''}`}
              data-preflight-refs
              data-preflight-refs-mode={pf.renderMode}
              data-preflight-refs-total={pf.refs.length}
              data-preflight-refs-dropped={pf.refsDropped.length}
            >
              <div class="preflight-refs-head">
                <span class="preflight-refs-title">
                  {pf.renderMode === 'multiref' ? '普通参考 · 送出顺序' : '普通参考 · 当前不送出'}
                </span>
                <span class="small muted">
                  {pf.renderMode === 'multiref'
                    ? pf.refsDropped.length
                      ? `共 ${pf.refs.length} 张 · 前 9 张送出 · ${pf.refsDropped.length} 张不会送出`
                      : `共 ${pf.refs.length} 张 · 全部送出`
                    : `共 ${pf.refs.length} 张 · 当前按首帧开始，不送出`}
                </span>
              </div>
              {pf.refs.length > 0 ? (
                <ol class="preflight-ref-list">
                  {pf.refs.map((r) => (
                    <li
                      key={r.assetId}
                      class={`preflight-ref-row${r.dropped ? ' is-dropped' : ''}${r.problem ? ' is-bad' : ''}`}
                      data-preflight-ref-row
                      data-ref-asset={r.assetId}
                      data-ref-order={r.order}
                      data-ref-slot={r.slot}
                      data-ref-sent={r.sent ? '1' : '0'}
                      data-ref-dropped={r.dropped ? '1' : undefined}
                    >
                      <span class="preflight-ref-order num">{r.order}</span>
                      <span class="preflight-ref-slot">{r.slotLabel}</span>
                      <span class="preflight-ref-name ellipsis" title={r.name}>
                        {r.label}
                      </span>
                      {r.dropped && (
                        <span class="badge bad preflight-ref-badge" data-ref-unused>
                          超出上限 · 不会送出
                        </span>
                      )}
                      {r.problem && <span class="badge warn preflight-ref-badge">文件不可用</span>}
                    </li>
                  ))}
                </ol>
              ) : (
                <div class="small muted" data-preflight-refs-empty>
                  还没有普通参考图
                </div>
              )}
              <div class="small muted preflight-refs-note">首帧/尾帧是精确起始帧，单独控制，不算进参考图的 9 张上限。</div>
            </div>
          )}
          <div class="preflight-prefs" data-preflight-prefs>
            <div class="preflight-prefs-row">
              <div class="preflight-prefs-text">
                <div class="preflight-prefs-line">
                  <span class="muted">本机偏好</span>{' '}
                  <b data-prefs-value>
                    {formatMpChoice(prefs.videoMp, aspect)} · {AUDIO_MODE_LABELS[prefs.audioMode]}
                  </b>
                </div>
                {actualBits.length > 0 && (
                  <div class="preflight-actual small muted" data-preflight-actual title={actualTitle || undefined}>
                    Studio 实际：{actualBits.join(' · ')}
                  </div>
                )}
              </div>
              <Btn sm kind="ghost" icon="settings" data-prefs-open onClick={() => openPrefsDialog()}>
                修改
              </Btn>
            </div>
          </div>
          {change && (
            <div class="preflight-diff" data-prefs-last-change>
              <div class="preflight-diff-head">
                <span>已改本机偏好（未改工程）</span>
                <Btn sm kind="ghost" data-prefs-revert onClick={() => void revertLastPrefChange()}>
                  改回
                </Btn>
              </div>
              {change.rows.map((r) => (
                <div key={r.field} class="preflight-diff-row" data-prefs-diff-row={r.field}>
                  <span class="preflight-diff-label">{r.label}</span>
                  <span class="preflight-diff-old" data-diff-old>
                    {r.oldText}
                  </span>
                  <Icon name="arrow-right" size={12} class="proposal-arrow" />
                  <span class="preflight-diff-new" data-diff-new>
                    {r.newText}
                  </span>
                </div>
              ))}
            </div>
          )}
          {isMock && (
            <label class="preflight-sim" title="仅浏览器预览：假装这台电脑只有 6 GB 显存，用来验证显存紧张和建议分辨率">
              <input
                type="checkbox"
                data-preflight-sim-vram
                checked={preflightSimVram.value}
                onChange={(e) => (preflightSimVram.value = e.currentTarget.checked)}
              />
              <span>模拟显存紧张（预览：假装 6 GB 显卡）</span>
            </label>
          )}
          <p class="preflight-foot small muted">预检只读：不改工程、不改 Studio 设置、不启动任务。任何参数修改都会先显示前后差异。</p>
        </>
      )}
    </div>
  );
}
