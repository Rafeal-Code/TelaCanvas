// Round 17 首帧生成: panel state for Studio image candidates. Candidates and jobs stay in their
// own signals/ledger; generating never touches shot.firstFrame, and binding goes through the normal
// undoable project commit (add_asset + update_shot) only when the user clicks 用这版作首帧.
import { effect, signal } from '@preact/signals';
import { useEffect, useState } from 'preact/hooks';
import type { Asset } from '../../core/types';
import { isActiveFrameStage } from '../../core/frameGen';
import type { FrameCandidateView, FrameJobView, FrameJobsResult } from '../../core/frameGen';
import type { Op } from '../../core/ops';
import { errorMessage, toast } from '../chrome/Toast';
import { call } from '../lib/transport';
import { S } from './state';
import { commit } from './queue';

export const frameJobs = signal<FrameJobView[]>([]);
export const frameCandidates = signal<FrameCandidateView[]>([]);
export const frameGenerating = signal(false);
/** ticks while an image job is active so elapsed seconds update without fake percentages */
export const frameClock = signal(Date.now());

function applyFrame(res: FrameJobsResult | null | undefined): void {
  frameJobs.value = res?.jobs ?? [];
  frameCandidates.value = res?.candidates ?? [];
  frameClock.value = Date.now();
}

let jobsSeq = 0;

export async function refreshFrameJobs(): Promise<FrameJobsResult | null> {
  const path = S.projectPath.value;
  if (!path) return null;
  const my = ++jobsSeq;
  try {
    const res = await call<FrameJobsResult>('frame.jobs', {});
    if (my !== jobsSeq || S.projectPath.value !== path) return null;
    applyFrame(res);
    return res;
  } catch {
    return null;
  }
}

export async function generateFrameCandidate(input: {
  shotId: string;
  prompt: string;
  promptNeg: string;
  aspect: string;
}): Promise<boolean> {
  if (frameGenerating.value) return false;
  frameGenerating.value = true;
  try {
    const res = await call<FrameJobsResult>('frame.generate', input);
    applyFrame(res);
    toast('首帧候选已提交给 Studio，生成中…');
    return true;
  } catch (e) {
    toast(errorMessage(e), 'err');
    // an ambiguous / failed submission may have left a failed/unknown job in the ledger
    void refreshFrameJobs();
    return false;
  } finally {
    frameGenerating.value = false;
  }
}

/** Explicitly bind one archived candidate as this shot's first frame (undoable; never edits videos). */
export async function bindFrameCandidate(shotId: string, candidateId: string): Promise<boolean> {
  const project = S.project.value;
  if (!project || !project.shots[shotId]) return false;
  const cand = frameCandidates.value.find((c) => c.id === candidateId && c.shotId === shotId);
  if (!cand) {
    toast('这个首帧候选不属于当前镜头', 'err');
    return false;
  }
  if (!cand.available) {
    toast('这个首帧候选的图片文件已不在工程目录里', 'err');
    return false;
  }
  try {
    const res = await call<{ asset: Asset }>('frame.materialize', { shotId, id: candidateId });
    const latest = S.project.value ?? project;
    const ops: Op[] = [];
    if (!latest.assets[res.asset.id]) ops.push({ op: 'add_asset', asset: res.asset });
    ops.push({ op: 'update_shot', id: shotId, patch: { firstFrame: res.asset.id } });
    const changes = commit(ops);
    if (!changes) return false;
    toast('已把这一版设为首帧（可以撤销）；旧视频和旧首帧候选都保留着');
    return true;
  } catch (e) {
    toast(errorMessage(e), 'err');
    return false;
  }
}

/** Materialize a candidate into project assets without binding it as firstFrame (usable as a reference). */
export async function saveFrameCandidateAsAsset(shotId: string, candidateId: string): Promise<Asset | null> {
  const project = S.project.value;
  if (!project || !project.shots[shotId]) return null;
  const cand = frameCandidates.value.find((c) => c.id === candidateId && c.shotId === shotId);
  if (!cand) {
    toast('这个首帧候选不属于当前镜头', 'err');
    return null;
  }
  if (!cand.available) {
    toast('这个首帧候选的图片文件已不在工程目录里', 'err');
    return null;
  }
  try {
    const res = await call<{ asset: Asset }>('frame.materialize', { shotId, id: candidateId });
    const latest = S.project.value ?? project;
    if (!latest.assets[res.asset.id]) {
      const changes = commit([{ op: 'add_asset', asset: res.asset } as Op]);
      if (!changes) return null;
    }
    toast('已存为素材（可以撤销）；可到镜头「参考图」里选它作场景/人物参考');
    return res.asset;
  } catch (e) {
    toast(errorMessage(e), 'err');
    return null;
  }
}

const imageCache = new Map<string, Promise<string>>();

export function frameImageUrl(id: string): Promise<string> {
  let p = imageCache.get(id);
  if (!p) {
    p = call<{ dataBase64: string; mime: string }>('frame.read', { id })
      .then((r) => `data:${r.mime || 'image/png'};base64,${r.dataBase64}`)
      .catch((e) => {
        imageCache.delete(id);
        throw e;
      });
    imageCache.set(id, p);
  }
  return p;
}

export function useFrameImage(id: string | undefined): { url: string | null; error: string | null } {
  const [state, setState] = useState<{ url: string | null; error: string | null }>({ url: null, error: null });
  useEffect(() => {
    if (!id) {
      setState({ url: null, error: null });
      return;
    }
    let alive = true;
    setState({ url: null, error: null });
    frameImageUrl(id).then(
      (url) => alive && setState({ url, error: null }),
      (e) => alive && setState({ url: null, error: e instanceof Error ? e.message : String(e) }),
    );
    return () => {
      alive = false;
    };
  }, [id]);
  return state;
}

let syncStarted = false;

/** Called once from store.start: load the ledger on project change and poll active image jobs. */
export function startFrameSync(): void {
  if (syncStarted) return;
  syncStarted = true;
  let lastPath = '';
  effect(() => {
    const path = S.projectPath.value;
    if ((path ?? '') === lastPath) return;
    lastPath = path ?? '';
    frameJobs.value = [];
    frameCandidates.value = [];
    imageCache.clear();
    if (path && S.project.value) void refreshFrameJobs();
  });
  setInterval(() => {
    if (!S.projectPath.value || document.visibilityState === 'hidden') return;
    if (!frameJobs.value.some((j) => isActiveFrameStage(j.stage))) return;
    frameClock.value = Date.now();
    void refreshFrameJobs();
  }, 700);
}
