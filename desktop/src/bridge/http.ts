import type { HostEvent, RpcEnvelope, RpcName, RpcParams, RpcResult } from '../../core/contract';
import { RPC } from '../../core/contract';
import { RpcFailure, type RpcClient } from './types';

/** Talks to the Node host over loopback: JSON for calls, SSE for events, token on everything. */
export class HttpRpcClient implements RpcClient {
  readonly kind = 'http' as const;
  onReconnect: (() => void) | null = null;

  private handlers = new Set<(event: HostEvent) => void>();
  private events: EventSource | null = null;
  private retryTimer: number | null = null;

  constructor(
    readonly token: string,
    private readonly baseUrl = '',
  ) {}

  async call<M extends RpcName>(method: M, params: RpcParams[M]): Promise<RpcResult[M]> {
    const controller = new AbortController();
    // Starting the engine can take a minute or two (opening its page may have to start it); a file dialog stays open for as long as the user needs.
    const limit = method === RPC.engineStart || method === RPC.engineOpen || method === RPC.modelApply ? 180_000 : method === RPC.nodePreflight ? 60_000 : method.startsWith('dialog.') || method === RPC.mediaExport ? 1_800_000 : 30_000;
    const timer = setTimeout(() => controller.abort(), limit);
    try {
      const res = await fetch(`${this.baseUrl}/rpc`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${this.token}` },
        body: JSON.stringify({ method, params }),
        signal: controller.signal,
      });
      if (!res.ok && res.status !== 400 && res.status !== 401 && res.status !== 409 && res.status !== 404 && res.status !== 500 && res.status !== 503) {
        throw new RpcFailure('unavailable', '本地服务没有响应，请重新打开 TelaCanvas', `HTTP ${res.status}`);
      }
      let env: RpcEnvelope<RpcResult[M]>;
      try {
        env = (await res.json()) as RpcEnvelope<RpcResult[M]>;
      } catch {
        if (res.status === 401) throw new RpcFailure('no-token', '访问钥匙不对，请从启动时给出的地址打开');
        throw new RpcFailure('unavailable', '本地服务返回了无法识别的内容', `HTTP ${res.status}`);
      }
      if (!env.ok) {
        const outdated = env.error.code === 'bad_request' && (env.error.message.startsWith('未知的请求：') || env.error.message === '未知的设置项：favorites');
        if (outdated) throw new RpcFailure('unavailable', '画布服务版本较旧。请先保存画布，关闭原来的 TelaCanvas 服务窗口，再运行 start-telacanvas.bat。无需修改 Studio 地址。');
        throw new RpcFailure(env.error.code, env.error.message, env.error.detail);
      }
      return env.result;
    } catch (e) {
      if (e instanceof RpcFailure) throw e;
      const aborted = (e as Error)?.name === 'AbortError';
      throw new RpcFailure('unavailable', aborted ? '本地服务响应超时' : '连不上本地服务，请重新打开 TelaCanvas', String((e as Error)?.message ?? e));
    } finally {
      clearTimeout(timer);
    }
  }

  /** Fire-and-forget on purpose: the page may be closing. The token travels in the query string here. */
  beacon<M extends RpcName>(method: M, params: RpcParams[M]): void {
    try {
      const body = JSON.stringify({ method, params });
      navigator.sendBeacon(`${this.baseUrl}/rpc?k=${encodeURIComponent(this.token)}`, new Blob([body], { type: 'application/json' }));
    } catch {
      /* nothing left to do */
    }
  }

  subscribe(handler: (event: HostEvent) => void): () => void {
    this.handlers.add(handler);
    this.openEvents();
    return () => {
      this.handlers.delete(handler);
    };
  }

  mediaUrl(path: string): string {
    if (/^(data:|blob:|mock:)/.test(path)) return path;
    return `${this.baseUrl}/media?path=${encodeURIComponent(path)}&k=${encodeURIComponent(this.token)}`;
  }

  dispose(): void {
    this.handlers.clear();
    if (this.retryTimer !== null) clearTimeout(this.retryTimer);
    this.events?.close();
    this.events = null;
  }

  private openEvents(): void {
    if (this.events) return;
    const es = new EventSource(`${this.baseUrl}/events?k=${encodeURIComponent(this.token)}`);
    es.onmessage = (msg) => {
      try {
        const event = JSON.parse(msg.data) as HostEvent;
        for (const h of this.handlers) h(event);
      } catch {
        /* ignore malformed frames */
      }
    };
    es.onerror = () => {
      // EventSource reconnects by itself; nothing to do beyond keeping the object.
    };
    let opened = false;
    es.onopen = () => {
      // The first open is the normal start; later ones mean the stream dropped and events went missing.
      if (opened) this.onReconnect?.();
      opened = true;
    };
    this.events = es;
  }
}
