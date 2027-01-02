import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { join } from 'node:path';
import { cpus, freemem, totalmem, platform, release, arch } from 'node:os';
import { statfs } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import type { SystemReport } from '../core/contract';
import { projectStatus, isCompatibleStudioVersion } from './engine';
import { badRequest, conflict, unavailable } from './rpc';
import { scrubStudioText, type TelaClient } from './tela-client';

const record = (x: unknown): Record<string, unknown> => (x && typeof x === 'object' ? (x as Record<string, unknown>) : {});
const str = (x: unknown) => (typeof x === 'string' ? x.trim() : '');
const gb = (n: number) => Math.round((n / 2 ** 30) * 10) / 10;
const sources = ['auto', 'hf_mirror', 'huggingface', 'modelscope'];

async function localGpu() {
  try {
    const bin = platform() === 'win32' ? join(process.env.SystemRoot || 'C:/Windows', 'System32', 'nvidia-smi.exe') : '/usr/bin/nvidia-smi';
    const { stdout } = await promisify(execFile)(bin, ['--query-gpu=name,memory.total,memory.free,driver_version', '--format=csv,noheader,nounits'], {
      windowsHide: true,
      timeout: 3500,
    });
    const [name, total, free, driver] = stdout
      .trim()
      .split('\n')[0]
      .split(',')
      .map((x) => x.trim());
    if (name && Number(total) > 0 && Number.isFinite(Number(free)))
      return { gpu: { name, vramTotalGb: gb(Number(total) * 2 ** 20), vramFreeGb: gb(Number(free) * 2 ** 20) }, driver };
  } catch {
    /* NVIDIA driver not installed */
  }
  return null;
}

export async function systemReport(client: TelaClient): Promise<SystemReport> {
  const probe = await client.status();
  const s = probe.kind === 'studio' ? probe.status : {};
  const engine = projectStatus(client.baseUrl, s, false);
  const fallback = engine.gpu ? null : await localGpu();
  const cpu = cpus();
  const env = record(s.env),
    models = record(s.models),
    task = record(s.task);
  const source = str(record(s.config).model_download_source);
  const dir = engine.modelsDir || '';
  const disk = dir ? await statfs(dir).catch(() => null) : null;
  const catalog = (Array.isArray(models.catalog) ? models.catalog : [])
    .map(record)
    .filter((m) => str(m.id))
    .map((m) => ({
      id: str(m.id),
      name: str(m.name) || str(m.id),
      description: str(m.desc),
      category: str(m.category),
      filename: str(m.filename),
      installed: m.installed === true,
      precision: str(m.precision),
      size: Number(m.size_gb) || 0,
    }));
  const taskRunning = task.running === true;
  const failedIds = (Array.isArray(task.download_items) ? task.download_items : [])
    .map(record)
    .filter((it) => it.state === 'failed' && str(it.id))
    .map((it) => str(it.id));
  const failedModelsNowInstalled =
    failedIds.length > 0 && failedIds.every((id) => catalog.some((m) => m.id === id && m.installed));
  const downloadError =
    task.task_type === 'download' && !taskRunning && !failedModelsNowInstalled
      ? scrubStudioText(task.last_error, 300)
      : '';
  return {
    cpu: cpu[0]?.model.trim() || '未知',
    threads: cpu.length,
    os: [platform() === 'win32' ? 'Windows' : platform(), release(), arch()].join(' '),
    ram: gb(totalmem()),
    free: gb(freemem()),
    gpu: engine.gpu ?? fallback?.gpu ?? null,
    studio: engine.studioVersion || '',
    driver: str(record(env.driver).driver_version) || fallback?.driver || '',
    cuda: str(env.cuda_toolkit),
    blas: typeof env.cublas_ok === 'boolean' ? env.cublas_ok : null,
    ffmpeg: typeof env.ffmpeg_ok === 'boolean' ? env.ffmpeg_ok : null,
    dir,
    available: disk ? gb(disk.bavail * disk.bsize) : null,
    source: sources.includes(source) ? source : 'auto',
    recommended: str(record(env.doctor).recommended_precision),
    image: models.ready_for_image === true,
    video: models.ready_for_video === true,
    catalog,
    busy: engine.active || engine.systemBusy || engine.pending > 0,
    downloading: taskRunning && task.task_type === 'download',
    progress: scrubStudioText(engine.progressText, 200),
    error: downloadError,
  };
}

let applying = false;
export async function applyModels(client: TelaClient, p: Record<string, unknown>, running: () => boolean) {
  const dir = str(p.dir),
    source = str(p.source);
  if (!isAbsolute(dir) || !sources.includes(source) || !Array.isArray(p.ids) || !p.ids.every((id) => typeof id === 'string' && id))
    throw badRequest('请填写模型目录的绝对路径，并检查下载源和模型选择');
  if (applying || running()) throw conflict('任务进行中，请稍后再试');
  applying = true;
  try {
    const report = await systemReport(client);
    if (!isCompatibleStudioVersion(report.studio)) throw unavailable('请先连接兼容的 Studio');
    if (report.busy || running()) throw conflict('Studio 正忙，请稍后再试');
    const ids = [...new Set<string>(p.ids)];
    if (ids.length && dir !== report.dir) throw conflict('请先应用目录并重新检测模型');
    let size = 0;
    for (const id of ids) {
      const item = report.catalog.find((m) => m.id === id);
      if (!item || item.installed) throw badRequest('模型列表已变化，请重新检测');
      size += item.size;
    }
    if (ids.length && report.available !== null && size > report.available) throw conflict('模型盘空间不足');
    return await client.applyModels(dir, source, ids);
  } finally {
    applying = false;
  }
}
