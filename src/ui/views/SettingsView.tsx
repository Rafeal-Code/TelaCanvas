// 自定义中心（设置）shell: the section nav (`.settings-nav`) and the section switch
// (`.settings-body`). Each section lives in its own file under views/settings/ (ai, duration,
// blocks, vocab, prompts, frameworks, storage, about + their shared widgets); custom data persists
// through saveCustom, project duration through the set_settings op — see settings/shared.tsx.
import { useEffect, useState } from 'preact/hooks';
import { AboutSection } from './settings/about';
import { AiSection } from './settings/ai';
import { BlocksSection } from './settings/blocks';
import { ColumnsSection } from './settings/columns';
import { DurationSection, PresetsSection } from './settings/duration';
import { FrameworksSection } from './settings/frameworks';
import { PromptsSection } from './settings/prompts';
import { SnapshotsSection, StorageSection } from './settings/storage';
import { VocabSection } from './settings/vocab';

type SectionId = 'ai' | 'duration' | 'presets' | 'columns' | 'blocks' | 'vocab' | 'prompts' | 'frameworks' | 'storage' | 'snapshots' | 'about';

const SECTIONS: { id: SectionId; label: string }[] = [
  { id: 'ai', label: 'AI 服务' },
  { id: 'duration', label: '本项目的时长' },
  { id: 'presets', label: '时长预设' },
  { id: 'columns', label: '分镜列' },
  { id: 'blocks', label: '积木类型' },
  { id: 'vocab', label: '词表' },
  { id: 'prompts', label: '提示词模板' },
  { id: 'frameworks', label: '结构模板' },
  { id: 'storage', label: '存储' },
  { id: 'snapshots', label: '快照' },
  { id: 'about', label: '关于' },
];

export function SettingsView() {
  const [section, setSection] = useState<SectionId>('ai');
  // all sections share one scroll container: switching sections must not leave it sideways
  useEffect(() => {
    const view = document.querySelector<HTMLElement>('.view');
    if (view) view.scrollLeft = 0;
  }, [section]);
  return (
    <div class="page page-wide">
      <div class="page-head">
        <h1 class="page-title">自定义中心</h1>
        <p class="page-desc">接口、时长与积木都按你的习惯来；自定义数据保存在本机，对所有项目生效。</p>
      </div>
      <div class="settings-layout">
        <nav class="settings-nav">
          {SECTIONS.map((s) => (
            <button key={s.id} class={section === s.id ? 'is-active' : ''} onClick={() => setSection(s.id)}>
              {s.label}
            </button>
          ))}
        </nav>
        <div class="settings-body">
          {section === 'ai' && <AiSection />}
          {section === 'duration' && <DurationSection />}
          {section === 'presets' && <PresetsSection />}
          {section === 'columns' && <ColumnsSection />}
          {section === 'blocks' && <BlocksSection />}
          {section === 'vocab' && <VocabSection />}
          {section === 'prompts' && <PromptsSection />}
          {section === 'frameworks' && <FrameworksSection />}
          {section === 'storage' && <StorageSection />}
          {section === 'snapshots' && <SnapshotsSection />}
          {section === 'about' && <AboutSection />}
        </div>
      </div>
    </div>
  );
}
