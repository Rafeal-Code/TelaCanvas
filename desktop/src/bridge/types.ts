// How the renderer talks to the local host service (see core/contract.ts for the methods).

import type { HostEvent, RpcError, RpcName, RpcParams, RpcResult } from '../../core/contract';

export class RpcFailure extends Error {
  constructor(
    readonly code: RpcError['code'] | 'unavailable' | 'no-token',
    message: string,
    readonly detail?: string,
  ) {
    super(message);
    this.name = 'RpcFailure';
  }
}

export interface RpcClient {
  readonly kind: 'http' | 'mock';
  call<M extends RpcName>(method: M, params: RpcParams[M]): Promise<RpcResult[M]>;
  subscribe(handler: (event: HostEvent) => void): () => void;
  /** Set by the app: fired when the event stream connects again, because events may have been missed meanwhile. */
  onReconnect: (() => void) | null;
  /** Send a call without waiting for an answer, surviving the page going away. Optional. */
  beacon?<M extends RpcName>(method: M, params: RpcParams[M]): void;
  /** URL the page can load a media file from. */
  mediaUrl(path: string): string;
  dispose(): void;
}

export function isRpcFailure(e: unknown): e is RpcFailure {
  return e instanceof RpcFailure;
}

export const SESSION_TOKEN_KEY = 'telacanvas.token';

/** The access key arrives in the URL fragment (#k=...) and is kept for the session. */
export function readToken(): string | null {
  const m = /[#&?]k=([a-zA-Z0-9_-]+)/.exec(location.href);
  if (m?.[1]) {
    try {
      sessionStorage.setItem(SESSION_TOKEN_KEY, m[1]);
    } catch {
      /* private mode: keep it in memory only */
    }
    return m[1];
  }
  try {
    return sessionStorage.getItem(SESSION_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function isMockMode(): boolean {
  return /[#&?]mock=1/.test(location.href);
}
