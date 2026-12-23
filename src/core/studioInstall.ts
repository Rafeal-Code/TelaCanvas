// Shared shapes and copy for round 06 (新机器能装，老机器能接): connect an existing Tela Studio,
// or preview + install the upstream main program into an isolated directory. The server builds the
// real plan from the local filesystem and verifies/extracts the package; ?mock=1 builds the same
// shape from simulated directories so the preview and tests exercise one contract.
//
// Facts pinned from the upstream release checked on 2026-12-21:
//   https://github.com/panxxpan/Tela-H3-Studio/releases/tag/v0.5.7
//   Tela-H3-Studio-v0.5.7.zip 1,410,688 B, SHA-256 e1fb8685…03d7d5, 88 files / 4,702,020 B unpacked
//   LICENSE: Source-Available Community License, Version 1.1 (not MIT)
// No models, no engine, no Python runtime and no old TelaCanvas are part of this download.

export interface StudioInstallSource {
  repo: string;
  repoUrl: string;
  releaseTag: string;
  releaseUrl: string;
  version: string;
  zipName: string;
  zipUrl: string;
  zipBytes: number;
  zipSha256: string;
  shaName: string;
  shaUrl: string;
  shaBytes: number;
  /** sum of the unpacked main-program files (from the release archive listing) */
  extractedBytes: number;
  licenseName: string;
  licenseShort: string;
  licenseUrl: string;
  /** the date the plugin author inspected this release archive */
  checkedDate: string;
}

export const UPSTREAM_STUDIO: StudioInstallSource = {
  repo: 'panxxpan/Tela-H3-Studio',
  repoUrl: 'https://github.com/panxxpan/Tela-H3-Studio',
  releaseTag: 'v0.5.7',
  releaseUrl: 'https://github.com/panxxpan/Tela-H3-Studio/releases/tag/v0.5.7',
  version: '0.5.7',
  zipName: 'Tela-H3-Studio-v0.5.7.zip',
  zipUrl: 'https://github.com/panxxpan/Tela-H3-Studio/releases/download/v0.5.7/Tela-H3-Studio-v0.5.7.zip',
  zipBytes: 1410688,
  zipSha256: 'e1fb868530c5a69d0b09a7a0f369262d924cf8e643756be23841fa23be03d7d5',
  shaName: 'SHA256SUMS.txt',
  shaUrl: 'https://github.com/panxxpan/Tela-H3-Studio/releases/download/v0.5.7/SHA256SUMS.txt',
  shaBytes: 93,
  extractedBytes: 4702020,
  licenseName: 'Tela Studio Source-Available Community License 1.1',
  licenseShort: '社区源码许可 1.1（非 MIT）',
  licenseUrl: 'https://github.com/panxxpan/Tela-H3-Studio/blob/v0.5.7/LICENSE',
  checkedDate: '2026-12-21',
};

export type StudioInstallTargetStatus = 'new' | 'existing-empty' | 'existing-studio' | 'existing-nonempty' | 'inside-studio' | 'invalid';

export interface StudioInstallTargetCheck {
  path: string;
  status: StudioInstallTargetStatus;
  message: string;
  existingVersion?: string | null;
}

export interface StudioInstallDownload {
  name: string;
  url: string;
  bytes: number;
  purpose: string;
}

export interface StudioInstallPlan {
  planId: string;
  generatedAt: string;
  simulated?: boolean;
  source: StudioInstallSource;
  version: string;
  targetPath: string;
  targetCheck: StudioInstallTargetCheck;
  installable: boolean;
  blockReason: string | null;
  port: number;
  startUrl: string;
  estimated: {
    downloadBytes: number;
    extractedBytes: number;
    diskFreeGb: number | null;
    diskPath: string | null;
    modelsIncluded: false;
    note: string;
  };
  dependencies: string[];
  envVars: string[];
  downloads: StudioInstallDownload[];
  steps: string[];
  warnings: string[];
}

export interface StudioInstallResult {
  installDir: string;
  targetPath: string;
  version: string;
  bytes: number;
  log: string[];
  studio?: StudioConnection;
}

export interface StudioConnection {
  baseUrl: string;
  installDir: string;
  modelDir: string;
}

/** One deterministic id for (source, version, target); a changed target or package rejects an old confirmation. */
export function makeInstallPlanId(source: StudioInstallSource, targetPath: string): string {
  const text = `${source.repo}|${source.version}|${source.zipSha256}|${targetPath.replace(/\\/g, '/').toLowerCase()}`;
  let h1 = 0x811c9dc5;
  let h2 = 0x1b873593;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x85ebca6b) >>> 0;
  }
  return `plan_${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(1)} GB`;
  if (n >= 1024 ** 2) return `${(n / 1024 ** 2).toFixed(2)} MB`;
  if (n >= 1024) return `${Math.round(n / 1024)} KB`;
  return `${n} B`;
}

/** Minimum free space we ask for before writing: download + unpacked files + a small work margin. */
export function installRequiredBytes(source: StudioInstallSource): number {
  return source.zipBytes + source.shaBytes + source.extractedBytes + 8 * 1024 * 1024;
}

export interface StudioInstallPlanInput {
  targetPath: string;
  targetCheck: StudioInstallTargetCheck;
  port?: number | null;
  diskFreeGb?: number | null;
  diskPath?: string | null;
  source?: StudioInstallSource;
  now?: Date | string;
  simulated?: boolean;
}

/** Fill in the confirmation sheet: source, version, licence, target check, space, deps, env, downloads. */
export function buildStudioInstallPlan(input: StudioInstallPlanInput): StudioInstallPlan {
  const source = input.source ?? UPSTREAM_STUDIO;
  const port = Number.isFinite(input.port) && (input.port as number) >= 1 && (input.port as number) <= 65535 ? Math.floor(input.port as number) : 17860;
  const generatedAt = input.now instanceof Date ? input.now.toISOString() : (input.now ?? new Date().toISOString());
  const check = input.targetCheck;
  const targetPath = input.targetPath;
  const downloadBytes = source.zipBytes + source.shaBytes;
  const requiredBytes = installRequiredBytes(source);
  const diskFreeGb = input.diskFreeGb ?? null;
  const downloadMb = formatBytes(downloadBytes);
  const unpackedMb = formatBytes(source.extractedBytes);

  let blockReason: string | null = null;
  if (check.status === 'existing-studio') {
    blockReason = `已有 Tela Studio${check.existingVersion ? ` v${check.existingVersion}` : ''} 安装：不会覆盖，可以直接连接它并重新检测。`;
  } else if (check.status === 'inside-studio') {
    blockReason = '目标在已有 Studio 目录里面：不会改动已有目录，请换一个独立的新目录。';
  } else if (check.status === 'existing-nonempty') {
    blockReason = '目录已存在且不是空的：不会写入或覆盖，请换一个新的独立目录。';
  } else if (check.status === 'invalid') {
    blockReason = check.message;
  } else if (diskFreeGb != null && diskFreeGb * 1024 ** 3 < requiredBytes) {
    blockReason = `目标盘空间不足：需要约 ${formatBytes(requiredBytes)}，当前可用 ${diskFreeGb} GB。`;
  }
  const installable = blockReason === null;
  const startUrl = `http://127.0.0.1:${port}`;
  const portLine = port === 17860 ? '' : `（自定义端口：启动前设置 TELA_PORT=${port}）`;

  const downloads: StudioInstallDownload[] = [
    {
      name: source.zipName,
      url: source.zipUrl,
      bytes: source.zipBytes,
      purpose: 'Tela Studio 主程序包（代码与界面）',
    },
    {
      name: source.shaName,
      url: source.shaUrl,
      bytes: source.shaBytes,
      purpose: '上游 SHA-256 校验文件（下载后先核对再解压）',
    },
  ];

  const dependencies = [
    'Python 3.9 或更新版本（上游首次启动脚本会查找；没有时可能下载便携版 Python 3.12）',
    'Python 依赖包：fastapi、uvicorn、python-multipart、requests、pillow、modelscope、huggingface_hub（由上游首次启动脚本安装，不在本步）',
    'Tela 引擎（上游推荐 tela v0.5.21）：需要另外从 tela Releases 下载解压，不在本步',
    'NVIDIA 显卡驱动 / CUDA 运行库 / FFmpeg：装好后由 Studio 检查，缺项在后续步骤单独确认',
    '模型权重：不在本步，留到后面的模型步骤按创作用途选择',
  ];

  const envVars = [
    '不写系统环境变量，不改 PATH 和注册表。',
    `启动时由上游脚本在它自己的窗口里设置 PYTHONPATH 和 TELA_ROOT_DIR；自定义端口用 TELA_PORT=${port}。`,
    'StoryDesk 只在安装成功后把安装目录写入本机 config.json，不改 Studio 自己的配置文件。',
  ];

  const steps = [
    `打开安装目录：${targetPath}，双击「启动Tela创作中台.bat」。上游首次启动会检查并安装 Python 依赖，可能需要联网，请按窗口提示确认。`,
    `等窗口里出现 Tela Studio v${source.version} 和地址 ${startUrl}${portLine}。`,
    `回到「环境与模型」点「重新检测」；如果地址不是 ${startUrl}，先在「连接现有 Studio」里改成同一个地址。`,
    '模型、引擎与 FFmpeg 在后续步骤按页面提示单独确认；这一步不启动生成。',
  ];

  const warnings = [
    `许可：${source.licenseName}（非 MIT），使用前请先阅读上游 LICENSE：${source.licenseUrl}`,
    '主程序与模型分开：这里只装 Tela Studio 主程序，不下载模型权重，也不捆绑旧画布。',
    '不会启动、结束或重启任何 Studio 进程：如果已经有 Studio 在运行，会继续保留它。',
    '已有目录不会被覆盖：只写入新目录或空目录。下载后先核对 SHA-256 与文件结构，再解压到临时目录；失败会清理临时文件，可以重试。',
  ];

  const targetCheck: StudioInstallTargetCheck = {
    ...check,
    path: check.path || targetPath,
  };

  return {
    planId: makeInstallPlanId(source, targetPath),
    generatedAt,
    simulated: input.simulated || undefined,
    source,
    version: source.version,
    targetPath,
    targetCheck,
    installable,
    blockReason,
    port,
    startUrl,
    estimated: {
      downloadBytes,
      extractedBytes: source.extractedBytes,
      diskFreeGb,
      diskPath: input.diskPath ?? null,
      modelsIncluded: false,
      note: `只算主程序：下载约 ${downloadMb}（1 个程序包 + 校验文件），解压约 ${unpackedMb}；不含 Python 依赖、引擎与模型。`,
    },
    dependencies,
    envVars,
    downloads,
    steps,
    warnings,
  };
}
