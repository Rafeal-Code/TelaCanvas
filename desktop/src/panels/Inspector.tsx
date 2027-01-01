// The floating card on the right: everything about the selected node.
// It only shows while exactly one node is selected (or several, with group actions).

import { useReactFlow } from '@xyflow/react';
import { useEffect, useMemo, useState } from 'react';
import type { PreflightResult, RunRecord } from '../../core/contract';
import { RPC } from '../../core/contract';
import type { CanvasNode } from '../../core/graph';
import { upstreamIds } from '../../core/graph';
import type { NodeDataOf, NodeType } from '../../core/graph';
import type { Issue } from '../../core/recipes';
import { CHAR_TYPES, IMAGE_ASPECTS, IMAGE_MP, IMAGE_MP_LABEL, UPSCALERS, VIDEO_ASPECTS, VIDEO_MP, VIDEO_MP_LABEL, clampCount, clampSeconds, snappedFrames, snappedSeconds } from '../../core/options';
import { getClient } from '../bridge';
import { cn } from '../lib/cn';
import { relTime, runSummary } from '../lib/format';
import { Button, Field, Row, Select, Slider, Switch, TextArea, TextInput } from '../components/ui';
import { useGraph } from '../state/graph';
import { useHost } from '../state/host';
import { useRuns } from '../state/runs';
import { generate, generateChain, preflight } from '../state/actions';
import { useShell } from '../state/shell';
import { useMedia } from '../canvas/MediaView';
import { GenerateButton } from '../canvas/nodes/GenNode';
import { nodeIcon } from '../canvas/NodeParts';
import { fitToNodes } from '../canvas/fit';

const IS_SOURCE = new Set<NodeType>(['text', 'image', 'video']);

export function Inspector() {
  const open = useShell((s) => s.inspectorOpen);
  const id = useGraph((s) => s.selectedNodeId);
  const several = useGraph((s) => s.selectedIds.length > 1);
  const node = useGraph((s) => (id ? (s.doc?.nodes.find((n) => n.id === id) ?? null) : null));
  if (!open || (!node && !several)) return null;
  return (
    <div className="tc-panel tc-fade-in absolute bottom-[76px] right-4 top-[76px] z-20 flex w-[300px] flex-col overflow-hidden rounded-2xl" data-testid="inspector">
      {node ? <NodeInspector key={node.id} node={node} /> : <MultiSelectPanel />}
    </div>
  );
}

/** Several nodes picked at once: the things that make sense for all of them. */
function MultiSelectPanel() {
  const ids = useGraph((s) => s.selectedIds);
  const doc = useGraph((s) => s.doc);
  const generators = useMemo(() => (doc ? doc.nodes.filter((n) => ids.includes(n.id) && !IS_SOURCE.has(n.type)) : []), [doc, ids]);
  return (
    <div className="flex flex-col gap-4 p-4">
      <div>
        <div className="text-[14px] font-medium">已选 {ids.length} 个节点</div>
        <div className="mt-1 text-[12px] text-fg-3">按住 Ctrl 拖动可以框选；按住 Shift 点选可以加减。</div>
      </div>
      <div className="flex flex-col gap-2">
        {generators.length > 0 && (
          <>
            <Button variant="primary" onClick={() => generateMany(generators.map((n) => n.id))}>
              生成这 {generators.length} 个节点
            </Button>
            <div className="text-[11px] leading-relaxed text-fg-3">每个节点按它现在接着的内容生成。想让后一个用上前一个的新结果，请在第一个节点的菜单里选「连同后面的一起生成」。</div>
          </>
        )}
        <Button onClick={() => useGraph.getState().duplicate(ids)}>创建副本</Button>
        <Button variant="danger" onClick={() => useGraph.getState().removeNodes(ids)}>
          删除这 {ids.length} 个节点
        </Button>
      </div>
    </div>
  );
}

/** Every node is sent with what is wired into it right now; the ones further upstream are queued first. */
function generateMany(ids: string[]) {
  const doc = useGraph.getState().doc;
  if (!doc) return;
  const picked = new Set(ids);
  const stepsAbove = (id: string) => upstreamIds(doc, id).filter((u) => picked.has(u)).length;
  for (const id of [...ids].sort((a, b) => stepsAbove(a) - stepsAbove(b))) void generate(id);
}

function NodeInspector({ node }: { node: CanvasNode }) {
  const id = node.id;
  const type = node.type;
  const d = node.data;
  const Icon = nodeIcon(type);
  const update = <T extends NodeType>(patch: Partial<NodeDataOf<T>>) => useGraph.getState().updateNodeData(id, patch as never, { group: `insp:${id}:${Object.keys(patch).join(',')}` });
  const runs = useRuns((s) => s.runs);
  const nodeRuns = useMemo(() => Object.values(runs).filter((r) => r.nodeId === id).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)), [runs, id]);
  const live = nodeRuns[0] && (nodeRuns[0].state === 'queued' || nodeRuns[0].state === 'running') ? nodeRuns[0] : null;
  const rf = useReactFlow();

  return (
    <div className="flex min-h-0 flex-col">
      <div className="flex items-center gap-2 border-b border-line px-4 pb-3 pt-3.5">
        <span className="grid h-7 w-7 place-items-center rounded-lg bg-ink-3 text-fg-2">
          <Icon size={15} />
        </span>
        <div className="min-w-0 flex-1">
          <input
            aria-label="节点名称"
            value={d.title}
            placeholder={type === 'image.gen' || type === 'video.gen' ? `给这个节点起个名字（可选）` : ''}
            onChange={(e) => update({ title: e.target.value })}
            className="h-6 w-full bg-transparent text-[14px] text-fg placeholder:text-fg-3 focus:outline-none"
          />
          <div className="text-[11px] text-fg-3">{describeType(type)}</div>
        </div>
        <button type="button" aria-label="收起面板" onClick={() => useShell.getState().set({ inspectorOpen: false })} className="grid h-7 w-7 place-items-center rounded-lg text-fg-3 hover:bg-ink-3 hover:text-fg">
          ×
        </button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
        {!IS_SOURCE.has(type) && (
          <div className="flex items-center gap-2">
            <GenerateButton live={!!live} onClick={() => void generate(id)} />
            <Button size="sm" onClick={() => void generateChain(id, true)}>
              连同后面一起生成
            </Button>
            <Button size="sm" variant="ghost" onClick={() => void locate(rf, id)}>
              定位
            </Button>
          </div>
        )}
        <ParamsFor node={node} update={update} />
        <NotesField node={node} update={update} />
        {d.versions.length > 0 && <Versions node={node} />}
        {!IS_SOURCE.has(type) && <RunsSection node={node} runs={nodeRuns} />}
      </div>
    </div>
  );
}

async function locate(rf: ReturnType<typeof useReactFlow>, id: string) {
  await fitToNodes(rf, [id]);
}

function describeType(type: NodeType): string {
  switch (type) {
    case 'text':
      return '文本节点 · 连到别的节点当提示词';
    case 'image':
      return '图片节点 · 可当首帧、尾帧或参考';
    case 'video':
      return '视频节点 · 可拿去替换人物、延长、配音、放大';
    case 'image.gen':
      return '生图 · Tela 图像模型';
    case 'video.gen':
      return '生成视频 · 按连线自动选择工作流';
    case 'swap':
      return '替换人物 · 动作和镜头不变';
    case 'inpaint':
      return '局部重绘 · 只改蒙版涂白的区域';
    case 'latent': return '文字或首帧起拍，同时保存预览和原始潜变量。';
    case 'continueAV': return '从上一镜的潜变量尾部续拍，保留新一镜的潜变量。';
    case 'decodeAV': return '按连线顺序合并同一条续拍链，一次解码成片。';
    case 'extend':
      return '视频延长 · 接着结尾往下生成';
    case 'dub':
      return '视频配音 · 画面不变，补声音';
    case 'upscale':
      return '高清放大 · 补回细节';
    case 'frame':
      return '抽帧 · 从视频里取一帧（本机处理，不占显卡）';
    case 'edit':
      return '拼接成片 · 按连线顺序接起来（本机处理）';
    case 'shots':
      return '多镜头 · 一次连着生成几个镜头';
  }
}

type Updater = <T extends NodeType>(patch: Partial<NodeDataOf<T>>) => void;

function ParamsFor({ node, update }: { node: CanvasNode; update: Updater }) {
  const d = node.data;
  switch (d.type) {
    case 'text':
    case 'image':
    case 'video':
      return (
        <div className="text-[12px] leading-relaxed text-fg-3">
          {d.type === 'text' ? '在节点里直接写字。连到「提示词」输入上，生成时会和对方自己的提示词拼在一起。' : d.source ? <>文件：<span className="break-all text-fg-2">{d.source.path}</span></> : '这个节点还没有选文件。'}
        </div>
      );
    case 'image.gen':
      return (
        <>
          <Field label="负面提示词" hint="不想要的内容">
            <TextArea rows={2} value={d.negative} placeholder="比如：模糊、多余的手指" onChange={(e) => update({ negative: e.target.value })} className="bg-ink-2" />
          </Field>
          <Row>
            <Field label="画面比例" className="flex-1">
              <Select className="w-full" value={d.aspect} options={IMAGE_ASPECTS.map((v) => ({ value: v, label: v }))} onChange={(aspect) => update({ aspect })} />
            </Field>
            <Field label="分辨率" className="flex-1">
              <Select className="w-full" value={d.megapixels} options={IMAGE_MP.map((v) => ({ value: v, label: IMAGE_MP_LABEL[v] }))} onChange={(megapixels) => update({ megapixels })} />
            </Field>
          </Row>
          <Row>
            <Field label="每次出几张" className="flex-1">
              <Select className="w-full" value={d.count} options={[1, 2, 3, 4].map((n) => ({ value: n, label: `${n} 张` }))} onChange={(count) => update({ count: clampCount(count) })} />
            </Field>
            <SeedField className="flex-1" value={d.seed} onChange={(seed) => update({ seed })} />
          </Row>
        </>
      );
    case 'video.gen': {
      const frames = snappedFrames(d.seconds);
      return (
        <>
          <Field label="方式" hint={d.mode === 'auto' ? '按连线自动判断' : undefined}>
            <Select
              className="w-full"
              value={d.mode}
              options={[
                { value: 'auto', label: '自动（按连线判断）' },
                { value: 'text', label: '文生视频' },
                { value: 'first', label: '首帧生视频' },
                { value: 'firstlast', label: '首尾帧生视频' },
                { value: 'refs', label: '多参考生视频' },
              ]}
              onChange={(mode) => update({ mode })}
            />
          </Field>
          <Row>
            <Field label="画面比例" className="flex-1">
              <Select className="w-full" value={d.aspect} options={VIDEO_ASPECTS.map((v) => ({ value: v, label: v }))} onChange={(aspect) => update({ aspect })} />
            </Field>
            <Field label="清晰度" className="flex-1">
              <Select className="w-full" value={d.mp} options={VIDEO_MP.map((v) => ({ value: v, label: VIDEO_MP_LABEL[v] }))} onChange={(mp) => update({ mp })} />
            </Field>
          </Row>
          <Field label="时长（秒）" hint={`实际约 ${snappedSeconds(d.seconds).toFixed(2).replace(/0+$/, '').replace(/\.$/, '')} 秒 · ${frames} 帧`}>
            <TextInput type="number" min={1} max={60} step={0.5} value={d.seconds} onChange={(e) => update({ seconds: clampSeconds(Number(e.target.value)) })} className="w-full" />
          </Field>
          <Row>
            <Field label="每次出几版" className="flex-1">
              <Select className="w-full" value={d.count} options={[1, 2, 3, 4].map((n) => ({ value: n, label: `${n} 版` }))} onChange={(count) => update({ count: clampCount(count) })} />
            </Field>
            <SeedField className="flex-1" value={d.seed} onChange={(seed) => update({ seed })} />
          </Row>
          <label className="flex items-center justify-between text-[12px] text-fg-2">
            带声音（环境音和台词）
            <Switch checked={d.audio} onChange={(audio) => update({ audio })} label="带声音" />
          </label>
          <Field label="负面提示词" hint="不想要的内容">
            <TextArea rows={2} value={d.negative} placeholder="比如：画面抖动、文字" onChange={(e) => update({ negative: e.target.value })} className="bg-ink-2" />
          </Field>
        </>
      );
    }
    case 'swap':
      return (
        <>
          <Field label="角色是谁" hint="帮助引擎认人">
            <TextArea rows={2} value={d.roleDesc} placeholder="比如：银白短发、蓝眼、蓝色短外套的少女" onChange={(e) => update({ roleDesc: e.target.value })} className="bg-ink-2" />
          </Field>
          <Field label="要替换的是谁" hint="原视频里的人">
            <TextArea rows={2} value={d.targetDesc} placeholder="比如：画面左侧跳舞的橙发女孩" onChange={(e) => update({ targetDesc: e.target.value })} className="bg-ink-2" />
          </Field>
          <Field label="补充要求">
            <TextArea rows={2} value={d.prompt} placeholder="比如：保留原背景和光影" onChange={(e) => update({ prompt: e.target.value })} className="bg-ink-2" />
          </Field>
          <Row>
            <Field label="角色画风" className="flex-1">
              <Select className="w-full" value={d.charType} options={CHAR_TYPES.map((c) => ({ value: c.value, label: c.label }))} onChange={(charType) => update({ charType })} />
            </Field>
            <Field label="处理范围" className="flex-1">
              <Select
                className="w-full"
                value={d.durationMode}
                options={[
                  { value: 'preview_5s', label: '只做前 5 秒' },
                  { value: 'full', label: '整段视频' },
                ]}
                onChange={(durationMode) => update({ durationMode })}
              />
            </Field>
          </Row>
          <label className="flex items-center justify-between text-[12px] text-fg-2">
            角色图是三视图 / 设定图
            <Switch checked={d.turnaround} onChange={(turnaround) => update({ turnaround })} label="角色图是三视图" />
          </label>
          <label className="flex items-center justify-between text-[12px] text-fg-2">
            保留原视频的背景
            <Switch checked={d.keepBg} onChange={(keepBg) => update({ keepBg })} label="保留原背景" />
          </label>
        </>
      );
    case 'inpaint':
      return (
        <>
          <Field label="重绘强度" hint={d.denoise.toFixed(2)}>
            <Slider value={d.denoise} min={0.2} max={1} step={0.05} onChange={(denoise) => update({ denoise })} />
          </Field>
          <Row>
            <Field label="蒙版外扩（像素）" className="flex-1">
              <TextInput type="number" min={0} max={64} value={d.maskGrow} onChange={(e) => update({ maskGrow: Math.max(0, Number(e.target.value) || 0) })} />
            </Field>
            <Field label="边缘羽化（像素）" className="flex-1">
              <TextInput type="number" min={0} max={64} value={d.maskFeather} onChange={(e) => update({ maskFeather: Math.max(0, Number(e.target.value) || 0) })} />
            </Field>
          </Row>
        </>
      );
    case 'decodeAV':
      return <p className="text-xs text-fg-3">依次连入首镜和续拍片段。请保留每个预览视频旁的 .safetensors 文件。</p>;
    case 'latent':
    case 'continueAV':
      return <>
        {d.type === 'latent' ? <Field label="首镜画幅"><Select value={d.vertical ? 'v' : 'h'} options={[{value:'h',label:'横屏 16:9'},{value:'v',label:'竖屏 9:16'}]} onChange={v=>update({vertical:v==='v'})}/></Field>
          : <Field label="前缀噪声" hint="0 为关闭"><TextInput type="number" min={0} max={0.5} step={0.01} value={d.noise} onChange={e=>update({noise:Math.max(0,Math.min(0.5,Number(e.target.value)))})}/></Field>}
        <SeedField value={d.seed} onChange={seed=>update({seed})}/>
        <Field label="Turbo LoRA · Sigma 区间" hint="留空为全程">
          <TextInput value={d.sigma} placeholder="0.2..0.8" onChange={e=>update({sigma:e.target.value})}/>
        </Field>
        <Field label="生效层" hint="0–49，留空为全部">
          <TextInput value={d.blocks} placeholder="0,1,2" onChange={e=>update({blocks:e.target.value})}/>
        </Field>
        <p className="text-xs text-fg-3">静音生成，合并后可接视频配音。每镜保存 MP4 预览与潜变量。续拍总帧数包含前一镜末尾的 5 帧。</p>
      </>;
    case 'extend':
      return (
        <>
          <label className="flex items-center justify-between text-[12px] text-fg-2">
            和原视频的衔接更柔和
            <Switch checked={d.soft} onChange={(soft) => update({ soft })} label="柔和衔接" />
          </label>
          <label className="flex items-center justify-between text-[12px] text-fg-2">
            延长的部分不要声音
            <Switch checked={d.noAudio} onChange={(noAudio) => update({ noAudio })} label="延长部分静音" />
          </label>
        </>
      );
    case 'upscale':
      return (
        <>
          <Field label="放大模型" hint="显存 8GB 建议 3B">
            <Select className="w-full" value={d.upscaler} options={UPSCALERS.map((u) => ({ value: u.value, label: u.label }))} onChange={(upscaler) => update({ upscaler })} />
          </Field>
          <Field label="放大倍数">
            <Select className="w-full" value={d.scale} options={[2, 3, 4].map((n) => ({ value: n, label: `×${n}` }))} onChange={(scale) => update({ scale })} />
          </Field>
        </>
      );
    case 'edit':
      return (
        <label className="flex items-center justify-between text-[12px] text-fg-2">
          拼接时统一音量
          <span className="block text-[11px] text-fg-3">需要重新编码，较慢</span>
          <Switch checked={d.normalizeAudio} onChange={(normalizeAudio) => update({ normalizeAudio })} label="统一音量" />
        </label>
      );
    case 'shots':
      return (
        <>
          <label className="flex items-center justify-between text-[12px] text-fg-2">
            后面的镜头跟随首镜的画面
            <Switch checked={d.followFirst} onChange={(followFirst) => update({ followFirst })} label="跟随首镜" />
          </label>
          <Row>
            <Field label="画面比例" className="flex-1">
              <Select className="w-full" value={d.aspect} options={VIDEO_ASPECTS.map((v) => ({ value: v, label: v }))} onChange={(aspect) => update({ aspect })} />
            </Field>
            <Field label="清晰度" className="flex-1">
              <Select className="w-full" value={d.mp} options={VIDEO_MP.map((v) => ({ value: v, label: VIDEO_MP_LABEL[v] }))} onChange={(mp) => update({ mp })} />
            </Field>
          </Row>
        </>
      );
    case 'frame':
    case 'dub':
      return <div className="text-[12px] text-fg-3">这个节点的参数都在节点里。</div>;
  }
}

function SeedField({ value, onChange, className }: { value: number; onChange: (v: number) => void; className?: string }) {
  const fixed = value >= 0;
  return (
    <Field label="种子" hint={fixed ? '固定，可复现' : '随机'} className={className}>
      <div className="flex items-center gap-1">
        <TextInput type="number" min={-1} value={value} onChange={(e) => onChange(Math.max(-1, Math.floor(Number(e.target.value))))} className="min-w-0 flex-1" />
        {fixed && (
          <button type="button" onClick={() => onChange(-1)} className="h-8 shrink-0 rounded-lg px-2 text-[12px] text-fg-3 hover:bg-ink-3 hover:text-fg">
            随机
          </button>
        )}
      </div>
    </Field>
  );
}

function NotesField({ node, update }: { node: CanvasNode; update: Updater }) {
  return (
    <Field label="备注">
      <TextArea rows={2} value={node.data.note ?? ''} placeholder="给自己看的，不会发给引擎" onChange={(e) => update({ note: e.target.value })} className="bg-ink-2" />
    </Field>
  );
}

function Versions({ node }: { node: CanvasNode }) {
  const versions = node.data.versions;
  const activeId = node.data.activeVersionId;
  return (
    <section>
      <h3 className="mb-2 text-[12px] font-medium text-fg-2">版本 · {versions.length}</h3>
      <div className="flex flex-col gap-1">
        {versions
          .slice()
          .reverse()
          .map((v, ri) => {
            const index = versions.length - 1 - ri;
            return <VersionRow key={v.id} node={node} index={index} active={v.id === activeId} />;
          })}
      </div>
    </section>
  );
}

function VersionRow({ node, index, active }: { node: CanvasNode; index: number; active: boolean }) {
  const v = node.data.versions[index];
  const { poster, src } = useMedia(v.media);
  const url = poster || (v.media.kind === 'image' ? src : '');
  const set = useShell((s) => s.set);
  return (
    <div className={cn('flex items-center gap-2 rounded-xl p-1.5', active ? 'bg-ink-3 ring-1 ring-line-strong' : 'hover:bg-ink-2')}>
      <button type="button" onClick={() => useGraph.getState().updateNodeData(node.id, { activeVersionId: v.id } as never)} className="h-11 w-14 shrink-0 overflow-hidden rounded-md bg-ink-3">
        {url ? <img src={url} alt="" className="h-full w-full object-cover" /> : null}
      </button>
      <div className="min-w-0 flex-1 text-left">
        <button type="button" onClick={() => useGraph.getState().updateNodeData(node.id, { activeVersionId: v.id } as never)} className="block text-[13px] text-fg">
          V{index + 1}
          {active && <span className="ml-1.5 text-[11px] text-fg-3">正在使用</span>}
        </button>
        <div className="truncate text-[11px] text-fg-3">
          {v.seed !== undefined ? `种子 ${v.seed} · ` : ''}
          {relTime(v.createdAt)}
        </div>
      </div>
      <button type="button" onClick={() => set({ preview: v.media })} className="rounded-md p-1 text-fg-3 hover:bg-ink-4 hover:text-fg" aria-label="预览">
        预览
      </button>
    </div>
  );
}

function RunsSection({ node, runs }: { node: CanvasNode; runs: RunRecord[] }) {
  const [check, setCheck] = useState<PreflightResult | Issue[] | null>(null);
  const [checking, setChecking] = useState(false);
  useEffect(() => setCheck(null), [node.id]);
  const runCheck = async () => {
    setChecking(true);
    setCheck(await preflight(node.id));
    setChecking(false);
  };
  return (
    <section>
      <h3 className="mb-2 flex items-center justify-between text-[12px] font-medium text-fg-2">
        运行记录
        <button type="button" onClick={() => void runCheck()} disabled={checking} className="text-[12px] font-normal text-fg-3 hover:text-fg">
          {checking ? '检查中…' : '检查一下能不能生成'}
        </button>
      </h3>
      {check && (
        <div className={cn('mb-2 rounded-xl p-3 text-[12px] leading-relaxed', Array.isArray(check) ? (check.some((i) => i.level === 'error') ? 'bg-danger/10 text-danger' : 'bg-ink-2 text-fg-2') : check.ready ? 'bg-ok/10 text-ok' : 'bg-danger/10 text-danger')}>
          <CheckView result={check} />
        </div>
      )}
      {runs.length === 0 && <div className="text-[12px] text-fg-3">还没有生成过。</div>}
      {runs.slice(0, 8).map((r) => (
        <RunRow key={r.id} runId={r.id} />
      ))}
    </section>
  );
}

function CheckView({ result }: { result: PreflightResult | Issue[] }) {
  if (Array.isArray(result)) {
    if (!result.length) return <>可以生成。</>;
    return (
      <ul className="list-disc pl-4">
        {result.map((i, k) => (
          <li key={k} className={i.level === 'error' ? 'text-danger' : 'text-fg-2'}>
            {i.message}
          </li>
        ))}
      </ul>
    );
  }
  return (
    <>
      <div className="font-medium">{result.ready ? '可以生成' : '还不能生成'}</div>
      {result.blockers.map((b, i) => (
        <div key={i}>· {b}</div>
      ))}
      {result.warnings.map((w, i) => (
        <div key={i} className="text-fg-2">
          · {w}
        </div>
      ))}
      {result.summary.map((s, i) => (
        <div key={i} className="text-fg-2">
          {s}
        </div>
      ))}
      {result.command && (
        <details className="mt-1 text-fg-3">
          <summary className="cursor-pointer">引擎命令</summary>
          <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-all font-mono text-[10px]">{result.command}</pre>
        </details>
      )}
    </>
  );
}

function RunRow({ runId }: { runId: string }) {
  const run = useRuns((s) => s.runs[runId]);
  const [link, setLink] = useState(false);
  const [taskId, setTaskId] = useState('');
  if (!run) return null;
  const tone = run.state === 'failed' ? 'text-danger' : run.state === 'unknown' || run.state === 'archive_failed' ? 'text-amber' : run.state === 'done' ? 'text-ok' : 'text-fg-2';
  return (
    <div className="rounded-xl px-2 py-1.5 text-[12px]">
      <div className="flex items-center justify-between">
        <span className={cn('', tone)}>
          {run.state === 'queued' || run.state === 'running' ? '● ' : run.state === 'done' ? '✓ ' : '! '}
          {runSummary(run)}
        </span>
        <span className="text-fg-3">{relTime(run.createdAt)}</span>
      </div>
      {(run.error || run.taskIds.length > 0) && (
        <details className="mt-1 select-text text-[12px] text-fg-3">
          <summary className="cursor-pointer">任务详情</summary>
          {Array.from(new Set([run.message, run.error?.message, run.error?.detail])).map(text =>
            text && text !== runSummary(run) ? <p key={text} className="mt-1 break-words">{text}</p> : null)}
          {run.taskIds.length > 0 && <div className="break-all">Studio 任务 {run.taskIds.join(', ')}</div>}
        </details>
      )}
      {run.state === 'unknown' && (
        <div className="mt-1.5">
          {link ? (
            <div className="flex gap-1">
              <TextInput value={taskId} placeholder="粘贴 Studio 里的任务号" onChange={(e) => setTaskId(e.target.value)} className="min-w-0 flex-1" />
              <Button size="xs" variant="primary" onClick={() => void linkTask(run.id, taskId)}>
                关联
              </Button>
            </div>
          ) : (
            <button type="button" onClick={() => setLink(true)} className="text-fg-2 underline underline-offset-2 hover:text-fg">
              我在 Studio 里找到了这个任务，按任务号关联
            </button>
          )}
        </div>
      )}
    </div>
  );
}

async function linkTask(runId: string, taskId: string) {
  try {
    const res = await getClient().call(RPC.runLinkTask, { runId, taskId: taskId.trim() });
    useRuns.getState().upsert(res.run);
  } catch (e) {
    useHost.getState().toast(e instanceof Error ? e.message : '关联失败', 'error');
  }
}
