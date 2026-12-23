// Round 18 连续性: pure helpers for shot order, adjacent shots, and provenance/hints for first
// frames created from another shot's selected take tail. Nothing here writes state or starts jobs.
import type { Asset, Project, Shot } from './types';

export interface EpisodeShotEntry {
  shotId: string;
  sceneId: string;
  episodeId: string;
  sceneNo: number;
  shotNo: number;
  displayNo: string;
  title: string;
  shot: Shot;
}

/** All shots of one episode in canonical screenplay order (scene order, then shot order). */
export function episodeShotSequence(project: Project, episodeId: string): EpisodeShotEntry[] {
  const episode = project.episodes.find((e) => e.id === episodeId);
  if (!episode) return [];
  const out: EpisodeShotEntry[] = [];
  episode.scenes.forEach((sceneId, sceneIdx) => {
    const scene = project.scenes[sceneId];
    if (!scene) return;
    scene.shots.forEach((shotId, shotIdx) => {
      const shot = project.shots[shotId];
      if (!shot) return;
      const displayNo = `${sceneIdx + 1}-${shotIdx + 1}`;
      out.push({
        shotId,
        sceneId,
        episodeId,
        sceneNo: sceneIdx + 1,
        shotNo: shotIdx + 1,
        displayNo,
        title: shot.visual.trim() || '未命名镜头',
        shot,
      });
    });
  });
  return out;
}

export function adjacentShots(project: Project, episodeId: string, shotId: string): { prev: EpisodeShotEntry | null; next: EpisodeShotEntry | null } {
  const seq = episodeShotSequence(project, episodeId);
  const idx = seq.findIndex((s) => s.shotId === shotId);
  if (idx < 0) return { prev: null, next: null };
  return { prev: seq[idx - 1] ?? null, next: seq[idx + 1] ?? null };
}

export function shotDisplayNo(project: Project, episodeId: string, shotId: string): string {
  return episodeShotSequence(project, episodeId).find((s) => s.shotId === shotId)?.displayNo ?? '';
}

export interface TakeOrderRef {
  id: string;
  shotId: string;
  archivedAt: string;
}

/** 1-based version number of a take within its shot (same order as the candidates list). */
export function takeVersionOf(takes: TakeOrderRef[], takeId: string | null | undefined): number | null {
  if (!takeId) return null;
  const take = takes.find((t) => t.id === takeId);
  if (!take) return null;
  const list = takes
    .filter((t) => t.shotId === take.shotId)
    .slice()
    .sort((a, b) => a.archivedAt.localeCompare(b.archivedAt) || a.id.localeCompare(b.id));
  const idx = list.findIndex((t) => t.id === takeId);
  return idx >= 0 ? idx + 1 : null;
}

export interface TailFrameCandidateView {
  id: string;
  shotId: string;
  sceneId: string;
  episodeId: string;
  displayNo: string;
  takeId: string;
  takeVersion: number | null;
  takeDuration: number | null;
  width?: number;
  height?: number;
  bytes: number;
  /** project-relative preview image path (frames/tc_*.png) */
  file: string;
  available: boolean;
  createdAt: string;
  targetShotId: string;
  targetSceneId: string;
  targetDisplayNo: string;
  targetTitle: string;
  targetVisual: string;
  targetHasFirstFrame: boolean;
  targetFirstFrameLabel: string | null;
}

export interface TailFrameExtractResult {
  candidate: TailFrameCandidateView;
}

export interface TailFrameApplyResult {
  asset: Asset;
  targetShotId: string;
  targetDisplayNo: string;
}

/** How a shot's current first frame relates to the previous shot's selected take. */
export interface ContinuityLinkView {
  assetId: string;
  sourceShotId: string;
  sourceTakeId: string;
  sourceTakeVersion: number | null;
  currentTakeId: string | null;
  currentTakeVersion: number | null;
  /** true when the source shot is now on a different take (or no take) than the one used */
  outdated: boolean;
  noSelection: boolean;
}

/**
 * Provenance link of this shot's first frame, but only when it came from the adjacent previous
 * shot in the same episode. Manually picked images return null.
 */
export function incomingContinuityLink(project: Project, episodeId: string, shotId: string, takes: TakeOrderRef[]): ContinuityLinkView | null {
  const shot = project.shots[shotId];
  if (!shot?.firstFrame) return null;
  const asset = project.assets[shot.firstFrame];
  if (!asset?.sourceShotId || !asset.sourceTakeId) return null;
  const { prev } = adjacentShots(project, episodeId, shotId);
  if (!prev || prev.shotId !== asset.sourceShotId) return null;
  const source = project.shots[asset.sourceShotId];
  if (!source) return null;
  const currentTakeId = source.selectedTakeId ?? null;
  return {
    assetId: asset.id,
    sourceShotId: asset.sourceShotId,
    sourceTakeId: asset.sourceTakeId,
    sourceTakeVersion: takeVersionOf(takes, asset.sourceTakeId),
    currentTakeId,
    currentTakeVersion: takeVersionOf(takes, currentTakeId),
    outdated: currentTakeId !== asset.sourceTakeId,
    noSelection: !currentTakeId,
  };
}

/** Whether the next shot's first frame came from an older take of this shot, so it can be updated. */
export function outgoingContinuityLink(project: Project, episodeId: string, shotId: string, takes: TakeOrderRef[]): ContinuityLinkView | null {
  const { next } = adjacentShots(project, episodeId, shotId);
  if (!next) return null;
  const link = incomingContinuityLink(project, episodeId, next.shotId, takes);
  if (!link || link.sourceShotId !== shotId) return null;
  return link;
}
