import { HttpRpcClient } from './http';
import { MockRpcClient } from './mock';
import { RpcFailure, isMockMode, readToken } from './types';
import type { RpcClient } from './types';

let client: RpcClient | null = null;

/** One client per page. Demo mode (`#mock=1`) needs no server; otherwise the URL must carry the access key. */
export function getClient(): RpcClient {
  if (client) return client;
  if (isMockMode()) {
    client = new MockRpcClient();
  } else {
    const token = readToken();
    if (!token) throw new RpcFailure('no-token', '缺少访问钥匙：请从启动时给出的地址打开');
    client = new HttpRpcClient(token);
  }
  return client;
}

/** Test seam: hand the stores a client outside a page (no URL, no token). */
export function setClientForTests(c: RpcClient | null): void {
  client = c;
}

export function hasAccess(): boolean {
  return isMockMode() || readToken() !== null;
}

export { RpcFailure, isRpcFailure, isMockMode } from './types';
export type { RpcClient } from './types';
