// Which section to open when another view links into 自定义中心 (e.g. preflight → 本项目的时长).
import { signal } from '@preact/signals';

export type SettingsSectionId = 'ai' | 'canvas' | 'duration' | 'presets' | 'columns' | 'blocks' | 'vocab' | 'prompts' | 'frameworks' | 'storage' | 'snapshots' | 'about';

export const pendingSettingsSection = signal<SettingsSectionId | null>(null);
