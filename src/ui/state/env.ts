// Environment check page state (round 05) + round 06 connection settings and guided install:
// the last probe report, returning to the same shot, the browser-preview state switcher, the
// read-only install plan preview and the single confirmed install call.
import { signal } from '@preact/signals';
import { errorMessage, toast } from '../chrome/Toast';
import { call } from '../lib/transport';
import type { StudioInstallPlan, StudioInstallResult } from '../../core/studioInstall';
import type { StudioEnvReport, StudioEnvState } from '../../core/studioEnv';
import { S } from './state';
import type { ViewId } from './state';

export const envReport = signal<StudioEnvReport | null>(null);
export const envLoading = signal(false);
export const envError = signal<string | null>(null);
export const envReturnView = signal<ViewId>('canvas');
/** set when the page was opened by clicking 生成 on a shot: its display number (e.g. 1-2) */
export const envFromShotNo = signal<string | null>(null);

/** install preview (modal) state */
export const envInstallPlan = signal<StudioInstallPlan | null>(null);
export const envInstallLoading = signal(false);
export const envInstallBusy = signal(false);
export const envInstallError = signal<string | null>(null);

/** 连接现有 Studio form state */
export const envConnectBusy = signal(false);
export const envConnectError = signal<string | null>(null);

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

export function resetInstallPreview(): void {
  envInstallPlan.value = null;
  envInstallLoading.value = false;
  envInstallBusy.value = false;
  envInstallError.value = null;
}

/** Read-only install plan (no files written, nothing downloaded). */
export async function fetchInstallPlan(targetDir?: string): Promise<StudioInstallPlan | null> {
  envInstallLoading.value = true;
  envInstallError.value = null;
  try {
    const params: Record<string, unknown> = {};
    if (targetDir && targetDir.trim()) params.targetDir = targetDir.trim();
    const res = await call<{ plan: StudioInstallPlan }>('env.install.plan', params);
    envInstallPlan.value = res.plan;
    return res.plan;
  } catch (e) {
    envInstallError.value = errorMessage(e);
    return null;
  } finally {
    envInstallLoading.value = false;
  }
}

/**
 * The one confirmed install call: sends confirm:true with the plan id, then re-probes.
 * On failure the server has already rolled back; the plan stays on screen so the user can retry.
 */
export async function confirmInstall(plan: StudioInstallPlan, opts: { simulateFailure?: boolean } = {}): Promise<StudioInstallResult | null> {
  if (envInstallBusy.value) return null;
  envInstallBusy.value = true;
  envInstallError.value = null;
  try {
    const params: Record<string, unknown> = { targetDir: plan.targetPath, planId: plan.planId, confirm: true };
    if (opts.simulateFailure) params.simulateFailure = true;
    const res = await call<StudioInstallResult>('env.install', params);
    if (res.studio && S.boot.value) {
      S.boot.value = { ...S.boot.value, config: { ...S.boot.value.config, studio: res.studio } };
    }
    toast('Tela Studio 主程序已装好；按页面指引启动后重新检测');
    await probeEnv();
    return res;
  } catch (e) {
    envInstallError.value = errorMessage(e);
    return null;
  } finally {
    envInstallBusy.value = false;
  }
}

/** 连接现有 Studio: validate on the server, persist only StoryDesk's own studio settings, then re-probe. */
export async function saveStudioSettings(input: { baseUrl: string; installDir: string }): Promise<boolean> {
  if (envConnectBusy.value) return false;
  envConnectBusy.value = true;
  envConnectError.value = null;
  try {
    const res = await call<{ studio: { baseUrl: string; installDir: string; modelDir: string } }>('env.studio.save', input);
    if (S.boot.value) {
      S.boot.value = { ...S.boot.value, config: { ...S.boot.value.config, studio: res.studio } };
    }
    toast('连接设置已保存');
    await probeEnv();
    return true;
  } catch (e) {
    envConnectError.value = errorMessage(e);
    return false;
  } finally {
    envConnectBusy.value = false;
  }
}
