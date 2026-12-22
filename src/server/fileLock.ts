// Round 12: cross-process advisory locks built on an atomic directory create (works on Windows and
// POSIX). Used for project.json commits (so two panels/processes cannot silently overwrite each
// other) and for the per-project render ledger (so two processes never clobber jobs/takes).
import { mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const sleeper = new Int32Array(new SharedArrayBuffer(4));
const DEFAULT_STALE_MS = 15_000;
const DEFAULT_TIMEOUT_MS = 20_000;

function sleepSync(ms: number): void {
  Atomics.wait(sleeper, 0, 0, ms);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
}

function isStale(lockDir: string, staleMs: number): boolean {
  try {
    return Date.now() - statSync(lockDir).mtimeMs > staleMs;
  } catch {
    return false;
  }
}

function acquire(lockDir: string, staleMs: number): boolean {
  try {
    mkdirSync(lockDir);
    try {
      writeFileSync(join(lockDir, 'owner'), `${process.pid}:${Date.now()}`, 'utf8');
    } catch {
      /* owner file is only diagnostics */
    }
    return true;
  } catch (error) {
    const code = (error as { code?: string })?.code;
    if (code !== 'EEXIST') throw error;
    if (isStale(lockDir, staleMs)) {
      try {
        rmSync(lockDir, { recursive: true, force: true });
      } catch {
        /* another process may have released it */
      }
    }
    return false;
  }
}

function release(lockDir: string): void {
  try {
    rmSync(lockDir, { recursive: true, force: true });
  } catch {
    /* best effort; stale timeout covers leftovers */
  }
}

/** Synchronous cross-process lock (used inside ProjectStore's synchronous commit/replace). */
export function withFileLockSync<T>(lockDir: string, fn: () => T, opts: { timeoutMs?: number; staleMs?: number } = {}): T {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const staleMs = opts.staleMs ?? DEFAULT_STALE_MS;
  try {
    mkdirSync(dirname(lockDir), { recursive: true });
  } catch {
    /* parent exists */
  }
  const started = Date.now();
  while (!acquire(lockDir, staleMs)) {
    if (Date.now() - started > timeoutMs) throw new Error('等待工程写入锁超时，请稍后再试');
    sleepSync(15);
  }
  try {
    return fn();
  } finally {
    release(lockDir);
  }
}

/** Asynchronous cross-process lock (used by the render ledger so Studio calls never block the loop). */
export async function withFileLock<T>(lockDir: string, fn: () => T | Promise<T>, opts: { timeoutMs?: number; staleMs?: number } = {}): Promise<T> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const staleMs = opts.staleMs ?? DEFAULT_STALE_MS;
  try {
    mkdirSync(dirname(lockDir), { recursive: true });
  } catch {
    /* parent exists */
  }
  const started = Date.now();
  while (!acquire(lockDir, staleMs)) {
    if (Date.now() - started > timeoutMs) throw new Error('等待任务账本锁超时，请稍后再试');
    await sleep(20 + Math.floor(Math.random() * 15));
  }
  try {
    return await fn();
  } finally {
    release(lockDir);
  }
}
