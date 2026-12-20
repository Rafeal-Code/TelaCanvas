// 「AI 服务」section of the 自定义中心: provider list with per-provider drafts (the API key only
// lives in the panel until the first save), activate / test / delete, persisted through saveConfig.
import { useEffect, useState } from 'preact/hooks';
import type { ProviderCfg } from '../../lib/types';
import { Btn, IconBtn } from '../../chrome/fields';
import { confirmDialog } from '../../chrome/Modal';
import { errorMessage, toast } from '../../chrome/Toast';
import { call, RpcError } from '../../lib/transport';
import { saveConfig, S } from '../../state/store';
import { rand } from './shared';

/** 服务端默认自带的接口（见 src/server/config.ts），不允许删除 */
const BUILT_IN_PROVIDERS = new Set(['glm', 'deepseek', 'ollama']);
const EMPTY_PROVIDERS: ProviderCfg[] = [];

interface ProviderDraft {
  label: string;
  baseUrl: string;
  model: string;
  apiKey: string;
  /** only lives in this panel until the first save */
  isNew?: boolean;
}

export function AiSection() {
  const boot = S.boot.value;
  const providers = boot?.config.ai.providers ?? EMPTY_PROVIDERS;
  const activeId = boot?.config.ai.activeProviderId ?? null;
  const [drafts, setDrafts] = useState<Record<string, ProviderDraft>>(() =>
    Object.fromEntries(providers.map((p) => [p.id, { label: p.label, baseUrl: p.baseUrl, model: p.model, apiKey: '' }])),
  );
  useEffect(() => {
    // new providers that appeared on the server (e.g. after a save) get an empty draft; typed drafts win
    setDrafts((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const p of providers) {
        if (!next[p.id]) {
          next[p.id] = { label: p.label, baseUrl: p.baseUrl, model: p.model, apiKey: '' };
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [boot]);

  const patch = (id: string, part: Partial<ProviderDraft>) => setDrafts((d) => ({ ...d, [id]: { ...d[id], ...part } }));
  const extraIds = Object.keys(drafts).filter((id) => !providers.some((p) => p.id === id));
  const shown: { id: string; draft: ProviderDraft; isNew: boolean }[] = [
    ...providers.filter((p) => drafts[p.id]).map((p) => ({ id: p.id, draft: drafts[p.id], isNew: false })),
    ...extraIds.map((id) => ({ id, draft: drafts[id], isNew: true })),
  ];

  const saveAll = async (quiet?: boolean) => {
    try {
      const providersPatch: Record<string, { label: string; baseUrl: string; model: string; apiKey: string }> = {};
      for (const p of providers) {
        const d = drafts[p.id];
        if (d) providersPatch[p.id] = { label: d.label, baseUrl: d.baseUrl, model: d.model, apiKey: d.apiKey };
      }
      for (const id of extraIds) {
        const d = drafts[id];
        if (d) providersPatch[id] = { label: d.label, baseUrl: d.baseUrl, model: d.model, apiKey: d.apiKey };
      }
      await saveConfig({ ai: { providers: providersPatch } });
      if (!quiet) toast('已保存接口设置（密钥留空则保留原值）');
    } catch (e) {
      toast(errorMessage(e), 'err');
    }
  };

  const activate = async (id: string) => {
    try {
      await saveConfig({ ai: { activeProviderId: id } });
      toast(`已启用「${drafts[id]?.label || id}」`);
    } catch (e) {
      toast(errorMessage(e), 'err');
    }
  };

  const test = async (id: string) => {
    await saveAll(true);
    try {
      const r = await call<{ message: string; latencyMs: number; model: string }>('ai.test', { providerId: id });
      toast(`${r.message}（${r.latencyMs} ms，${r.model}）`);
    } catch (e) {
      const detail = e instanceof RpcError ? (e.detail as { message?: string; latencyMs?: number; model?: string } | undefined) : undefined;
      if (detail?.message) toast(`${detail.message}（${detail.latencyMs} ms，${detail.model}）`, 'err');
      else toast(errorMessage(e), 'err');
    }
  };

  const addProvider = () => {
    const id = `custom_${rand()}`;
    setDrafts((d) => ({ ...d, [id]: { label: '自定义接口', baseUrl: '', model: '', apiKey: '', isNew: true } }));
  };

  const removeProvider = async (id: string) => {
    const name = drafts[id]?.label || id;
    const ok = await confirmDialog({ title: `删除接口「${name}」？`, body: '只影响接口配置，不碰项目内容。', okLabel: '删除', danger: true });
    if (!ok) return;
    if (shown.find((s) => s.id === id)?.isNew) {
      setDrafts((d) => {
        const n = { ...d };
        delete n[id];
        return n;
      });
      return;
    }
    try {
      // a null entry deletes the provider; the server refuses while it is the one in use (message says so)
      await saveConfig({ ai: { providers: { [id]: null } } });
      setDrafts((d) => {
        const n = { ...d };
        delete n[id];
        return n;
      });
      toast(`已删除接口「${name}」`);
    } catch (e) {
      toast(errorMessage(e), 'err');
    }
  };

  return (
    <>
      <div class="card">
        <div class="card-head">
          <h3>AI 服务</h3>
          <Btn sm icon="plus" onClick={addProvider}>
            添加自定义接口
          </Btn>
        </div>
        <div class="card-body">
          <div class="provider-list">
            {shown.map(({ id, draft, isNew }) => {
              const builtIn = BUILT_IN_PROVIDERS.has(id);
              const isActive = activeId === id;
              return (
                <div key={id} class={`provider${isActive ? ' is-active' : ''}`}>
                  <div class="provider-head">
                    <strong class="ellipsis">{draft.label || id}</strong>
                    {isActive && <span class="badge ok">使用中</span>}
                    {builtIn && <span class="badge">内置</span>}
                    {isNew && <span class="badge warn">未保存</span>}
                    <span class="spacer" />
                    {!isActive && (
                      <Btn sm icon="check" onClick={() => void activate(id)}>
                        使用这个
                      </Btn>
                    )}
                    {!builtIn && (
                      <IconBtn icon="trash" danger title="删除这个接口" onClick={() => void removeProvider(id)} />
                    )}
                  </div>
                  <div class="provider-grid">
                    <div class="field">
                      <span class="field-label">名称</span>
                      <input class="input" value={draft.label} onInput={(e) => patch(id, { label: (e.currentTarget as HTMLInputElement).value })} />
                    </div>
                    <div class="field">
                      <span class="field-label">接口地址</span>
                      <input class="input" placeholder="https://…" value={draft.baseUrl} onInput={(e) => patch(id, { baseUrl: (e.currentTarget as HTMLInputElement).value })} />
                    </div>
                    <div class="field">
                      <span class="field-label">模型</span>
                      <input class="input" placeholder="模型名" value={draft.model} onInput={(e) => patch(id, { model: (e.currentTarget as HTMLInputElement).value })} />
                    </div>
                    <div class="field">
                      <span class="field-label">API Key</span>
                      <input
                        type="password"
                        class="input"
                        placeholder={providers.find((p) => p.id === id)?.hasKey ? '已保存（留空则不修改）' : '粘贴密钥'}
                        value={draft.apiKey}
                        onInput={(e) => patch(id, { apiKey: (e.currentTarget as HTMLInputElement).value })}
                      />
                    </div>
                  </div>
                  <div class="row">
                    <Btn sm kind="primary" icon="save" onClick={() => void saveAll()}>
                      保存
                    </Btn>
                    <Btn sm icon="activity" onClick={() => void test(id)}>
                      测试连接
                    </Btn>
                  </div>
                </div>
              );
            })}
            {!shown.length && <div class="empty">还没有接口配置，点右上角「添加自定义接口」。</div>}
          </div>
          <div class="callout">密钥只保存在本机配置文件，不进项目。</div>
        </div>
      </div>
    </>
  );
}
