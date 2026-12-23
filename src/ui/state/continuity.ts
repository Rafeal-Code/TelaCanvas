// Round 18 连续性: panel helpers for extracting a selected take's tail frame, reading its preview
// image, and applying it to the next shot via a normal undoable project commit. Never submits
// generation and never changes the source shot's selected version.
import { signal } from '@preact/signals';
import { useEffect, useState } from 'preact/hooks';
import type { TailFrameApplyResult, TailFrameCandidateView } from '../../core/continuity';
import type { Op } from '../../core/ops';
import { errorMessage, toast } from '../chrome/Toast';
import { call } from '../lib/transport';
import { S } from './state';
import { commit, whenSaved } from './queue';

/** shot id whose tail extraction is currently running (keeps button feedback local) */
export const tailExtracting = signal<string | null>(null);

export async function extractTailFrameForShot(shotId: string): Promise<TailFrameCandidateView | null> {
  if (tailExtracting.value) return null;
  tailExtracting.value = shotId;
  try {
    await whenSaved();
    const res = await call<{ candidate: TailFrameCandidateView }>('continuity.extract', { shotId });
    return res.candidate;
  } catch (e) {
    toast(errorMessage(e), 'err');
    return null;
  } finally {
    if (tailExtracting.value === shotId) tailExtracting.value = null;
  }
}

export async function applyTailFrameCandidate(candidate: TailFrameCandidateView): Promise<boolean> {
  try {
    await whenSaved();
    const res = await call<TailFrameApplyResult>('continuity.apply', { id: candidate.id });
    const latest = S.project.value;
    if (!latest || !latest.shots[res.targetShotId]) {
      toast('下一镜已经不在工程里了', 'err');
      return false;
    }
    const ops: Op[] = [];
    if (!latest.assets[res.asset.id]) ops.push({ op: 'add_asset', asset: res.asset });
    ops.push({ op: 'update_shot', id: res.targetShotId, patch: { firstFrame: res.asset.id } });
    const changes = commit(ops);
    if (!changes) return false;
    toast(`已给镜头 ${res.targetDisplayNo} 设为首帧（可以撤销）；旧首帧和旧视频都保留着，没有启动生成`);
    return true;
  } catch (e) {
    toast(errorMessage(e), 'err');
    return false;
  }
}

const imageCache = new Map<string, Promise<string>>();

export function tailFrameImageUrl(id: string, projectPath: string | null): Promise<string> {
  const key = `${projectPath ?? ''}::${id}`;
  let p = imageCache.get(key);
  if (!p) {
    p = call<{ dataBase64: string; mime: string }>('continuity.read', { id })
      .then((r) => `data:${r.mime || 'image/png'};base64,${r.dataBase64}`)
      .catch((e) => {
        imageCache.delete(key);
        throw e;
      });
    imageCache.set(key, p);
  }
  return p;
}

export function useTailFrameImage(id: string | undefined): { url: string | null; error: string | null } {
  const projectPath = S.projectPath.value;
  const [state, setState] = useState<{ url: string | null; error: string | null }>({ url: null, error: null });
  useEffect(() => {
    if (!id) {
      setState({ url: null, error: null });
      return;
    }
    let alive = true;
    setState({ url: null, error: null });
    tailFrameImageUrl(id, projectPath).then(
      (url) => alive && setState({ url, error: null }),
      (e) => alive && setState({ url: null, error: e instanceof Error ? e.message : String(e) }),
    );
    return () => {
      alive = false;
    };
  }, [id, projectPath]);
  return state;
}
