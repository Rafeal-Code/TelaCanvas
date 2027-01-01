import { spawn } from 'node:child_process';
import { join, isAbsolute, basename } from 'node:path';
import { writeFileSync, rmSync } from 'node:fs';
import type { AVPlan, RunRecord } from '../core/contract';
import { randomId } from '../core/ids';
import { fileExists, nowIso } from './fsx';
import { buildMediaRef, outputFolder } from './media';
import type { RunContext, RunHooks, StepDeps } from './run-steps';

const checkpoint = 'minimax-h3-fl2va-int4.safetensors';
const encoder = 'qwen3vl_32b_minimax_h3_int8_convrot.safetensors';
const turbo = 'minimax_h3_fl2v_turbo_8step_v1.0_768p_comfyui_bf16.safetensors';
const sidecar = (video: string) => video.replace(/\.mp4$/i, '.safetensors');

export function checkAV(p: AVPlan, root: string | null): string[] {
  const issues: string[] = [];
  if (!root || !fileExists(join(root,'bin','tela.exe'))) return ['请在设置中选择装有 Tela 0.6.3 的 Studio 目录'];
  if (p.op !== 'decodeAV') {
    for (const rel of ['diffusion_models/'+checkpoint,'text_encoders/'+encoder,'loras/'+turbo])
      if (!fileExists(join(root,'models',rel))) issues.push('缺少 H3 模型 '+rel);
    if (p.sigma) {
      const [lo,hi] = p.sigma.split('..').map(Number);
      if (!/^\d+(\.\d+)?\.\.\d+(\.\d+)?$/.test(p.sigma) || lo >= hi || hi > 1)
        issues.push('Sigma 请填 0 到 1 的递增区间，例如 0.2..0.8');
    }
    if (p.blocks && !/^(?:[0-9]|[1-4][0-9])(?:,(?:[0-9]|[1-4][0-9]))*$/.test(p.blocks))
      issues.push('LoRA 层号范围 0–49，用英文逗号分隔');
  }
  if (p.op === 'latent' ? p.inputs.length > 1 : p.op === 'continueAV' ? p.inputs.length !== 1 : !p.inputs.length)
    issues.push('请检查输入镜头数量');
  for (const path of p.inputs) {
    if (!isAbsolute(path) || !fileExists(path)) issues.push('找不到素材 '+basename(path));
    else if (p.op === 'latent') {
      if (!/\.(png|jpe?g|webp)$/i.test(path)) issues.push('首帧需要图片');
    } else if (!/\.mp4$/i.test(path) || !fileExists(sidecar(path)))
      issues.push(basename(path)+' 缺少同名潜变量，请连接「潜空间首镜」或「无损续拍」。普通视频请用「视频延长」。');
  }
  return issues;
}

export async function runAV(ctx: RunContext, run: RunRecord, deps: StepDeps, hooks: RunHooks, root: string | null) {
  const p = run.plan;
  if (p.kind !== 'av') return;
  const issues = checkAV(p, root);
  if (!root || issues.length) return hooks.fail(ctx, run, 'preflight', issues.join('；'));
  const stem = join(outputFolder(ctx.projectDir,'videos'), run.id+'_av');
  const mp4 = stem+'.mp4', latent = stem+'.safetensors', prompt = stem+'.txt';
  const common = ['--models',join(root,'models'),'--vram-budget','6gb','--quant','vae-video-dec=int8'];
  const exec = (args: string[]) => new Promise<void>((resolve,reject) => {
    const child = spawn(join(root,'bin','tela.exe'),args,{cwd:root,windowsHide:true,stdio:['ignore','pipe','pipe']});
    deps.onChild?.(child);
    let tail = '';
    const collect = (data: Buffer) => { tail = (tail+data.toString()).slice(-2000); };
    child.stdout.on('data',collect);
    child.stderr.on('data',collect);
    child.once('error',reject);
    child.once('close',code => {
      deps.onChild?.(null);
      if (code === 0) resolve();
      else reject(new Error(tail.trim() || 'Tela 退出码 '+code));
    });
  });
  try {
    hooks.touch(ctx,run,{state:'running',stage:'generating',startedAt:nowIso(),message:'H3 正在生成潜变量…'});
    const segments = p.inputs.map(sidecar);
    if (p.op !== 'decodeAV') {
      writeFileSync(prompt,p.prompt,'utf8');
      const lora = turbo+':1:branch'+(p.sigma ? ':sigma='+p.sigma : '')+(p.blocks ? ':blocks='+p.blocks : '');
      const conditioning = p.op === 'latent'
        ? ['--size',p.vertical ? '544x928':'928x544',...(p.inputs.length ? ['--first-frame',p.inputs[0]]:[])]
        : ['--extend',segments[0]+':5:tail:no-audio','--prefix-noise-aug',String(p.noise)];
      await exec(['render',...common,'--checkpoint',checkpoint,'--quant','dit=w4a8','--text-encoder',encoder,
        '--quant','text=w4a16','--preload-codecs','off','--spark','on','--lora',lora,
        '--sampler','euler','--cfg','1','--shift','6/3','--steps','8',...conditioning,
        '--frames',String(p.frames),'--audio','none','--seed',String(p.seed),'--preview','off','--prompt','@'+prompt,'-o',latent]);
    }
    if (hooks.stopping) return;
    hooks.touch(ctx,run,{message:'正在连续解码并保存视频…'});
    await exec(['decode',...(p.op === 'decodeAV' ? segments : [latent]),'--overlap','5',...common,'--crf','16','-o',mp4]);
    if (hooks.stopping) return;
    const media = await buildMediaRef(mp4,deps.tools());
    if (!media || !fileExists(mp4)) throw new Error('未得到可播放的视频');
    ctx.allowlist.add(mp4);
    run.versions.push({id:randomId('v',8),runId:run.id,index:0,createdAt:nowIso(),media,source:'generated'});
    hooks.settleDone(ctx,run);
  } catch (err) {
    if (!hooks.stopping) hooks.fail(ctx,run,'engine_failed','潜空间任务失败',String(err));
  } finally {
    rmSync(prompt,{force:true});
  }
}
