// File-system helpers shared by the host: atomic writes, stable JSON, fingerprints,
// loopback URL checks and small async utilities. Pure Node, no dependencies.

import { createHash, randomBytes } from 'node:crypto';
import { createReadStream, closeSync, mkdirSync, openSync, readFileSync, readSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';

export function ensureDir(dir: string): void {
  mkdirSync(dir, { recursive: true });
}

export function nowIso(date = new Date()): string {
  return date.toISOString();
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
}

/**
 * Write a file atomically: the content lands in a temporary file in the same folder and is
 * renamed over the target, so a crash never leaves a half-written canvas.json or run record.
 * Windows can refuse to replace a file that another process holds open; in that case the
 * target is dropped and the rename is retried once.
 */
export function writeFileAtomic(file: string, data: string | Buffer): void {
  ensureDir(dirname(file));
  const tmp = join(dirname(file), `.${basename(file)}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`);
  writeFileSync(tmp, data);
  try {
    renameSync(tmp, file);
    return;
  } catch (err) {
    const code = (err as { code?: unknown })?.code;
    if (code !== 'EEXIST' && code !== 'EPERM' && code !== 'EBUSY' && code !== 'ENOTEMPTY' && code !== 'EACCES') {
      try {
        unlinkSync(tmp);
      } catch {
        /* best effort */
      }
      throw err;
    }
  }
  try {
    unlinkSync(file);
  } catch {
    /* the target may already be gone */
  }
  try {
    renameSync(tmp, file);
  } catch (err) {
    try {
      unlinkSync(tmp);
    } catch {
      /* best effort */
    }
    throw err;
  }
}

export function writeJsonAtomic(file: string, value: unknown): void {
  writeFileAtomic(file, `${JSON.stringify(value, null, 2)}\n`);
}

/** Read and parse a JSON file; undefined when it is missing or not valid JSON. */
export function readJson<T = Record<string, unknown>>(file: string): T | undefined {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return undefined;
  }
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  try {
    return JSON.parse(text) as T;
  } catch {
    return undefined;
  }
}

/** JSON with recursively sorted object keys, so two structurally equal documents compare equal. */
export function stableJson(value: unknown): string {
  const sort = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(sort);
    if (v && typeof v === 'object') {
      const out: Record<string, unknown> = {};
      for (const key of Object.keys(v as Record<string, unknown>).sort()) {
        out[key] = sort((v as Record<string, unknown>)[key]);
      }
      return out;
    }
    return v;
  };
  return JSON.stringify(sort(value));
}

export interface FileFingerprint {
  mtimeMs: number;
  size: number;
}

/** mtime + size of a file, the cheap identity we use to tell "we wrote it" from "someone else did". */
export function fingerprint(file: string): FileFingerprint | null {
  try {
    const st = statSync(file);
    return st.isFile() ? { mtimeMs: Math.round(st.mtimeMs), size: st.size } : null;
  } catch {
    return null;
  }
}

export function fileExists(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

export function dirExists(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** Case-insensitive key for a Windows path (used by the media allowlist and dedupe). */
export function pathKey(path: string): string {
  try {
    return resolve(path).toLowerCase();
  } catch {
    return path.toLowerCase();
  }
}

export function insideDir(parent: string, child: string): boolean {
  const root = resolve(parent);
  const target = resolve(child);
  return target === root || target.startsWith(root.endsWith('\\') || root.endsWith('/') ? root : root + (process.platform === 'win32' ? '\\' : '/'));
}

export function isAbsPath(value: string): boolean {
  return isAbsolute(value) && !/[\u0000-\u001f]/.test(value);
}

/** Streaming sha256 of a file (hex). */
export function hashFile(file: string, algo: 'sha256' | 'sha1'): Promise<string> {
  return new Promise((resolveHash, rejectHash) => {
    const hash = createHash(algo);
    const stream = createReadStream(file);
    stream.on('data', (chunk: Buffer | string) => hash.update(chunk));
    stream.on('error', rejectHash);
    stream.on('end', () => resolveHash(hash.digest('hex')));
  });
}

export function readHead(file: string, bytes: number): Buffer {
  const fd = openSync(file, 'r');
  try {
    const size = Math.min(statSync(file).size, bytes);
    const buf = Buffer.alloc(size);
    const read = readSync(fd, buf, 0, size, 0);
    return buf.subarray(0, read);
  } finally {
    closeSync(fd);
  }
}

// ---------------------------------------------------------------------------
// URLs
// ---------------------------------------------------------------------------

/** Only the local machine may be talked to: http(s) to 127.0.0.1 / localhost / ::1, no credentials. */
export function loopbackUrl(raw: string): URL | null {
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    const host = u.hostname.toLowerCase();
    if (host !== '127.0.0.1' && host !== 'localhost' && host !== '::1' && host !== '[::1]') return null;
    if (u.username || u.password) return null;
    return u;
  } catch {
    return null;
  }
}

/** `http://host:port` without trailing slash or path; '' when it is not a loopback address. */
export function normalizeBaseUrl(raw: string): string {
  const u = loopbackUrl(raw);
  return u ? `${u.protocol}//${u.host}` : '';
}

/** Last path segment, safe to use as a file name (no separators, no control characters). */
export function safeBasename(name: string, fallback = 'file'): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  const cleaned = base.replace(/[\u0000-\u001f<>:"|?*]/g, '_').replace(/^\.+/, '').trim();
  return cleaned && cleaned !== '.' && cleaned !== '..' ? cleaned.slice(0, 120) : fallback;
}

/** Collapse whitespace and cap the length of free text coming from Studio. */
export function tidyText(text: unknown, max = 300): string {
  return String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}
