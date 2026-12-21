// Shared shapes and copy for the environment check (round 05 先只检测，给出下一步).
// The server probes the local machine + Tela Studio; the mock transport returns simulated
// reports with the exact same shape so the UI and tests exercise one contract.

export type StudioEnvState = 'connected' | 'installed-not-running' | 'not-found' | 'port-conflict' | 'incompatible';

/** Studio versions whose API this build was checked against (see docs/ROUND-05-ENV.md). */
export const STUDIO_SUPPORTED = '0.5.x';

export interface StudioEnvFacts {
  studioVersion: string | null;
  engineVersion: string | null;
  gpu: string | null;
  vramTotalGb: number | null;
  vramFreeGb: number | null;
  ramTotalGb: number | null;
  driver: string | null;
  cuda: string | null;
  cudaOk: boolean | null;
  ffmpeg: string | null;
  ffmpegOk: boolean | null;
  modelDir: string | null;
  diskFreeGb: number | null;
  diskPath: string | null;
}

export interface StudioEnvNextStep {
  title: string;
  detail: string;
  actionLabel: string;
  action: 'recheck' | 'write-script' | 'install-plan';
}

export interface StudioEnvReport {
  state: StudioEnvState;
  stateLabel: string;
  summary: string;
  checkedAt: string;
  baseUrl: string;
  installDir: string | null;
  version: string | null;
  compatible: boolean | null;
  /** true only when Studio is connected, compatible, and every required environment field is present */
  ready: boolean;
  supported: string;
  facts: StudioEnvFacts;
  nextStep: StudioEnvNextStep;
  log: string[];
  /** true for the browser preview's simulated states (?mock=1) */
  simulated?: boolean;
}

export function emptyEnvFacts(): StudioEnvFacts {
  return {
    studioVersion: null,
    engineVersion: null,
    gpu: null,
    vramTotalGb: null,
    vramFreeGb: null,
    ramTotalGb: null,
    driver: null,
    cuda: null,
    cudaOk: null,
    ffmpeg: null,
    ffmpegOk: null,
    modelDir: null,
    diskFreeGb: null,
    diskPath: null,
  };
}

/** Studio 0.5.x is the range whose status / preview / generate contract was checked. */
export function isCompatibleStudioVersion(version: string | null | undefined): boolean {
  const m = /^\s*v?(\d+)\.(\d+)(?:\.(\d+))?([\w.+-]*)\s*$/.exec(version ?? '');
  if (!m) return false;
  // only the exact 0.5 line is verified; any other version shows diagnostics instead of guessing
  return m[1] === '0' && m[2] === '5' && !m[4];
}

export function portOfUrl(baseUrl: string): number | null {
  try {
    const u = new URL(baseUrl);
    if (u.port) return Number(u.port);
    return u.protocol === 'https:' ? 443 : u.protocol === 'http:' ? 80 : null;
  } catch {
    return null;
  }
}

export interface StudioEnvReportInput {
  state: StudioEnvState;
  baseUrl: string;
  installDir?: string | null;
  version?: string | null;
  compatible?: boolean | null;
  facts?: Partial<StudioEnvFacts>;
  log?: string[];
  checkedAt?: string | Date;
  simulated?: boolean;
}

/** Fill in the labels, one-line conclusion and the single highlighted next step for a state. */
export function buildStudioEnvReport(input: StudioEnvReportInput): StudioEnvReport {
  const facts: StudioEnvFacts = { ...emptyEnvFacts(), ...(input.facts ?? {}) };
  const version = input.version ?? facts.studioVersion ?? null;
  const checkedAt = input.checkedAt instanceof Date ? input.checkedAt.toISOString() : (input.checkedAt ?? new Date().toISOString());
  const baseUrl = input.baseUrl;
  const port = portOfUrl(baseUrl);
  let stateLabel = '';
  let summary = '';
  let nextStep: StudioEnvNextStep;
  let compatible = input.compatible ?? null;
  let ready = false;
  switch (input.state) {
    case 'connected': {
      compatible = input.compatible ?? true;
      stateLabel = 'Studio 已连接';
      const issues: { text: string; fix: boolean }[] = [];
      if (!facts.engineVersion) issues.push({ text: '没检测到 tela 引擎', fix: true });
      if (!facts.gpu) issues.push({ text: '没检测到 NVIDIA 显卡', fix: true });
      if (facts.ffmpegOk === false || !facts.ffmpeg) issues.push({ text: 'FFmpeg 不可用', fix: true });
      if (!facts.modelDir) issues.push({ text: '还没设置模型目录', fix: false });
      ready = compatible === true && issues.length === 0;
      if (issues.length) {
        summary = `Studio${version ? ` v${version}` : ''} 已连接，但${issues.map((i) => i.text).join('、')}。`;
        const first = issues[0];
        nextStep = first.fix
          ? {
              title: `先处理：${first.text}`,
              detail: '处理完后点「重新检测」。本页只做检测，不会启动、结束或改动任何程序。',
              actionLabel: '重新检测',
              action: 'recheck',
            }
          : {
              title: `下一步：${first.text}`,
              detail: '模型目录与下载会在后续步骤放进这一页；现在可以先写剧本，写剧本不受影响。',
              actionLabel: '先写剧本',
              action: 'write-script',
            };
      } else {
        summary = `Studio${version ? ` v${version}` : ''} 与 tela 引擎都可用，环境齐全。`;
        nextStep = {
          title: '环境已就绪，先写剧本或回到这一镜',
          detail: '这一步只做检测，不会启动生成或占用显卡；需要出片时再回来。',
          actionLabel: '先写剧本',
          action: 'write-script',
        };
      }
      break;
    }
    case 'installed-not-running': {
      stateLabel = '已安装，未启动';
      summary = input.installDir
        ? `检测到 Tela Studio 安装目录，但没有运行中的服务。启动 Studio 后点「重新检测」即可，不需要重新安装。`
        : '检测到已安装的 Tela Studio，但没有运行中的服务。启动 Studio 后点「重新检测」即可，不需要重新安装。';
      nextStep = {
        title: '启动 Tela Studio，然后重新检测',
        detail: '已检测到安装，不会引导重装；本页也不会启动或结束任何程序。',
        actionLabel: '重新检测',
        action: 'recheck',
      };
      break;
    }
    case 'incompatible': {
      compatible = false;
      stateLabel = 'Studio 版本不兼容';
      summary = `检测到 Tela Studio${version ? ` v${version}` : '（未知版本）'}，当前已核对的版本是 ${STUDIO_SUPPORTED}。`;
      nextStep = {
        title: `确认 Studio 版本（已核对 ${STUDIO_SUPPORTED}）`,
        detail: '版本不匹配时不会继续使用它的接口；换用已核对的版本后重新检测。',
        actionLabel: '重新检测',
        action: 'recheck',
      };
      break;
    }
    case 'port-conflict': {
      stateLabel = '端口被其他程序占用';
      summary = `端口${port ? ` ${port} ` : ''}有响应，但不是 Tela Studio；没有改动或结束任何程序。`;
      nextStep = {
        title: '确认占用端口的程序，再重新检测',
        detail: '本页不会结束任何进程；如果占用的是别的程序，请先关闭它，或稍后更换 Studio 端口。',
        actionLabel: '重新检测',
        action: 'recheck',
      };
      break;
    }
    default: {
      stateLabel = '还没找到 Tela Studio';
      summary = '没有检测到运行中的 Studio，也没有找到安装目录。可以先核对安装计划，在本机装一份独立主程序；也可以先用 ZCode 写剧本，出片前再来配置。';
      nextStep = {
        title: '先安装 Tela Studio 主程序（不下载模型）',
        detail: '先看安装前核对：来源、版本、许可、目标目录、空间与下载项；确认前不会改动电脑。已有 Studio 的话，在下面「连接现有 Studio」填目录和端口即可。',
        actionLabel: '查看安装计划',
        action: 'install-plan',
      };
      break;
    }
  }
  return {
    state: input.state,
    stateLabel,
    summary,
    checkedAt,
    baseUrl,
    installDir: input.installDir ?? null,
    version,
    compatible,
    ready,
    supported: STUDIO_SUPPORTED,
    facts,
    nextStep,
    log: input.log ?? [],
    simulated: input.simulated || undefined,
  };
}
