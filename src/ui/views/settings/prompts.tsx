// 「提示词模板」section of the 自定义中心: the t2v / i2v prompt templates with the placeholder
// chips and a live preview rendered against the project's first shot (composeShotPrompt).
import { useMemo, useState } from 'preact/hooks';
import { composeShotPrompt } from '../../../core/prompts';
import { AutoGrow, Btn } from '../../chrome/fields';
import { toast } from '../../chrome/Toast';
import { blockTypes, S } from '../../state/store';
import { editCustom } from './shared';

const PLACEHOLDERS = ['size', 'sizeEn', 'angle', 'movement', 'visual', 'visualShort', 'dialogue', 'sfx', 'music', 'transition', 'aspect', 'duration', 'looks', 'cast', 'location', 'audio', 'negative', 'notes', 'refs'];

export function PromptsSection() {
  const tpl = S.custom.value.promptTemplates;
  const [draft, setDraft] = useState(() => ({ t2v: tpl.t2v, i2v: tpl.i2v }));
  const project = S.project.value;
  const firstShot = useMemo(() => {
    if (!project) return null;
    for (const e of project.episodes) {
      for (const sceneId of e.scenes) {
        for (const shotId of project.scenes[sceneId]?.shots ?? []) {
          const shot = project.shots[shotId];
          if (shot) return shot;
        }
      }
    }
    return null;
  }, [project]);
  const preview = project && firstShot ? composeShotPrompt(project, firstShot, draft.t2v, blockTypes()) : null;
  return (
    <>
      <div class="card">
        <div class="card-head">
          <h3>提示词模板</h3>
          <Btn sm kind="primary" icon="save" onClick={() => editCustom((c) => ({ ...c, promptTemplates: { ...draft } }), () => toast('提示词模板已保存'))}>
            保存
          </Btn>
        </div>
        <div class="card-body">
          <div class="field">
            <span class="field-label">文生视频（t2v）</span>
            <AutoGrow value={draft.t2v} minHeight={64} onInput={(v) => setDraft((d) => ({ ...d, t2v: v }))} />
          </div>
          <div class="field">
            <span class="field-label">图生视频（i2v，首帧参考）</span>
            <AutoGrow value={draft.i2v} minHeight={64} onInput={(v) => setDraft((d) => ({ ...d, i2v: v }))} />
          </div>
          <div class="row wrap">
            {PLACEHOLDERS.map((p) => (
              <span key={p} class="chip">
                {'{{'}
                {p}
                {'}}'}
              </span>
            ))}
          </div>
        </div>
      </div>
      <div class="card">
        <div class="card-head">
          <h3>预览 · 当前项目第一个镜头</h3>
        </div>
        <div class="card-body">
          {preview !== null ? (
            <div class="prompt-preview">{preview}</div>
          ) : (
            <div class="empty">当前项目还没有镜头；生成一个分镜后，这里会按模板实时出一条提示词。</div>
          )}
        </div>
      </div>
    </>
  );
}
