// One data folder, one running host.
// Every start mints a random instance id, answers /healthz with it and leaves a record next to
// the settings. A later start that finds the same id alive brings that host forward instead of
// starting a second one on the next port. A record is never taken on trust: after a crash or a
// reboot its port answers differently or not at all, and then it is simply ignored.

import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const HOST_RECORD_FILE = 'host.json';

/** What a running host leaves in its data folder. */
export interface HostRecord {
  port: number;
  token: string;
  pid: number;
  startedAt: string;
  /** random per run; the live host answers /healthz with the same value */
  instance: string;
}

export function newInstanceId(): string {
  return randomBytes(8).toString('hex');
}

export function hostRecordPath(dataDir: string): string {
  return join(dataDir, HOST_RECORD_FILE);
}

/** The address the user opens; the token travels in the fragment, never in a request. */
export function hostUrl(record: Pick<HostRecord, 'port' | 'token'>): string {
  return `http://127.0.0.1:${record.port}/#k=${record.token}`;
}

/** The record as written, or null when there is none or it is unreadable. */
export function readHostRecord(dataDir: string): HostRecord | null {
  let raw: string;
  try {
    raw = readFileSync(hostRecordPath(dataDir), 'utf8');
  } catch {
    return null;
  }
  try {
    const rec = JSON.parse(raw) as Record<string, unknown> | null;
    if (!rec || typeof rec !== 'object') return null;
    const { port, token, instance, pid, startedAt } = rec;
    if (typeof port !== 'number' || !Number.isInteger(port) || port <= 0 || port > 65535) return null;
    if (typeof token !== 'string' || !token) return null;
    if (typeof instance !== 'string' || !instance) return null;
    return {
      port,
      token,
      instance,
      pid: typeof pid === 'number' && Number.isInteger(pid) && pid > 0 ? pid : 0,
      startedAt: typeof startedAt === 'string' ? startedAt : '',
    };
  } catch {
    return null;
  }
}

/** Write the record; a failure is returned to the caller to report, never thrown. */
export function writeHostRecord(dataDir: string, record: HostRecord): Error | null {
  const file = hostRecordPath(dataDir);
  try {
    mkdirSync(dataDir, { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(record, null, 2)}\n`);
    renameSync(tmp, file);
    return null;
  } catch (err) {
    return err instanceof Error ? err : new Error(String(err));
  }
}

/** Forget the record, but only while it still names `instance` (a newer start may own it by now). */
export function clearHostRecord(dataDir: string, instance: string): void {
  if (readHostRecord(dataDir)?.instance !== instance) return;
  try {
    rmSync(hostRecordPath(dataDir), { force: true });
  } catch {
    /* a stale record is harmless: it is verified before anyone acts on it */
  }
}

export interface RunningHostOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

/**
 * The host that owns `dataDir` right now, or null. The recorded port must answer /healthz as
 * TelaCanvas with the recorded instance id; anything else (another program that took the port,
 * a host on a different data folder, nothing at all) means no host is running.
 */
export async function runningHost(dataDir: string, opts: RunningHostOptions = {}): Promise<HostRecord | null> {
  const record = readHostRecord(dataDir);
  if (!record) return null;
  try {
    const res = await (opts.fetchImpl ?? fetch)(`http://127.0.0.1:${record.port}/healthz`, {
      signal: AbortSignal.timeout(opts.timeoutMs ?? 1500),
      redirect: 'error',
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { ok?: unknown; app?: unknown; instance?: unknown } | null;
    if (!body || body.ok !== true || body.app !== 'telacanvas' || body.instance !== record.instance) return null;
    return record;
  } catch {
    return null;
  }
}
