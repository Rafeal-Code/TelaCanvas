// 创作台: the AI console card (and its full-size modal twin).
import { useMemo, useState } from 'preact/hooks';
import type { NodeBox } from '../../core/types';
import { SKILLS } from '../../core/skills';
import type { SkillDef, SkillScope } from '../../core/skills';
import { applyOps } from '../../core/ops';
import { AutoGrow, Btn, Spinner } from '../chrome/fields';
import { pushModal } from '../chrome/Modal';
import { errorMessage, toast } from '../chrome/Toast';
import { NodeFrame } from '../canvas/CanvasView';
import { Lite } from '../components/Lite';
import { S, applyDraft, blockTypes, episode, hasAi, runSkill } from '../state/store';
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
  const skill: SkillDef = SKILLS.find((s) => s.id === skillId) ?? SKILLS[0];
  const busy = S.aiBusy.value;
  const ready = hasAi.value;

  const changes = useMemo(() => {
    if (!result?.ops?.length) return null;
    try {
      return applyOps(project, result.ops, { blockTypes: blockTypes(), presets: S.custom.value.presets }).changes;
    } catch (e) {
      return [errorMessage(e)];
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result]);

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

  return (
    <div class="console">
      <div class="console-scope">
        <select class="select" style={{ flex: 1, minWidth: 0 }} value={skillId} onChange={(e) => (setSkillId((e.currentTarget as HTMLSelectElement).value), setResult(null), setError(null))} aria-label="技能">
          {SCOPE_ORDER.filter((s) => SKILLS.some((k) => k.scope === s)).map((scope) => (
            <optgroup key={scope} label={SCOPE_LABEL[scope]}>
              {SKILLS.filter((k) => k.scope === scope).map((k) => (
                <option key={k.id} value={k.id}>
                  {k.label}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        {skill.scope === 'scene' && (
          <select class="select" style={{ flex: 1, minWidth: 0 }} value={target} onChange={(e) => setTarget((e.currentTarget as HTMLSelectElement).value)} aria-label="目标场次">
            {ep.scenes.map((id, i) => (
              <option key={id} value={id}>
                第 {i + 1} 场{project.scenes[id]?.title ? ` · ${project.scenes[id].title}` : ''}
              </option>
            ))}
          </select>
        )}
      </div>
      <div class="small muted">{skill.description}</div>
      <AutoGrow value={instruction} minHeight={84} placeholder={PLACEHOLDER[skill.id] ?? '写下你的要求…'} onInput={(v) => setInstruction(v)} />
      <div class="row wrap">
        <Btn kind="primary" icon="sparkle" disabled={busy || !ready || (skill.scope === 'scene' && !target)} onClick={() => void run()}>
          {busy ? <Spinner size={14} /> : null}
          {busy ? 'AI 正在写…' : skill.output === 'report' ? '生成报告' : '生成草稿'}
        </Btn>
        {!ready && (
          <span class="small">
            还没配置 AI 接口 →{' '}
            <button class="link" onClick={() => (S.view.value = 'settings')}>
              去设置
            </button>
          </span>
        )}
      </div>
      {error && <div class="callout danger">{error}</div>}
      {result && !error && (
        <>
          {result.ops?.length ? (
            <>
              <div class="console-out">
                <h4>{result.summary || '草稿预览'}</h4>
                <ul>
                  {(changes ?? []).slice(0, 10).map((c, i) => (
                    <li key={i}>{c}</li>
                  ))}
                </ul>
                {(changes ?? []).length > 10 && <div class="muted">…另有 {changes!.length - 10} 处</div>}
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
    <NodeFrame id={id} box={box} icon="sparkle" title="创作台" hasIn={false}>
      <ConsolePanel />
    </NodeFrame>
  );
}

export function openConsoleModal(opts: { skill?: string; sceneId?: string; instruction?: string } = {}) {
  pushModal({
    title: (
      <span class="row">
        创作台 <span class="muted small" style="fontWeight: 400">AI 草稿先预览，再应用</span>
      </span>
    ),
    size: 'lg',
    render: () => ({ body: <ConsolePanel {...opts} /> }),
  });
  if (!hasAi.value) toast('还没有配置 AI 接口，生成前请先到「设置」里填写', 'err');
}
