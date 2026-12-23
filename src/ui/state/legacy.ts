// Round 22 旧作迁入 state: read-only scan preview, explicit import (adopts server project like other
// whole-project answers), and the per-project 待认领 ledger shown in the assets view.
import { signal } from '@preact/signals';
import type { LegacyImportResult, LegacyLedgerView, LegacyScanView } from '../../core/legacyImport';
import { call } from '../lib/transport';
import { replaceCall } from './config';
import { S } from './state';

export const legacyScan = signal<LegacyScanView | null>(null);
export const legacyScanning = signal(false);
export const legacyScanError = signal('');
export const legacyImporting = signal(false);
export const legacyImportError = signal('');
export const legacyImportResult = signal<LegacyImportResult | null>(null);
export const legacyLedger = signal<LegacyLedgerView | null>(null);
export const legacyLedgerError = signal('');

const LAST_PATH_KEY = 'storydesk:legacy-last-path:v1';

export function lastLegacyPath(): string {
  try {
    return localStorage.getItem(LAST_PATH_KEY) ?? '';
  } catch {
    return '';
  }
}

export function rememberLegacyPath(path: string): void {
  try {
    localStorage.setItem(LAST_PATH_KEY, path);
  } catch {
    /* private mode */
  }
}

export function resetLegacyScan(): void {
  legacyScan.value = null;
  legacyScanError.value = '';
  legacyImportError.value = '';
  legacyImportResult.value = null;
}

export async function pickLegacyFile(): Promise<string> {
  const res = await call<{ path?: string | null }>('legacy.pick');
  return res.path ?? '';
}

export async function runLegacyScan(path: string): Promise<LegacyScanView | null> {
  legacyScanning.value = true;
  legacyScanError.value = '';
  legacyImportResult.value = null;
  try {
    const res = await call<LegacyScanView>('legacy.scan', { path });
    legacyScan.value = res;
    rememberLegacyPath(path);
    return res;
  } catch (e) {
    legacyScan.value = null;
    legacyScanError.value = e instanceof Error ? e.message : String(e);
    return null;
  } finally {
    legacyScanning.value = false;
  }
}

export async function importLegacySelection(scanId: string, shotIds: string[]): Promise<LegacyImportResult | null> {
  legacyImporting.value = true;
  legacyImportError.value = '';
  try {
    const res = await replaceCall<LegacyImportResult>('legacy.import', {
      scanId,
      shotIds,
      expectedRevision: S.project.value?.revision,
    });
    legacyImportResult.value = res;
    legacyScan.value = null;
    await refreshLegacyLedger();
    return res;
  } catch (e) {
    legacyImportError.value = e instanceof Error ? e.message : String(e);
    return null;
  } finally {
    legacyImporting.value = false;
  }
}

export async function refreshLegacyLedger(): Promise<void> {
  if (!S.project.value) {
    legacyLedger.value = null;
    return;
  }
  try {
    legacyLedger.value = await call<LegacyLedgerView>('legacy.status');
    legacyLedgerError.value = '';
  } catch (e) {
    legacyLedgerError.value = e instanceof Error ? e.message : String(e);
  }
}

export async function claimLegacyUnclaimed(id: string): Promise<boolean> {
  try {
    const res = await replaceCall<{ ledger: LegacyLedgerView; project?: import('../../core/types').Project }>('legacy.claim', { id });
    legacyLedger.value = res.ledger;
    return true;
  } catch (e) {
    legacyLedgerError.value = e instanceof Error ? e.message : String(e);
    return false;
  }
}

export async function dismissLegacyUnclaimed(id: string): Promise<boolean> {
  try {
    const res = await call<{ ledger: LegacyLedgerView }>('legacy.dismiss', { id });
    legacyLedger.value = res.ledger;
    return true;
  } catch (e) {
    legacyLedgerError.value = e instanceof Error ? e.message : String(e);
    return false;
  }
}
