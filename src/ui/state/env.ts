// Environment check page state (round 05): the last probe report, the view to return to when the
// user picks 先写剧本 (same shot stays selected), and the browser-preview state switcher.
import { signal } from '@preact/signals';
import { errorMessage } from '../chrome/Toast';
import { call } from '../lib/transport';
import type { StudioEnvReport, StudioEnvState } from '../../core/studioEnv';
import { S } from './state';
import type { ViewId } from './state';

export const envReport = signal<StudioEnvReport | null>(null);
export const envLoading = signal(false);
export const envError = signal<string | null>(null);
export const envReturnView = signal<ViewId>('canvas');
/** set when the page was opened by clicking 生成 on a shot: its display number (e.g. 1-2) */
export const envFromShotNo = signal<string | null>(null);

let probing = false;

export function openEnvView(opts: { fromShotNo?: string } = {}): void {
  const current = S.view.value;
  if (current !== 'env') envReturnView.value = current;
  envFromShotNo.value = opts.fromShotNo ?? null;
  S.view.value = 'env';
}

export function closeEnvView(): void {
  const back = envReturnView.value === 'env' ? 'canvas' : envReturnView.value;
  envFromShotNo.value = null;
  S.view.value = back;
}

export async function probeEnv(): Promise<StudioEnvReport | null> {
  if (probing) return envReport.value;
  probing = true;
  envLoading.value = true;
  envError.value = null;
  try {
    const res = await call<{ report: StudioEnvReport }>('env.probe');
    envReport.value = res.report;
    return res.report;
  } catch (e) {
    envError.value = errorMessage(e);
    return null;
  } finally {
    probing = false;
    envLoading.value = false;
  }
}

/** Browser preview only: swap the simulated environment state and re-render the same report shape. */
export async function setMockEnvState(state: StudioEnvState): Promise<void> {
  envLoading.value = true;
  envError.value = null;
  try {
    const res = await call<{ report: StudioEnvReport }>('env.setMockState', { state });
    envReport.value = res.report;
  } catch (e) {
    envError.value = errorMessage(e);
  } finally {
    envLoading.value = false;
  }
}
