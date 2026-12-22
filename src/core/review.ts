// Round 15 整场审片: pure review-plan derivation from the project + archived takes.
// The plan is always rebuilt from the current project and take ledger, so changing a shot's
// selected take or reordering shots only changes what actually changed — no cached play state.
import { orderedScenes, shotsOf } from './selectors';
import type { RenderTakeView } from './render';
import type { Project } from './types';

export type ReviewMissingReason = 'no_take' | 'not_selected' | 'selected_missing' | 'source_missing';

export interface ReviewItemView {
  /** stable key for the row/player; changes when the selected take changes */
  key: string;
  shotId: string;
  sceneId: string;
  sceneNo: number;
  sceneLabel: string;
  shotNo: string;
  displayNo: string;
  title: string;
  plannedSeconds: number;
  /** real archived clip duration for a playable selected take; null for placeholders */
  actualSeconds: number | null;
  /** what the continuous review timeline spends on this item (real clip or timed placeholder) */
  timelineSeconds: number;
  kind: 'video' | 'placeholder';
  take: RenderTakeView | null;
  /** V1 / V2 … when the shot has archived takes (for the selected take or for the hint) */
  takeLabel: string | null;
  takeCount: number;
  missingReason: ReviewMissingReason | null;
  missingMessage: string | null;
}

export interface ReviewPlanView {
  episodeId: string;
  items: ReviewItemView[];
  plannedSeconds: number;
  actualSeconds: number;
  timelineSeconds: number;
  missingCount: number;
  videoCount: number;
  placeholderSeconds: number;
}

function positiveSeconds(value: number | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value * 100) / 100 : null;
}

export function buildReviewPlan(project: Project, episodeId: string, takes: RenderTakeView[]): ReviewPlanView {
  const ep = project.episodes.find((e) => e.id === episodeId) ?? project.episodes[0] ?? null;
  const items: ReviewItemView[] = [];
  if (!ep) {
    return { episodeId: '', items, plannedSeconds: 0, actualSeconds: 0, timelineSeconds: 0, missingCount: 0, videoCount: 0, placeholderSeconds: 0 };
  }
  const scenes = orderedScenes(project, ep);
  scenes.forEach((scene, sceneIndex) => {
    const sceneNo = sceneIndex + 1;
    const sceneLabel = [scene.title || `${scene.setting}景`, scene.locationText, scene.time].filter(Boolean).join(' · ');
    const shots = shotsOf(project, scene);
    shots.forEach((shot, shotIndex) => {
      const shotNo = `${sceneNo}-${shotIndex + 1}`;
      const shotTakes = takes.filter((t) => t.shotId === shot.id && !t.orphan).sort((a, b) => a.archivedAt.localeCompare(b.archivedAt) || a.id.localeCompare(b.id));
      const selectedIndex = shot.selectedTakeId ? shotTakes.findIndex((t) => t.id === shot.selectedTakeId) : -1;
      const selected = selectedIndex >= 0 ? shotTakes[selectedIndex] : null;
      const takeLabel = shotTakes.length ? `V${Math.max(1, (selectedIndex >= 0 ? selectedIndex : shotTakes.length - 1) + 1)}` : null;
      const planned = positiveSeconds(shot.duration) ?? 0;
      const title = shot.visual.trim() || [shot.size, shot.movement].filter(Boolean).join(' · ') || '未填写画面';
      const base = {
        key: '',
        shotId: shot.id,
        sceneId: scene.id,
        sceneNo,
        sceneLabel,
        shotNo,
        displayNo: shotNo,
        title,
        plannedSeconds: planned,
        takeCount: shotTakes.length,
        takeLabel,
      };

      if (selected && selected.available) {
        const actual = positiveSeconds(selected.duration);
        items.push({
          ...base,
          key: `${shot.id}|${selected.id}`,
          actualSeconds: actual,
          timelineSeconds: actual ?? planned,
          kind: 'video',
          take: selected,
          missingReason: null,
          missingMessage: null,
        });
        return;
      }

      let reason: ReviewMissingReason;
      let message: string;
      if (selected && !selected.available) {
        reason = 'source_missing';
        message = `已选的 ${takeLabel} 原片文件不在了，先用 ${planned} 秒占位`;
      } else if (shot.selectedTakeId) {
        reason = 'selected_missing';
        message = '选用的版本已不在候选列表里，先用占位顶替';
      } else if (shotTakes.length > 0) {
        reason = 'not_selected';
        message = `已有 ${shotTakes.length} 个候选但还没选用，先用 ${planned} 秒占位`;
      } else {
        reason = 'no_take';
        message = `还没有生成候选，先用 ${planned} 秒占位`;
      }
      items.push({
        ...base,
        takeLabel: selected ? takeLabel : shotTakes.length ? takeLabel : null,
        key: `${shot.id}|placeholder|${reason}`,
        actualSeconds: null,
        timelineSeconds: planned,
        kind: 'placeholder',
        take: null,
        missingReason: reason,
        missingMessage: message,
      });
    });
  });

  const plannedSeconds = round2(items.reduce((n, it) => n + it.plannedSeconds, 0));
  const actualSeconds = round2(items.reduce((n, it) => n + (it.kind === 'video' ? it.actualSeconds ?? 0 : 0), 0));
  const timelineSeconds = round2(items.reduce((n, it) => n + it.timelineSeconds, 0));
  const placeholderSeconds = round2(items.reduce((n, it) => n + (it.kind === 'placeholder' ? it.plannedSeconds : 0), 0));
  return {
    episodeId: ep.id,
    items,
    plannedSeconds,
    actualSeconds,
    timelineSeconds,
    missingCount: items.filter((it) => it.kind === 'placeholder').length,
    videoCount: items.filter((it) => it.kind === 'video').length,
    placeholderSeconds,
  };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
