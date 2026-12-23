// 创作台: the AI console card (and its full-size modal twin).
import { useMemo, useState } from 'preact/hooks';
import type { NodeBox } from '../../core/types';
import { SKILLS } from '../../core/skills';
import type { SkillDef, SkillScope } from '../../core/skills';
import { applyOps } from '../../core/ops';
import { AutoGrow, Btn, Select, Spinner } from '../chrome/fields';
import { pushModal } from '../chrome/Modal';
import { errorMessage, toast } from '../chrome/Toast';
import { NodeFrame } from '../canvas/CanvasView';
import { Lite } from '../components/Lite';
import { S, applyDraft, blockTypes, episode, hasAi, runSkill, sceneNo } from '../state/store';
import { orderedScenes, shotsOf } from '../../core/selectors';
import { fmtSeconds } from '../lib/format';
import { aiMode, setAiMode } from '../state/aiMode';
import type { AiResult } from '../lib/types';

const SCOPE_LABEL: Record<SkillScope, string> = { episode: '整集', scene: '单场', project: '全片' };
const SCOPE_ORDER: SkillScope[] = ['episode', 'scene', 'project'];

const PLACEHOLDER: Record<string, string> = {
  normalize: '把随手写的文字、大纲或别处复制来的剧本贴在这里，AI 会整理成规范的积木块…',
  architect: '一句话故事或主题，例如：雨夜，守塔人和离家出走的少女在码头相遇…',
  short_drama: '题材和卖点，例如：都市逆袭，男主被裁员后…',
  scene_doctor: '想改进哪方面？例如：对白太直白、缺少潜台词（可留空）',
  breakdown: '镜头风格要求，例如：多用特写、节奏快（可留空）',
  prompt_writer: '目标模型或风格要求，例如：Wan2.2，电影感（可留空）',
  bible: '补充设定要求（可留空）',
  mv_mapper: '贴歌词或歌曲段落结构，例如：[前奏 8 拍] [主歌 1] …',
  budget: '目标时长或节奏要求（可留空）',
  audit: '重点关注的问题（可留空）',
  clip_review: '描述生成结果哪里不对，例如：第 2 镜人物脸变了…',
  pack: '生成安排要求（可留空）',
};

export function ConsolePanel({ skill: initialSkill, sceneId: initialScene, instruction: initialInstruction = '' }: { skill?: string; sceneId?: string; instruction?: string }) {
  const project = S.project.value!;
  const ep = episode.value!;
  const [skillId, setSkillId] = useState(initialSkill ?? 'architect');
  const firstEmpty = ep.scenes.find((id) => !project.scenes[id]?.shots.length) ?? ep.scenes[0] ?? '';
  const [target, setTarget] = useState(initialScene ?? firstEmpty);
  const [instruction, setInstruction] = useState(initialInstruction);
  const [result, setResult] = useState<AiResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nativeText, setNativeText] = useState('');
  const skill: SkillDef = SKILLS.find((s) => s.id === skillId) ?? SKILLS[0];
  const busy = S.aiBusy.value;
  const ready = hasAi.value;
  const mode = aiMode.value;
  const epIndex = project.episodes.indexOf(ep) + 1;
  const targetScene = target ? project.scenes[target] : undefined;
  const targetSceneNo = target ? ep.scenes.indexOf(target) + 1 : 0;
  const switchMode = (next: 'native' | 'custom') => {
    setAiMode(next);
    setResult(null);
    setError(null);
    setNativeText('');
  };

  const draft = useMemo(() => {
    if (!result?.ops?.length) return null;
    try {
      const r = applyOps(project, result.ops, { blockTypes: blockTypes(), presets: S.custom.value.presets });
      const epNow = r.project.episodes.find((e) => e.id === ep.id) ?? r.project.episodes[0];
      const shots: { id: string; code: string; duration: number; size: string; angle: string; movement: string; visual: string; dialogue: string }[] = [];
      for (const s of orderedScenes(r.project, epNow)) {
        shotsOf(r.project, s).forEach((sh, idx) => {
          const prev = project.shots[sh.id];
          const changed = !prev || prev.duration !== sh.duration || prev.size !== sh.size || prev.angle !== sh.angle || prev.movement !== sh.movement || prev.visual !== sh.visual || prev.dialogue !== sh.dialogue;
          if (changed) {
            shots.push({ id: sh.id, code: `${sceneNo(r.project, s.id)}-${idx + 1}`, duration: sh.duration, size: sh.size, angle: sh.angle, movement: sh.movement, visual: sh.visual, dialogue: sh.dialogue });
          }
        });
      }
      return { changes: r.changes, shots };
    } catch (e) {
      return { changes: [errorMessage(e)], shots: [] };
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result]);

  const instructionEmpty = instruction.trim().length === 0;

  const run = async () => {
    setError(null);
    setResult(null);
    try {
      const r = await runSkill({
        skill: skill.id,
        instruction: instruction.trim() || undefined,
        episodeId: skill.scope === 'project' ? undefined : ep.id,
        sceneId: skill.scope === 'scene' ? target || undefined : undefined,
      });
      setResult(r);
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const buildNativePrompt = (): string => {
    const scopeText =
      skill.scope === 'project'
        ? `整部《${project.title}》`
        : skill.scope === 'scene'
          ? `第 ${epIndex} 集「${ep.title}」· 第 ${targetSceneNo} 场${targetScene?.title ? `「${targetScene.title}」` : ''}`
          : `第 ${epIndex} 集「${ep.title}」`;
    const ask = instruction.trim() || '按该技能的默认流程处理';
    return [
      `请用 storydesk 技能：${skill.label}（${skill.id}）。`,
      `目标：${scopeText}。`,
      `要求：${ask}。`,
      '先读最新内容，先给我草稿或修改提案，等我确认后再写回工程，不要整份覆盖。',
    ].join('\n');
  };

  const copyNative = () => {
    const text = buildNativePrompt();
    setNativeText(text);
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard
        .writeText(text)
        .then(() => toast('已复制指令，粘贴到右下角对话发送'))
        .catch(() => toast('已生成指令，请手动复制下面的文字'));
    } else {
      toast('已生成指令，请手动复制下面的文字');
    }
  };

  return (
    <div class="console">
      <div class="console-mode" role="radiogroup" aria-label="AI 方式">
        <button
          type="button"
          role="radio"
          aria-checked={mode === 'native'}
          class={`console-mode-opt${mode === 'native' ? ' is-on' : ''}`}
          data-ai-mode="native"
          onClick={() => switchMode('native')}
        >
          ZCode 对话（默认 · 不用 Key）
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={mode === 'custom'}
          class={`console-mode-opt${mode === 'custom' ? ' is-on' : ''}`}
          data-ai-mode="custom"
          onClick={() => switchMode('custom')}
        >
          使用自配 API
        </button>
      </div>
      <div class="console-scope">
        <Select
          class="console-skill"
          popClass="console-sel-pop"
          minWidth={0}
          value={skillId}
          aria-label="技能"
          groups={SCOPE_ORDER.filter((s) => SKILLS.some((k) => k.scope === s)).map((scope) => ({
            label: SCOPE_LABEL[scope],
            options: SKILLS.filter((k) => k.scope === scope).map((k) => ({ value: k.id, label: k.label, hint: k.description })),
          }))}
          onChange={(v) => (setSkillId(v), setResult(null), setError(null))}
        />
        {skill.scope === 'scene' && (
          <Select
            class="console-target"
            popClass="console-sel-pop"
            minWidth={0}
            value={target}
            aria-label="目标场次"
            options={ep.scenes.map((id, i) => ({ value: id, label: `第 ${i + 1} 场${project.scenes[id]?.title ? ` · ${project.scenes[id].title}` : ''}` }))}
            onChange={setTarget}
          />
        )}
      </div>
      <div class="small muted console-desc">
        {skill.description.slice(0, -7)}
        <span class="tail">{skill.description.slice(-7)}</span>
      </div>
      {mode === 'native' ? (
        <div class="console-self-api">
          <span class="console-badge">ZCode 对话</span>
          <span class="small muted">不用填 Key：点下面的按钮会生成一段指令，复制后粘贴到右下角 ZCode 对话发送，由 ZCode 直接完成，结果回到这里预览。</span>
        </div>
      ) : (
        <div class="console-self-api">
          <span class="console-badge">使用自配 API</span>
          <span class="small muted">走你在「设置 → AI 服务」配的接口（需要 Key）；没有 Key 可在上方切回「ZCode 对话」，或去设置里配置接口。</span>
        </div>
      )}
      <AutoGrow value={instruction} minHeight={84} placeholder={PLACEHOLDER[skill.id] ?? '写下你的要求…'} onInput={(v) => setInstruction(v)} />
      <div class="row wrap">
        {mode === 'native' ? (
          <Btn kind="primary" icon="copy" data-console-copy disabled={skill.scope === 'scene' && !target} onClick={copyNative}>
            复制指令，去右下角发送
          </Btn>
        ) : ready ? (
          <>
            <Btn kind="primary" icon="sparkle" disabled={busy || instructionEmpty || (skill.scope === 'scene' && !target)} onClick={() => void run()}>
              {busy ? <Spinner size={14} /> : null}
              {busy ? 'AI 正在写…' : skill.output === 'report' ? '生成报告' : '生成草稿'}
            </Btn>
            {instructionEmpty && !busy && <span class="small muted console-empty-reason">请先输入需求再生成</span>}
          </>
        ) : (
          <Btn kind="primary" icon="settings" onClick={() => (S.view.value = 'settings')}>
            去配置 AI 接口
          </Btn>
        )}
      </div>
      {mode === 'native' && nativeText && (
        <div class="console-out console-instruction" data-console-instruction>
          <h4>发给右下角对话的指令</h4>
          <div class="console-instruction-text">{nativeText}</div>
        </div>
      )}
      {error && <div class="callout danger">{error}</div>}
      {result && !error && (
        <>
          {result.ops?.length ? (
            <>
              <div class="console-out">
                <h4>{result.summary || '草稿预览'}</h4>
                {(draft?.shots.length ?? 0) > 0 && (
                  <div class="draft-shots">
                    {draft!.shots.map((sh) => (
                      <div key={sh.id} class="draft-shot" data-shot-code={sh.code}>
                        <div class="draft-shot-head">
                          <strong class="draft-shot-no">{sh.code}</strong>
                          <span class="draft-shot-dur">{fmtSeconds(sh.duration)} 秒</span>
                          {sh.size && <span class="draft-shot-size">{sh.size}</span>}
                          {sh.movement && <span class="draft-shot-move">{sh.movement}</span>}
                        </div>
                        {sh.visual && (
                          <div class="draft-shot-line">
                            <span class="draft-shot-label">画面</span>
                            <span>{sh.visual}</span>
                          </div>
                        )}
                        {sh.dialogue && (
                          <div class="draft-shot-line">
                            <span class="draft-shot-label">台词</span>
                            <span>{sh.dialogue}</span>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
                {(draft?.shots.length ?? 0) === 0 && (
                  <ul>
                    {(draft?.changes ?? []).slice(0, 10).map((c, i) => (
                      <li key={i}>{c}</li>
                    ))}
                  </ul>
                )}
                {(draft?.shots.length ?? 0) > 0 && (draft?.changes.length ?? 0) > draft!.shots.length && (
                  <div class="draft-other muted small">另含非镜头变更 {draft!.changes.length - draft!.shots.length} 项（应用后可撤销）</div>
                )}
              </div>
              <div class="row">
                <Btn kind="primary" icon="check" onClick={() => (applyDraft(result.ops!), setResult(null))}>
                  应用到画布
                </Btn>
                <Btn kind="ghost" onClick={() => setResult(null)}>
                  放弃
                </Btn>
                <span class="small muted console-hint">应用后可 Ctrl+Z 撤销</span>
              </div>
            </>
          ) : result.report ? (
            <>
              <div class="console-out">
                <Lite text={result.report} />
              </div>
              <div class="row">
                <Btn kind="ghost" icon="copy" onClick={() => void navigator.clipboard?.writeText(result.report ?? '')}>
                  复制
                </Btn>
                <Btn kind="ghost" onClick={() => setResult(null)}>
                  清空
                </Btn>
              </div>
            </>
          ) : (
            <div class="callout warn">AI 没有返回可应用的内容。{result.raw ? ` 原始输出：${result.raw.slice(0, 300)}` : ''}</div>
          )}
        </>
      )}
    </div>
  );
}

export function ConsoleNode({ id, box }: { id: string; box: NodeBox }) {
  return (
    <NodeFrame id={id} box={box} icon="sparkle" title="创作台" hasIn={false} summary="选技能、选对象：AI 的草稿先预览，再应用">
      <ConsolePanel />
    </NodeFrame>
  );
}

export function openConsoleModal(opts: { skill?: string; sceneId?: string; instruction?: string } = {}) {
  // without an AI key the console's own primary button says so and leads to the settings
  pushModal({
    title: (
      <span class="row">
        创作台 <span class="muted small" style="fontWeight: 400">ZCode 对话 / 使用自配 API 可切换 · 草稿先预览，再应用</span>
      </span>
    ),
    size: 'lg',
    render: () => ({ body: <ConsolePanel {...opts} /> }),
  });
}
