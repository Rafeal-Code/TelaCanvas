// Round 09 把「模型齐了」和「这镜能跑」分开: panel-side state for the per-shot preflight and this
// machine's device / workflow preferences. Preferences come from <dataDir>/prefs.json on the
// server (mock: localStorage) and never enter project.json. Preflight is read-only: it never
// submits generation, never changes Studio settings, and never applies a suggested parameter.
import { effect, signal } from '@preact/signals';
import { errorMessage, toast } from '../chrome/Toast';
import { call } from '../lib/transport';
import { diffLocalPrefs, sameLocalPrefs } from '../../core/shotPreflight';
import type { LocalPrefs, PreflightDiff, ShotPreflight } from '../../core/shotPreflight';
import { S } from './state';
import { draft } from './proposalSync';
import { viewId } from './selectionSync';

export const localPrefs = signal<LocalPrefs>({ videoMp: '0.98', audioMode: 'generate', gpuIndex: null, precision: 'auto' });
export const localPrefsLoaded = signal(false);
export const preflight = signal<ShotPreflight | null>(null);
export const preflightLoading = signal(false);
export const preflightError = signal<string | null>(null);
/** mock-only switch: simulate a weak card so the VRAM check trips */
export const preflightSimVram = signal(false);
/** last preference change shown as old → new (session only; lets the user revert in one click) */
export const lastPrefChange = signal<{ rows: PreflightDiff[]; prev: LocalPrefs } | null>(null);

let prefsPromise: Promise<LocalPrefs> | null = null;

export async function loadLocalPrefs(): Promise<LocalPrefs> {
  if (!prefsPromise) {
    prefsPromise = (async () => {
      try {
        const res = await call<{ prefs: LocalPrefs }>('prefs.get', {});
        localPrefs.value = res.prefs;
      } catch {
        /* keep defaults; preflight will still work */
      }
      localPrefsLoaded.value = true;
      return localPrefs.value;
    })();
  }
  return prefsPromise;
}

/** Apply a full preference choice from the dialog (diff shown before this call). */
export async function applyLocalPrefs(next: LocalPrefs): Promise<{ ok: boolean; error?: string }> {
  const before = localPrefs.value;
  if (sameLocalPrefs(before, next)) return { ok: true };
  try {
    const res = await call<{ prefs: LocalPrefs }>('prefs.save', { patch: next });
    localPrefs.value = res.prefs;
    const aspect = S.project.value?.settings.aspect ?? '';
    const rows = diffLocalPrefs(before, res.prefs, aspect);
    lastPrefChange.value = rows.length ? { rows, prev: before } : null;
    return { ok: true };
  } catch (e) {
    return { ok: false, error: errorMessage(e) };
  }
}

/** Undo the last preference change (local only; the project was never touched). */
export async function revertLastPrefChange(): Promise<void> {
  const change = lastPrefChange.value;
  if (!change) return;
  try {
    const res = await call<{ prefs: LocalPrefs }>('prefs.save', { patch: change.prev });
    localPrefs.value = res.prefs;
    lastPrefChange.value = null;
    toast('已改回本机偏好（工程文件没有动过）');
  } catch (e) {
    toast(errorMessage(e), 'err');
  }
}

/** Device prefs picked on the 环境与模型 page (precision / GPU): saved locally, fire-and-forget. */
export function persistPrefsFields(patch: Partial<LocalPrefs>): void {
  const local: LocalPrefs = { ...localPrefs.value, ...patch };
  localPrefs.value = local;
  void call<{ prefs: LocalPrefs }>('prefs.save', { patch })
    .then((res) => {
      localPrefs.value = res.prefs;
    })
    .catch(() => {
      /* keep the local value; the next successful save will persist it */
    });
}

let seq = 0;

/** One read-only preflight for the selected shot (or the shot id passed in). */
export async function refreshPreflight(shotIdArg?: string): Promise<ShotPreflight | null> {
  const shotId = shotIdArg ?? S.selectedShotId.value;
  if (!shotId || !S.project.value) {
    preflight.value = null;
    preflightError.value = null;
    return null;
  }
  const my = ++seq;
  const key = `${S.projectPath.value}|${shotId}`;
  preflightLoading.value = true;
  preflightError.value = null;
  try {
    const params: Record<string, unknown> = { shotId, viewId: viewId() };
    if (S.transport?.mode === 'mock' && preflightSimVram.value) params.simulateVram = true;
    const res = await call<{ preflight: ShotPreflight }>('shot.preflight', params);
    if (my !== seq) return preflight.value;
    if (`${S.projectPath.value}|${S.selectedShotId.value}` !== key) return null;
    preflight.value = res.preflight;
    return res.preflight;
  } catch (e) {
    if (my !== seq) return null;
    preflight.value = null;
    preflightError.value = errorMessage(e);
    return null;
  } finally {
    if (my === seq) preflightLoading.value = false;
  }
}

let syncStarted = false;

/**
 * 返回原镜时检查: re-run the preflight whenever the selected shot, the project revision, the
 * accepted 「仅本次」 draft, the local prefs or the mock VRAM switch changes. Debounced so typing
 * in the table does not fire a preview call on every edit.
 */
export function startPreflightSync(): void {
  if (syncStarted) return;
  syncStarted = true;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let lastKey = '';
  effect(() => {
    const project = S.project.value;
    const path = S.projectPath.value;
    const shotId = S.selectedShotId.value;
    const view = S.view.value;
    const rev = project?.revision ?? 0;
    const draftId = draft.value?.id ?? '';
    const prefs = localPrefs.value;
    const sim = preflightSimVram.value;
    const key = project && path && shotId && view === 'canvas' ? `${path}|${shotId}|${rev}|${draftId}|${prefs.videoMp}|${prefs.audioMode}|${prefs.precision}|${prefs.gpuIndex}|${sim}` : '';
    if (key === lastKey) return;
    lastKey = key;
    if (!key) {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      preflight.value = null;
      preflightError.value = null;
      preflightLoading.value = false;
      return;
    }
    if (preflight.value && preflight.value.shotId !== shotId) {
      preflight.value = null;
      preflightError.value = null;
    }
    if (timer) clearTimeout(timer);
    const sid = shotId;
    timer = setTimeout(() => {
      timer = null;
      void refreshPreflight(sid ?? undefined);
    }, 260);
  });
}
