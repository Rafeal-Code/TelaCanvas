// Errors that are meant for the renderer. Anything thrown as RpcFailure travels to the
// UI as `{ ok: false, error: { code, message, detail? } }`; every other error is reported
// as `internal` with a generic message so internals never leak by accident.
import type { RpcError } from '../core/contract';

export type RpcCode = RpcError['code'];

export class RpcFailure extends Error {
  readonly code: RpcCode;
  readonly detail: string | undefined;

  constructor(code: RpcCode, message: string, detail?: string) {
    super(message);
    this.name = 'RpcFailure';
    this.code = code;
    this.detail = detail;
  }

  toError(): RpcError {
    return this.detail === undefined ? { code: this.code, message: this.message } : { code: this.code, message: this.message, detail: this.detail };
  }
}

export function badRequest(message: string, detail?: string): RpcFailure {
  return new RpcFailure('bad_request', message, detail);
}

export function notFound(message: string, detail?: string): RpcFailure {
  return new RpcFailure('not_found', message, detail);
}

export function conflict(message: string, detail?: string): RpcFailure {
  return new RpcFailure('conflict', message, detail);
}

export function unavailable(message: string, detail?: string): RpcFailure {
  return new RpcFailure('unavailable', message, detail);
}

/** Convert anything thrown by a handler into the wire error shape. */
export function toRpcError(err: unknown): RpcError {
  if (err instanceof RpcFailure) return err.toError();
  const message = err instanceof Error ? err.message : String(err);
  return { code: 'internal', message: '服务出了点问题，请重试', detail: message.slice(0, 400) || undefined };
}

// ---------------------------------------------------------------------------
// Small parameter readers: every RPC handler validates its input with these.
// ---------------------------------------------------------------------------

export function asRecord(params: unknown, what = '参数'): Record<string, unknown> {
  if (params === undefined || params === null) return {};
  if (typeof params !== 'object' || Array.isArray(params)) throw badRequest(`${what}格式不对`);
  return params as Record<string, unknown>;
}

export function optString(rec: Record<string, unknown>, key: string): string | undefined {
  const v = rec[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'string') throw badRequest(`「${key}」应该是文字`);
  return v;
}

export function reqString(rec: Record<string, unknown>, key: string, what = `「${key}」`): string {
  const v = optString(rec, key);
  if (v === undefined || !v.trim()) throw badRequest(`缺少${what}`);
  return v.trim();
}

export function optNumber(rec: Record<string, unknown>, key: string): number | undefined {
  const v = rec[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'number' || !Number.isFinite(v)) throw badRequest(`「${key}」应该是数字`);
  return v;
}

export function optBoolean(rec: Record<string, unknown>, key: string): boolean | undefined {
  const v = rec[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'boolean') throw badRequest(`「${key}」应该是是/否`);
  return v;
}
