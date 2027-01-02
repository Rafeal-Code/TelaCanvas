import { describe, expect, it } from 'vitest';
import type { RunPlan } from '../core/contract';
import { describeTelaPlan } from './app';

function tela(plan: Record<string, unknown>): Extract<RunPlan, { kind: 'tela' }> {
  const base = { kind: 'tela', nodeId: 'n', nodeType: 'video.gen', title: 't', inputSig: '', prompt: '', uploads: [], outputs: 'videos', versions: 1, ...plan };
  return base as unknown as Extract<RunPlan, { kind: 'tela' }>;
}

describe('describeTelaPlan', () => {
  it('names the Studio recipe on the mode line, and leaves plain plans as they were', () => {
    const plain = describeTelaPlan(tela({ task: 'video', params: { video_submode: 'multiref', aspect: '16:9', mp: '0.5', seconds: 5, lora: 'auto' } }));
    expect(plain).toEqual(['多参考', '16:9 画幅 · 0.5 清晰度 · 5 秒']);

    const native = describeTelaPlan(tela({ task: 'video', params: { video_submode: 'fl2va', aspect: '16:9', mp: '0.5', seconds: 5, lora: 'none', sampler: 'euler', steps: 25, step_cache: 'tea', spark_mode: 'on' } }));
    expect(native[0]).toBe('首帧生视频 · 原生 25 步全质量');

    const poster = describeTelaPlan(tela({ task: 'image', outputs: 'images', params: { image_submode: 'standard', aspect: '3:4', megapixels: '4mp', lora: 'none', upscaler: 'relayvsr', upscaler_scale: 2 } }));
    expect(poster[0]).toBe('生图 · 4K 超分海报');
  });
});
