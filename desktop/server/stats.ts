// Lightweight host telemetry for the top-bar HUD: CPU, RAM and (when NVIDIA's
// nvidia-smi is present) GPU utilisation, VRAM and temperature. Samples are cached
// briefly so several open pages never stampede the driver tool.

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { cpus, freemem, totalmem, platform } from 'node:os';
import { join } from 'node:path';
import type { SystemStats } from '../core/contract';

const execFileAsync = promisify(execFile);
const HISTORY_LEN = 36;
const SAMPLE_TTL_MS = 1400;

type CpuTimes = { user: number; nice: number; sys: number; idle: number; irq: number };

function cpuSnapshot(): CpuTimes[] {
  return cpus().map((c) => ({ ...c.times }));
}

/** Busy fraction (0-100) between two os.cpus() snapshots. */
export function cpuBusyPercent(prev: CpuTimes[], next: CpuTimes[]): number {
  if (!prev.length || prev.length !== next.length) return 0;
  let busy = 0;
  let total = 0;
  for (let i = 0; i < prev.length; i++) {
    const a = prev[i];
    const b = next[i];
    const sumA = a.user + a.nice + a.sys + a.idle + a.irq;
    const sumB = b.user + b.nice + b.sys + b.idle + b.irq;
    const dt = sumB - sumA;
    if (dt <= 0) continue;
    total += dt;
    busy += dt - Math.max(0, b.idle - a.idle);
  }
  if (total <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((busy / total) * 100)));
}

/** Parse `nvidia-smi --query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu` CSV. */
export function parseGpuCsv(csv: string): SystemStats['gpu'] {
  const first = csv
    .trim()
    .split(/\r?\n/)[0]
    ?.split(',')
    .map((s) => s.trim());
  if (!first || first.length < 5) return null;
  const [name, util, memUsed, memTotal, temp] = first;
  const percent = Number(util);
  const usedMb = Number(memUsed);
  const totalMb = Number(memTotal);
  if (!name || !Number.isFinite(percent) || !(totalMb > 0) || !Number.isFinite(usedMb)) return null;
  const tempNum = Number(temp);
  return {
    percent: Math.max(0, Math.min(100, Math.round(percent))),
    vramUsedGb: Math.round((usedMb / 1024) * 10) / 10,
    vramTotalGb: Math.round((totalMb / 1024) * 10) / 10,
    tempC: Number.isFinite(tempNum) ? Math.round(tempNum) : null,
    name,
    history: [],
  };
}

async function queryGpu(): Promise<SystemStats['gpu']> {
  try {
    const bin = platform() === 'win32' ? join(process.env.SystemRoot || 'C:/Windows', 'System32', 'nvidia-smi.exe') : 'nvidia-smi';
    const { stdout } = await execFileAsync(bin, ['--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu', '--format=csv,noheader,nounits'], {
      windowsHide: true,
      timeout: 2500,
      maxBuffer: 64 * 1024,
    });
    return parseGpuCsv(stdout);
  } catch {
    return null;
  }
}

function pushHist(list: number[], value: number): number[] {
  const next = [...list, Math.round(value)];
  return next.length > HISTORY_LEN ? next.slice(next.length - HISTORY_LEN) : next;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let cache: { at: number; data: SystemStats } | null = null;
let inflight: Promise<SystemStats> | null = null;
let lastCpu: CpuTimes[] | null = null;
let cpuHistory: number[] = [];
let ramHistory: number[] = [];
let gpuHistory: number[] = [];

export async function systemStats(force = false): Promise<SystemStats> {
  const now = Date.now();
  if (!force && cache && now - cache.at < SAMPLE_TTL_MS) return cache.data;
  if (inflight) return inflight;
  inflight = sample()
    .then((data) => {
      cache = { at: Date.now(), data };
      return data;
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

async function sample(): Promise<SystemStats> {
  let before = cpuSnapshot();
  if (lastCpu) {
    // Use elapsed time since the previous sample when it is a reasonable window; otherwise sample fresh.
    before = lastCpu;
  }
  const hadPrev = lastCpu !== null;
  if (!hadPrev) {
    before = cpuSnapshot();
    await sleep(160);
  }
  const after = cpuSnapshot();
  lastCpu = after;
  const cpuPct = cpuBusyPercent(before, after);
  cpuHistory = pushHist(cpuHistory, cpuPct);

  const totalMem = totalmem();
  const freeMem = freemem();
  const ramPct = totalMem > 0 ? ((totalMem - freeMem) / totalMem) * 100 : 0;
  ramHistory = pushHist(ramHistory, ramPct);

  const rawGpu = await queryGpu();
  let gpu: SystemStats['gpu'] = null;
  if (rawGpu) {
    gpuHistory = pushHist(gpuHistory, rawGpu.percent);
    gpu = { ...rawGpu, history: gpuHistory };
  }

  const cores = cpus();
  return {
    cpu: { percent: cpuPct, cores: cores.length, model: cores[0]?.model?.trim() || 'CPU', history: cpuHistory },
    ram: {
      percent: Math.round(ramPct),
      usedGb: Math.round(((totalMem - freeMem) / 2 ** 30) * 10) / 10,
      totalGb: Math.round((totalMem / 2 ** 30) * 10) / 10,
      history: ramHistory,
    },
    gpu,
    at: Date.now(),
  };
}
