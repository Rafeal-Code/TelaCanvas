import { describe, expect, it } from 'vitest';
import { cpuBusyPercent, parseGpuCsv } from './stats';

describe('system stats helpers', () => {
  it('computes busy cpu percent from two cumulative snapshots', () => {
    const a = [
      { user: 100, nice: 0, sys: 50, idle: 850, irq: 0 },
      { user: 100, nice: 0, sys: 50, idle: 850, irq: 0 },
    ];
    const b = [
      { user: 130, nice: 0, sys: 70, idle: 900, irq: 0 },
      { user: 120, nice: 0, sys: 60, idle: 920, irq: 0 },
    ];
    // Core 0: dt 100, idle +50 → 50% busy; core 1: dt 100, idle +70 → 30% busy. Weighted total = 40%.
    expect(cpuBusyPercent(a, b)).toBe(40);
    // Symmetric case: both cores 50% busy → 50%.
    expect(cpuBusyPercent(a, [
      { user: 130, nice: 0, sys: 70, idle: 900, irq: 0 },
      { user: 130, nice: 0, sys: 70, idle: 900, irq: 0 },
    ])).toBe(50);
  });

  it('parses nvidia-smi CSV with memory in MiB and temperature', () => {
    const gpu = parseGpuCsv('NVIDIA GeForce RTX 4090, 42, 8192, 24576, 61\n');
    expect(gpu).toMatchObject({ name: 'NVIDIA GeForce RTX 4090', percent: 42, vramUsedGb: 8, vramTotalGb: 24, tempC: 61 });
    expect(parseGpuCsv('')).toBeNull();
  });
});
