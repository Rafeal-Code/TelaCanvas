import { describe, expect, it } from 'vitest';
import { TelaClient } from './tela-client';
import { applyModels, systemReport } from './models';

function studio(busy = false, overrides: { task?: Record<string, unknown>; oneInstalled?: boolean } = {}) {
  const dir = process.cwd();
  const posts: { path: string; body: unknown }[] = [];
  const client = new TelaClient('http://localhost:17860', {
    fetchImpl: async (input, init) => {
      if (init?.method === 'POST') {
        posts.push({ path: new URL(String(input)).pathname, body: JSON.parse(String(init.body)) });
        return Response.json({ ok: true, config: { llm_api_key: 'sensitive' } });
      }
      return Response.json({
        version: '0.5.9',
        task: { running: busy, ...(overrides.task || {}) },
        config: { models_dir: dir, llm_api_key: 'sensitive' },
        env: { gpus: [{ name: 'Test GPU', vram_total_gb: 8, vram_free_gb: 3 }] },
        models: {
          ready_for_image: true,
          catalog: [
            { id: 'one', installed: overrides.oneInstalled ?? false, size_gb: 0.01, private: 'sensitive' },
            { id: 'two', installed: true },
            { id: 'huge', size_gb: 1e12 },
          ],
        },
      });
    },
  });
  return { client, posts, params: { dir, source: 'auto', ids: ['one'] } };
}

describe('Studio model management', () => {
  it('projects only the displayed status fields', async () => {
    const { client } = studio();
    const report = await systemReport(client);
    expect(JSON.stringify(report)).not.toContain('sensitive');
    expect(report.image).toBe(true);
    expect(report.gpu?.vramFreeGb).toBe(3);
  });
  it('uses separate whitelisted configuration and download payloads', async () => {
    const { client, posts, params } = studio();
    await applyModels(client, { ...params, ids: [], gpu_device: 8 }, () => false);
    const response = await applyModels(client, { ...params, ids: ['one', 'one'] }, () => false);
    expect(response).toEqual({ ok: true });
    expect(posts).toEqual([
      { path: '/api/settings', body: { models_dir: params.dir, model_download_source: 'auto' } },
      { path: '/api/download-models', body: { model_ids: ['one'], download_source: 'auto' } },
    ]);
  });
  it('rejects stale, unknown, installed, oversized and malformed requests before writing', async () => {
    const { client, posts, params } = studio();
    for (const patch of [
      { dir: params.dir + '/elsewhere' },
      { ids: ['missing'] },
      { ids: ['two'] },
      { ids: ['huge'] },
      { source: 'custom' },
      { dir: 'relative' },
    ]) {
      await expect(applyModels(client, { ...params, ...patch }, () => false)).rejects.toThrow();
    }
    expect(posts).toHaveLength(0);
  });
  it('does not change models during generation', async () => {
    const { client, posts, params } = studio(true);
    await expect(applyModels(client, params, () => false)).rejects.toThrow();
    expect(posts).toHaveLength(0);
  });
  it('hides a stale download error once the failed models are installed on disk', async () => {
    const failedTask = {
      task_type: 'download',
      last_error: '当前下载路由下载失败：小预览器',
      download_items: [{ id: 'one', state: 'failed' }],
    };
    const installedReport = await systemReport(studio(false, { task: failedTask, oneInstalled: true }).client);
    expect(installedReport.error).toBe('');

    const stillMissing = await systemReport(studio(false, { task: failedTask, oneInstalled: false }).client);
    expect(stillMissing.error).toContain('当前下载路由下载失败');

    const runningReport = await systemReport(
      studio(true, { task: { ...failedTask, running: true }, oneInstalled: false }).client,
    );
    expect(runningReport.error).toBe('');
  });
});
