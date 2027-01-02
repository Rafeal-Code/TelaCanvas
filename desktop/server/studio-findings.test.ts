import { describe, expect, it } from 'vitest';
import { recipeById } from '../core/studio-recipes';
import type { PreviewResult } from './tela-client';
import { studioFindings } from './studio-findings';

function preview(patch: Partial<PreviewResult>): PreviewResult {
  return { ready: true, reasons: [], cmdDisplay: null, hasErrors: false, conflicts: [], effective: null, ...patch };
}

const TURBO = { lora: 'minimax_h3_fl2v_turbo_8step_v1.0_768p_comfyui_bf16.safetensors', loraFamily: 'lightx2v', dwdAdapter: '' };

describe('studioFindings', () => {
  it('a clean preview adds nothing, recipe or not', () => {
    expect(studioFindings(preview({ effective: { lora: '', loraFamily: 'none', dwdAdapter: '' } }), recipeById('czx15'))).toEqual({ blockers: [], warnings: [] });
    expect(studioFindings(preview({ effective: TURBO }), undefined)).toEqual({ blockers: [], warnings: [] });
  });

  it('an error conflict is a blocker in Studio\'s own words (Studio refuses the submit), a warn is advice', () => {
    const found = studioFindings(
      preview({
        hasErrors: true,
        conflicts: [
          { severity: 'error', message: '未挂载蒸馏 LoRA / DWD 适配器，不能使用 `piflow` 采样器，请切回 `euler`。' },
          { severity: 'warn', message: '参考图偏多，速度会慢一些。' },
        ],
        effective: { lora: '', loraFamily: 'none', dwdAdapter: '' },
      }),
      undefined,
    );
    expect(found).toEqual({
      blockers: ['未挂载蒸馏 LoRA / DWD 适配器，不能使用 `piflow` 采样器，请切回 `euler`。'],
      warnings: ['参考图偏多，速度会慢一些。'],
    });
  });

  it('a recipe whose LoRA is missing leads with one plain line, then Studio\'s reasons', () => {
    const found = studioFindings(
      preview({
        hasErrors: true,
        conflicts: [{ severity: 'error', message: '无加速 LoRA 原生去噪仅跑 6 步（疑似残留 6 步 Pika 曲线）无法收敛，建议用 CZX 15步或原生 25步。' }],
        effective: { lora: 'none', loraFamily: 'none', dwdAdapter: '' },
      }),
      recipeById('anyflow6'),
    );
    expect(found.blockers).toHaveLength(2);
    expect(found.blockers[0]).toContain('方案「AnyFlow2 6 步均衡」用不了');
    expect(found.blockers[0]).toContain('没装 AnyFlow2 加速 LoRA');
    expect(found.blockers[1]).toBe('无加速 LoRA 原生去噪仅跑 6 步（疑似残留 6 步 Pika 曲线）无法收敛，建议用 CZX 15步或原生 25步。');
    expect(found.warnings).toEqual([]);
  });

  it('does not repeat a reason the readiness block already listed, and never loses the stop', () => {
    const dup = '缺少 pi-H3 1.5 4步 DWD 适配器';
    expect(studioFindings(preview({ hasErrors: true, conflicts: [{ severity: 'error', message: dup }] }), undefined, [dup])).toEqual({
      blockers: [],
      warnings: [],
    });
    // "Has errors" with nothing quotable still stops: the submit would be refused for sure.
    expect(studioFindings(preview({ hasErrors: true }), undefined)).toEqual({ blockers: ['Studio 的防呆检查没通过这条参数，提交会被拒绝'], warnings: [] });
  });

  it('a recipe that resolved as named gets no plain line even when Studio has other complaints', () => {
    const found = studioFindings(preview({ hasErrors: true, conflicts: [{ severity: 'error', message: '显存不够。' }], effective: TURBO }), recipeById('lightx2v8'));
    expect(found.blockers).toEqual(['显存不够。']);
  });
});
