// Round 17 首帧生成 UI: a small prompt dialog for generating an image candidate in Studio and the
// candidate strip inside the shot panel's 首帧 section. Candidates stay separate from the shot's
// actual first frame until the user clicks 「用这版作首帧」; old candidates keep their frozen input.
import { useEffect, useState } from 'preact/hooks';
import { FRAME_ASPECTS, FRAME_MEGAPIXELS, FRAME_STAGE_LABEL, formatFrameElapsed, isActiveFrameStage } from '../../core/frameGen';
import type { FrameCandidateView, FrameJobView } from '../../core/frameGen';
import { AutoGrow, Btn, Select, Spinner } from '../chrome/fields';
import { pushModal } from '../chrome/Modal';
import { Icon } from '../chrome/icons';
import { S, whenSaved } from '../state/store';
import { bindFrameCandidate, frameCandidates, frameClock, frameGenerating, frameJobs, generateFrameCandidate, refreshFrameJobs, saveFrameCandidateAsAsset, useFrameImage } from '../state/frameGen';
import { fmtTime } from '../lib/format';

function supportedAspect(raw: string): string {
  const a = (raw || '').trim();
  return (FRAME_ASPECTS as readonly string[]).includes(a) ? a : '16:9';
}

function FrameGenForm({ shotId, close }: { shotId: string; close: () => void }) {
  const project = S.project.value;
  const shot = project?.shots[shotId];
  const [prompt, setPrompt] = useState(() => (shot?.visual ?? '').trim());
  const [promptNeg, setPromptNeg] = useState(() => (shot?.negative ?? '').trim());
  const [aspect, setAspect] = useState(() => supportedAspect(project?.settings.aspect ?? '16:9'));
  const [error, setError] = useState<string | null>(null);
  const busy = frameGenerating.value;

  if (!project || !shot) return <div class="empty">这个镜头已经不在工程里了</div>;

  const submit = async () => {
    if (!prompt.trim() || busy) return;
    setError(null);
    await whenSaved();
    const ok = await generateFrameCandidate({ shotId, prompt: prompt.trim(), promptNeg: promptNeg.trim(), aspect });
    if (ok) close();
    else setError('这次没有提交成功；如果 Studio 未启动或没就绪，启动后可以再点一次。');
  };

  return (
    <div class="col frame-gen-form" data-frame-gen-dialog data-frame-gen-shot={shotId}>
      <div class="callout">
        用 Studio 的生图模型为这一镜生成首帧候选。候选会单独保存在工程的 <b>frames</b> 文件夹里，不会自动替换首帧，也不会改动已生成的视频；生成后需要你点「用这版作首帧」才会绑定。
      </div>
      <label class="field">
        <span>开场画面描述</span>
        <AutoGrow value={prompt} minHeight={110} placeholder="例如：雨夜码头，黄色雨衣的少女提着灯回头，画面定格在灯塔亮起的一瞬。" onInput={setPrompt} />
      </label>
      <label class="field">
        <span>不要出现的内容（可选）</span>
        <input class="input" value={promptNeg} placeholder="例如：文字水印、多余的手指" onInput={(e) => setPromptNeg((e.currentTarget as HTMLInputElement).value)} />
      </label>
      <div class="row wrap" style={{ gap: 12 }}>
        <label class="field" style={{ minWidth: 140 }}>
          <span>画幅</span>
          <Select value={aspect} options={FRAME_ASPECTS.map((a) => ({ value: a, label: a }))} onChange={setAspect} />
        </label>
        <label class="field" style={{ minWidth: 150 }}>
          <span>清晰度</span>
          <div class="input frame-gen-static">4MP（约 2560×1440，按画幅调整）</div>
        </label>
      </div>
      {error && (
        <div class="callout danger" data-frame-gen-error>
          {error}
        </div>
      )}
      <div class="row wrap">
        <Btn kind="primary" icon="sparkle" data-frame-gen-submit disabled={busy || !prompt.trim()} onClick={() => void submit()}>
          {busy ? <Spinner size={14} /> : null}
          {busy ? '正在提交…' : '开始生成首帧候选'}
        </Btn>
        <Btn kind="ghost" disabled={busy} onClick={close}>
          取消
        </Btn>
        <span class="small muted">模型：Studio 自动选择本机已装的生图底座（{FRAME_MEGAPIXELS.toUpperCase()}）</span>
      </div>
    </div>
  );
}

export function openFrameGenDialog(shotId: string): void {
  if (!S.project.value?.shots[shotId]) return;
  pushModal({
    title: '生成首帧候选',
    size: 'lg',
    render: (close) => ({ body: <FrameGenForm shotId={shotId} close={close} /> }),
  });
}

function CandidateImage({ id, alt }: { id: string; alt: string }) {
  const img = useFrameImage(id);
  if (img.url) return <img src={img.url} alt={alt} data-frame-candidate-img />;
  if (img.error) {
    return (
      <span class="frame-candidate-img-missing" data-frame-candidate-img-error>
        <Icon name="image" size={18} />
        <span class="small muted">图片预览加载不了</span>
      </span>
    );
  }
  return (
    <span class="frame-candidate-img-missing">
      <Spinner size={16} />
    </span>
  );
}

function CandidateCard({
  cand,
  version,
  bound,
  shotId,
}: {
  cand: FrameCandidateView;
  version: number;
  bound: boolean;
  shotId: string;
}) {
  const [showInput, setShowInput] = useState(false);
  const [binding, setBinding] = useState(false);
  const [saving, setSaving] = useState(false);
  const bind = async () => {
    if (binding || bound) return;
    setBinding(true);
    try {
      await whenSaved();
      await bindFrameCandidate(shotId, cand.id);
    } finally {
      setBinding(false);
    }
  };
  const saveAsAsset = async () => {
    if (saving) return;
    setSaving(true);
    try {
      await whenSaved();
      await saveFrameCandidateAsAsset(shotId, cand.id);
    } finally {
      setSaving(false);
    }
  };
  const sizeLabel = [cand.aspect, cand.megapixels, cand.width && cand.height ? `${cand.width}×${cand.height}` : cand.size].filter(Boolean).join(' · ');
  return (
    <div class={`frame-candidate${bound ? ' is-bound' : ''}`} data-frame-candidate={cand.id} data-frame-candidate-shot={cand.shotId} data-frame-bound={bound ? '1' : '0'} data-frame-available={cand.available ? '1' : '0'}>
      <div class="frame-candidate-thumb">
        {cand.available ? <CandidateImage id={cand.id} alt={`首帧候选 V${version}`} /> : (
          <span class="frame-candidate-img-missing">
            <Icon name="alert" size={18} />
            <span class="small muted">原文件丢失</span>
          </span>
        )}
      </div>
      <div class="frame-candidate-body">
        <div class="frame-candidate-head">
          <span class="frame-candidate-title">候选 V{version}</span>
          {bound ? (
            <span class="badge ok" data-frame-candidate-badge data-frame-status="bound">
              当前首帧
            </span>
          ) : (
            <span class="badge neutral" data-frame-candidate-badge data-frame-status="new">
              新候选
            </span>
          )}
          <span class="small muted num">{fmtTime(cand.archivedAt)}</span>
        </div>
        <div class="small frame-candidate-prompt ellipsis" title={cand.prompt} data-frame-candidate-prompt>
          {cand.prompt}
        </div>
        <div class="small muted frame-candidate-meta">
          <span>{cand.modelLabel}</span>
          <span class="num">种子 {cand.seed ?? '—'}</span>
          <span class="num">{sizeLabel}</span>
        </div>
        <div class="row wrap frame-candidate-actions">
          <Btn
            sm
            kind={bound ? 'soft' : 'primary'}
            icon={bound ? 'check' : 'image'}
            data-frame-bind={cand.id}
            disabled={bound || binding || !cand.available}
            onClick={() => void bind()}
          >
            {bound ? '当前首帧' : binding ? '正在设为素材…' : '用这版作首帧'}
          </Btn>
          <Btn
            sm
            kind="outline"
            icon="copy"
            data-frame-save-asset={cand.id}
            disabled={saving || !cand.available}
            onClick={() => void saveAsAsset()}
          >
            {saving ? '正在存…' : '存为素材（可作参考）'}
          </Btn>
          <Btn sm kind="outline" icon={showInput ? 'chevron-up' : 'chevron-down'} data-frame-input-toggle={cand.id} onClick={() => setShowInput((v) => !v)}>
            {showInput ? '收起输入' : '查看输入'}
          </Btn>
        </div>
        {showInput && (
          <div class="frame-candidate-input" data-frame-input={cand.id}>
            <div class="frame-input-row">
              <span class="muted">画面描述</span>
              <span data-frame-input-prompt>{cand.prompt}</span>
            </div>
            {cand.promptNeg && (
              <div class="frame-input-row">
                <span class="muted">负向描述</span>
                <span data-frame-input-neg>{cand.promptNeg}</span>
              </div>
            )}
            <div class="frame-input-row">
              <span class="muted">画幅 / 尺寸</span>
              <span data-frame-input-aspect>
                {sizeLabel}
              </span>
            </div>
            <div class="frame-input-row">
              <span class="muted">模型</span>
              <span data-frame-input-model>{cand.modelLabel}</span>
            </div>
            <div class="frame-input-row">
              <span class="muted">种子 / 任务号</span>
              <span class="num">
                <span data-frame-input-seed>{cand.seed ?? '—'}</span> · <span data-frame-input-task>{cand.taskId ?? '—'}</span>
              </span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function JobCard({ job }: { job: FrameJobView }) {
  const now = frameClock.value;
  const elapsed = Math.max(0, now - Date.parse(job.createdAt));
  const active = isActiveFrameStage(job.stage);
  return (
    <div class={`frame-job${active ? ' is-active' : ' is-problem'}`} data-frame-job data-frame-job-id={job.id} data-frame-job-stage={job.stage} data-frame-job-shot={job.shotId}>
      <div class="frame-job-head">
        <span class="badge neutral">{job.displayNo}</span>
        <span class={`badge ${job.stage === 'failed' ? 'bad' : job.stage === 'unknown' ? 'warn' : 'info'}`} data-frame-job-badge>
          {FRAME_STAGE_LABEL[job.stage]}
        </span>
        {active && <span class="small muted num">已用 {formatFrameElapsed(elapsed)}</span>}
        {active && <Spinner size={13} />}
      </div>
      <div class="small ellipsis" title={job.input.prompt}>
        {job.input.prompt}
      </div>
      <div class="small muted">
        {job.input.aspect} · {job.modelLabel}
        {job.taskId ? ` · 任务 ${job.taskId}` : ''}
      </div>
      {job.error && (
        <div class="small frame-job-error" data-frame-job-error>
          {job.error}
        </div>
      )}
      {job.stage === 'unknown' && <div class="small muted">插件不会自动重发；可以先去 Studio 的任务历史里核对。</div>}
    </div>
  );
}

/** Candidate strip shown inside the shot panel's 首帧 section. */
export function FrameCandidatesBlock({ shotId }: { shotId: string }) {
  const project = S.project.value;
  const allCandidates = frameCandidates.value;
  const allJobs = frameJobs.value;
  const clock = frameClock.value;
  void clock;
  useEffect(() => {
    void refreshFrameJobs();
  }, [shotId]);

  const shot = project?.shots[shotId];
  const candidates = allCandidates
    .filter((c) => c.shotId === shotId)
    .sort((a, b) => a.archivedAt.localeCompare(b.archivedAt) || a.id.localeCompare(b.id));
  const jobs = allJobs
    .filter((j) => j.shotId === shotId && j.stage !== 'ready')
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 4);
  if (!project || !shot) return null;
  if (!candidates.length && !jobs.length) return null;
  const boundAssetId = (candId: string) => `a_${candId}`;
  const versionOf = (candId: string) => candidates.findIndex((c) => c.id === candId) + 1;
  return (
    <div class="frame-candidates" data-frame-candidates data-frame-candidates-shot={shotId}>
      <div class="frame-candidates-head">
        <span class="shot-panel-label">首帧候选</span>
        <span class="small muted">
          {candidates.length ? `${candidates.length} 个 · 单独选用，点按钮才会绑定到上面的首帧` : '生成中'}
        </span>
      </div>
      {jobs.map((job) => (
        <JobCard key={job.id} job={job} />
      ))}
      {candidates.map((cand) => (
        <CandidateCard
          key={cand.id}
          cand={cand}
          version={versionOf(cand.id)}
          bound={shot.firstFrame === boundAssetId(cand.id)}
          shotId={shotId}
        />
      ))}
    </div>
  );
}
