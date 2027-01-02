// The generation node: one card per workflow. Mode chips on top, reference slots,
// a prompt box, a toolbar with a white ↑, and the result (with its versions) below.

import { NodeToolbar, Position } from '@xyflow/react';
import { ArrowUp, ChevronDown, Dices, Download, Eye, Film, Image as ImageIcon, Plus, Star, Volume2, VolumeX, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { CSSProperties } from 'react';
import type { NodeType, ShotItem } from '../../../core/graph';
import type { MediaRef } from '../../../core/media';
import { activeVersion, inputSignature, isStale, resolveInputs, videoInPortsForMode } from '../../../core/graph';
import type { NodeDataOf } from '../../../core/graph';
import { compileNode, resolveVideoMode, VIDEO_MODE_LABEL } from '../../../core/recipes';
import { parseInHandle, portById, typesCompatible } from '../../../core/node-types';
import { CHAR_TYPES, IMAGE_ASPECTS, IMAGE_MP, IMAGE_MP_LABEL, MAX_SECONDS, MIN_SECONDS, SECOND_PRESETS, UPSCALERS, VIDEO_ASPECTS, VIDEO_MP, clampSeconds, parseCustomSeconds, snappedSeconds } from '../../../core/options';
import type { RunRecord } from '../../../core/contract';
import { RPC } from '../../../core/contract';
import { cn } from '../../lib/cn';
import { getClient } from '../../bridge';
import { InHandle, OutHandle } from '../handles';
import { MediaView } from '../MediaView';
import { EmptyHint, LinkCallout, NodeLabel, SlotRow, StatusBox, VersionStrip, exportMedia, useLinkClass } from '../NodeParts';
import type { SlotDef } from '../NodeParts';
import { applyNextStep, stepsFor } from '../nextSteps';
import { useRuns } from '../../state/runs';
import { useGraph } from '../../state/graph';
import { toggleFavorite } from '../../state/favorites';
import { useHost } from '../../state/host';
import { useLinkDrag, useLinkTarget } from '../../state/linkDrag';
import { useShell } from '../../state/shell';
import { generate } from '../../state/actions';
import { Button, IconButton, Select } from '../../components/ui';
import type { FlowNodeProps } from '../types';

export type GenType = Exclude<NodeType, 'text' | 'image' | 'video'>;

interface GenConfig {
  slots: SlotDef[];
  emptyHint: string;
  promptPlaceholder: string;
}

const GEN_CONFIG: Record<GenType, GenConfig> = {
  'image.gen': { slots: [{ port: 'ref', label: '参考图', multi: true }], emptyHint: '写好提示词，点右下角的按钮生成', promptPlaceholder: '描述你想画的画面…' },
  'video.gen': {
    slots: [
      { port: 'first', label: '首帧' },
      { port: 'last', label: '尾帧' },
      { port: 'ref', label: '参考', multi: true },
    ],
    emptyHint: '写好提示词生成；接上首帧、尾帧或参考图会自动切换方式',
    promptPlaceholder: '描述画面、动作和台词…',
  },
  swap: { slots: [{ port: 'guide', label: '原视频' }, { port: 'role', label: '角色图' }, { port: 'bg', label: '背景图' }, { port: 'ref', label: '补充', multi: true }], emptyHint: '接上「原视频」和「角色图」就能生成；想连背景一起换，再接一张「背景图」', promptPlaceholder: '想额外强调的内容（可不填）…' },
  inpaint: { slots: [{ port: 'canvas', label: '原图' }, { port: 'mask', label: '蒙版' }], emptyHint: '接上原图和蒙版（白色 = 要重画的地方）', promptPlaceholder: '描述重画区域里应该是什么…' },
  latent: { slots: [{ port: 'first', label: '首帧' }], emptyHint: '文字或首帧起拍，同时保存预览和原始潜变量。', promptPlaceholder: '描述这一镜的动作和运镜…' },
  continueAV: { slots: [{ port: 'clip', label: '上镜' }], emptyHint: '从上一镜的潜变量尾部续拍，保留新一镜的潜变量。', promptPlaceholder: '描述这一镜的动作和运镜…' },
  decodeAV: { slots: [{ port: 'clip', label: '镜头', multi: true }], emptyHint: '按连线顺序合并同一条续拍链，一次解码成片。', promptPlaceholder: '描述这一镜的动作和运镜…' },
  extend: { slots: [{ port: 'clip', label: '原视频' }], emptyHint: '接上一段视频，再点右下角的按钮', promptPlaceholder: '接下来发生什么…' },
  dub: { slots: [{ port: 'clip', label: '原视频' }], emptyHint: '接上一段视频，再点右下角的按钮', promptPlaceholder: '环境音和台词（谁在说话、说什么）…' },
  upscale: { slots: [{ port: 'clip', label: '素材' }], emptyHint: '接上一段视频或一张图，再点右下角的按钮', promptPlaceholder: '' },
  frame: { slots: [{ port: 'clip', label: '原视频' }], emptyHint: '接上一段视频，再点右下角的按钮', promptPlaceholder: '' },
  trim: { slots: [{ port: 'clip', label: '原视频' }], emptyHint: '接上一段视频，填好开始秒和结束秒，再点右下角的按钮', promptPlaceholder: '' },
  edit: { slots: [{ port: 'clip', label: '视频', multi: true }], emptyHint: '把几段视频连进来（至少两段），再点右下角的按钮', promptPlaceholder: '' },
  shots: { slots: [{ port: 'first', label: '首帧' }], emptyHint: '在下面写好每个镜头，再点右下角的按钮', promptPlaceholder: '' },
};

const HAS_PROMPT = new Set<string>(['image.gen', 'video.gen', 'swap', 'inpaint', 'latent', 'continueAV', 'extend', 'dub']);
const MODE_ORDER = ['auto', 'text', 'first', 'firstlast', 'refs'] as const;
const EMPTY_INPUTS = { media: {}, text: {} } as ReturnType<typeof resolveInputs>;
const EXTEND_FRAMES = [
  { value: 0, label: '自动' },
  { value: 24, label: '1 秒' },
  { value: 48, label: '2 秒' },
  { value: 72, label: '3 秒' },
  { value: 124, label: '5 秒' },
];
const COUNT_OPTIONS = [1, 2, 3, 4].map((n) => ({ value: n, label: `×${n}` }));
const SCALE_OPTIONS = [2, 3, 4].map((n) => ({ value: n, label: `×${n}` }));
// The prompt box sits inside the node's 12px padding; the ring still sits astride the node's left edge.
const PROMPT_HANDLE: CSSProperties = { left: -19, top: '50%' };

export function GenNode({ id, data, selected }: FlowNodeProps) {
  const type = data.type as GenType;
  const cfg = GEN_CONFIG[type];
  // This node subscribes only to itself and to what flows into it, so other nodes moving or changing never re-render it.
  const node = useGraph((s) => s.doc?.nodes.find((n) => n.id === id)) ?? null;
  const inputSig = useGraph((s) => (s.doc ? inputSignature(s.doc, id) : ''));
  const runId = useRuns((s) => s.nodeRun[id]);
  const run = useRuns((s) => (runId ? s.runs[runId] : undefined)) ?? null;
  const compiled = useMemo(() => {
    const doc = useGraph.getState().doc;
    return doc ? compileNode(doc, id) : null;
  }, [id, node, inputSig]);
  const inputs = useMemo(() => {
    const doc = useGraph.getState().doc;
    return doc ? resolveInputs(doc, id) : EMPTY_INPUTS;
  }, [id, inputSig]);
  const stale = useMemo(() => {
    const doc = useGraph.getState().doc;
    return !!doc && !!node && isStale(doc, node);
  }, [node, inputSig]);
  // Ports that have a wire, whether or not the node at the other end has produced anything yet.
  const wiredSig = useGraph((s) => (s.doc ? s.doc.edges.filter((e) => e.target === id).map((e) => e.targetHandle).join('|') : ''));
  const wiredPorts = useMemo(() => {
    const set = new Set<string>();
    for (const handle of wiredSig.split('|')) {
      const parsed = parseInHandle(handle);
      if (parsed) set.add(parsed.portId);
    }
    return set;
  }, [wiredSig]);
  const preview = useShell((s) => s.set);
  const update = useCallback(
    <T extends NodeType>(patch: Partial<NodeDataOf<T>>) => useGraph.getState().updateNodeData(id, patch as never, { group: `data:${id}:${Object.keys(patch).join(',')}` }),
    [id],
  );


  const d = node?.data as NodeDataOf<GenType> | undefined;
  const promptText = (d as { prompt?: string } | undefined)?.prompt ?? '';
  const active = node ? activeVersion(node) : null;
  const live = !!run && (run.state === 'queued' || run.state === 'running');
  const problem = run && !live && run.state !== 'done' ? run : null;
  const versions = node?.data.versions ?? [];
  const starred = !!useHost(s => s.settings?.favorites?.some(item=>item.path===active?.media.path));
  const missing = useMemo(() => {
    const set = new Set<string>();
    if (compiled && !compiled.ok) for (const issue of compiled.issues) if (issue.fix?.kind === 'port') set.add(issue.fix.portId);
    return set;
  }, [compiled]);
  const firstIssue = compiled && !compiled.ok ? compiled.issues.find((i) => i.level === 'error') : null;
  // A required input that is wired but still empty only waits for the node upstream to finish.
  const waitingFor = firstIssue?.fix?.kind === 'port' && wiredPorts.has(firstIssue.fix.portId) ? firstIssue.fix.portId : null;
  const waitingOn = waitingFor
    ? useGraph
        .getState()
        .doc?.edges.filter((e) => e.target === id && e.targetHandle?.startsWith(`in:${waitingFor}`))
        .map((e) => useGraph.getState().doc?.nodes.find((n) => n.id === e.source)?.data.title.trim() || '上游节点')
    : [];
  const promptWired = wiredPorts.has('prompt');
  // While a wire is dragged over this node, the input it would land on is shown.
  const link = useLinkTarget(id);
  const linkClass = useLinkClass(id);
  const needsPrompt = !!firstIssue && firstIssue.fix?.kind === 'prompt';
  // Slots follow the chosen video workflow (e.g. multi-reference has no first/last slots).
  const videoMode = type === 'video.gen' && d?.type === 'video.gen' ? d.mode : 'auto';
  const activeSlotIds = useMemo(() => new Set(videoInPortsForMode(videoMode)), [videoMode]);
  const activeSlots = useMemo(() => (type === 'video.gen' ? cfg.slots.filter((s) => activeSlotIds.has(s.port)) : cfg.slots), [cfg.slots, type, activeSlotIds]);
  const hiddenWiredSlots = useMemo(
    () => (type === 'video.gen' ? cfg.slots.filter((s) => !activeSlotIds.has(s.port) && wiredPorts.has(s.port)) : []),
    [cfg.slots, type, activeSlotIds, wiredPorts],
  );
  const modeResolved = type === 'video.gen' && d ? resolveVideoMode(d as NodeDataOf<'video.gen'>, inputs).mode : null;
  const wireDrag = useLinkDrag((s) => s.drag);
  const wiring = wireDrag !== null;
  const compatPorts = useMemo(() => {
    if (!wireDrag) return undefined;
    const set = new Set<string>();
    if (wireDrag.from === 'source' && wireDrag.nodeId !== id) {
      for (const slot of activeSlots) if (typesCompatible(wireDrag.nodeType, type, slot.port)) set.add(slot.port);
    }
    return set;
  }, [wireDrag, activeSlots, id, type]);
  const promptCompat = !!wireDrag && wireDrag.from === 'source' && wireDrag.nodeId !== id && typesCompatible(wireDrag.nodeType, type, 'prompt');
  const idleNote = waitingFor
    ? `已连好，等「${[...new Set(waitingOn)].join('、')}」出结果就能生成`
    : needsPrompt
      ? '写一句画面描述，点右下角 ↑ 生成'
      : firstIssue?.fix?.kind === 'port'
        ? `先接上「${portById(type, firstIssue.fix.portId)?.label ?? '对应素材'}」就能生成`
        : null;
  const hasBottomBox = !!(problem || live || active || idleNote);

  const setVersion = (vid: string) => update({ activeVersionId: vid });
  const removeVersion = (vid: string) => {
    if (!node || versions.length <= 1) return;
    const rest = versions.filter((v) => v.id !== vid);
    update({ versions: rest, activeVersionId: node.data.activeVersionId === vid ? rest[rest.length - 1].id : node.data.activeVersionId });
  };
  const retryArchive = async () => {
    if (!problem) return;
    try {
      const res = await getClient().call(RPC.runRetryArchive, { runId: problem.id });
      useRuns.getState().upsert(res.run);
    } catch (e) {
      useHost.getState().toast(e instanceof Error ? e.message : '重试失败', 'error');
    }
  };

  return (
    <div className={cn('tc-node tc-selectable w-[440px] rounded-[14px] bg-ink-1 p-3 shadow-panel', live && 'tc-live', selected && 'tc-selected', linkClass)}>
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <NodeLabel id={id} type={type} title={d?.title ?? ''} />
        </div>
        {stale && (
          <span className="shrink-0 rounded-md bg-amber-soft px-1.5 py-0.5 text-[11px] text-amber" title="上游换了新的结果，这个节点可以重新生成">
            上游有更新
          </span>
        )}
      </div>

      {type === 'video.gen' && d && (
        <div className="mb-2 flex items-center gap-1">
          {MODE_ORDER.map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => update({ mode: m })}
              className={cn(
                'nodrag h-[30px] rounded-lg px-2.5 text-[12px] transition-colors',
                (d as NodeDataOf<'video.gen'>).mode === m ? 'bg-amber-soft font-medium text-amber ring-1 ring-amber/30' : 'text-fg-2 hover:bg-ink-3 hover:text-fg',
              )}
            >
              {VIDEO_MODE_LABEL[m]}
            </button>
          ))}
          {modeResolved && (d as NodeDataOf<'video.gen'>).mode === 'auto' && (
            <span className="ml-auto text-[11px] text-fg-3">使用{VIDEO_MODE_LABEL[modeResolved]}</span>
          )}
        </div>
      )}

      <div className="flex flex-col gap-2">
        <SlotRow nodeType={type} slots={activeSlots} inputs={inputs} missing={missing} wired={wiredPorts} dropPort={link?.ok ? link.portId : null} wiring={wiring} compatPorts={compatPorts} parkedSlots={hiddenWiredSlots} />
        {type === 'video.gen' && videoMode === 'text' && (
          <div data-testid="video-mode-slot-hint" className="rounded-lg bg-ink-2/70 px-2.5 py-1.5 text-[11px] text-fg-3">
            文生视频只用提示词，不接首帧 / 尾帧 / 参考图
          </div>
        )}
        {hiddenWiredSlots.length > 0 && (
          <div data-testid="video-hidden-wires-note" className="rounded-lg bg-amber-soft px-2.5 py-1.5 text-[11px] leading-snug text-amber">
            连着的「{hiddenWiredSlots.map((s) => s.label).join('、')}」在{VIDEO_MODE_LABEL[videoMode]}模式下不会用到；连线已保留，切回原模式自动恢复。
          </div>
        )}
        {HAS_PROMPT.has(type) && (
          <div className="relative">
            <InHandle id="in:prompt" label="提示词" tone="text" compat={promptCompat} style={PROMPT_HANDLE} className={cn(promptWired && 'connected')} />
            <textarea
              value={promptText}
              spellCheck={false}
              rows={promptText.trim() || promptWired ? 3 : 2}
              placeholder={promptWired ? '已连入文本节点的提示词，可在这里补充…' : cfg.promptPlaceholder}
              onChange={(e) => update({ prompt: e.target.value })}
              onKeyDown={(e) => {
                e.stopPropagation();
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  if (!e.repeat && !live) void generate(id);
                }
              }}
              onFocus={(e) => {
                // Avoid moving the focused field out from under a pointer click.
                if (!e.currentTarget.matches(':active')) useGraph.getState().setSelected(id);
              }}
              onClick={(e) => { e.stopPropagation(); useGraph.getState().setSelected(id); }}
              className={cn(
                'nodrag nowheel block w-full resize-none rounded-lg bg-ink-2 px-3 pt-2.5 pb-6 text-[14px] leading-relaxed text-fg placeholder:text-fg-3 focus:outline-none focus:ring-1 focus:ring-line-strong',
                needsPrompt && 'ring-1 ring-amber/60',
                link?.ok && link.portId === 'prompt' && 'tc-field-drop',
              )}
            />
            <span className="pointer-events-none absolute bottom-1.5 right-2 rounded bg-ink-1/90 px-1 text-[11px] text-fg-3">{promptText.length}/6000</span>
          </div>
        )}
      </div>

      {type === 'shots' && d && <ShotsEditor shots={(d as NodeDataOf<'shots'>).shots} onChange={(shots) => update({ shots })} />}

      <div className="mt-2.5 flex min-h-8 items-center gap-1 border-t border-line pt-2.5">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-0.5">
          <ToolbarFor type={type} data={d} update={update} />
        </div>
        {(type === 'image.gen' || type === 'video.gen') && d && (
          <SeedButton value={(d as NodeDataOf<'image.gen'>).seed} onChange={(seed) => update({ seed } as never)} />
        )}
        <GenerateButton live={live} onClick={() => void generate(id)} />
      </div>

      {hasBottomBox && (
        <div className="mt-2.5 flex flex-col gap-2">
          {problem && (
            <StatusBox run={problem} onRetry={() => void retryArchive()} onLink={() => {
              useGraph.getState().setSelected(id);
              useShell.getState().set({ inspectorOpen: true });
              useHost.getState().toast('在参数面板的运行记录里关联任务号');
            }} />
          )}
          {live ? (
            <StatusBox run={run as RunRecord} />
          ) : active ? (
            <>
              <ResultMedia media={active.media} count={versions.length} onPreview={() => preview({ preview: active.media })} />
              <VersionStrip versions={versions} activeId={node?.data.activeVersionId ?? null} onPick={setVersion} onRemove={removeVersion} />
            </>
          ) : idleNote ? (
            <EmptyHint message={idleNote} />
          ) : null}
        </div>
      )}

      <OutHandle style={{ top: '50%' }} />

      {selected && active && (
        <NodeToolbar isVisible position={Position.Top} align="end" offset={14}>
          <div className="tc-fade-in flex items-center rounded-[10px] bg-ink-5 p-1 text-[12px] text-fg shadow-menu ring-1 ring-line">
            <ToolButton icon={<Eye size={15} />} label="预览" onClick={() => preview({ preview: active.media })} />
            <ToolButton icon={<Download size={15} />} label="下载" onClick={() => void exportMedia(active.media)} />
            <ToolButton icon={<Star size={15} />} label={starred ? '已存入素材库' : '存入素材库'} active={starred} onClick={() => void toggleFavorite(active.media,node?.data.title)} />
            <span className="mx-0.5 h-4 w-px bg-line" />
            <button
              type="button"
              aria-haspopup="menu"
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                useShell.getState().openContextMenu({
                  x: rect.left,
                  y: rect.bottom + 6,
                  items: stepsFor(type).map(step => ({
                    id: step.id,
                    label: step.label,
                    onSelect: () => applyNextStep(id, step),
                  })),
                });
              }}
              className="flex h-8 items-center gap-1 rounded-lg px-2.5 hover:bg-ink-4"
            >
              接着做 <ChevronDown size={14} className="text-fg-3" />
            </button>
          </div>
        </NodeToolbar>
      )}
      <LinkCallout id={id} type={type} />
    </div>
  );
}

function ToolButton({ icon, label, active, onClick }: { icon: React.ReactNode; label: string; active?: boolean; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className={cn('nodrag flex h-8 items-center gap-1.5 rounded-lg px-2.5 hover:bg-ink-4', active ? 'text-amber' : 'text-fg')}>
      {icon}
      {label}
    </button>
  );
}

export function GenerateButton({ live, onClick }: { live: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={live ? '生成中' : '生成'}
      title={live ? '生成中…' : '生成（Ctrl + 回车）'}
      disabled={live}
      onClick={onClick}
      className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-fg text-[var(--color-on-fg)] transition-opacity hover:opacity-90 disabled:opacity-50"
    >
      {live ? (
        <svg className="tc-spin" width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden>
          <circle cx="8" cy="8" r="6" stroke="currentColor" strokeOpacity="0.25" strokeWidth="2" />
          <path d="M14 8a6 6 0 0 0-6-6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
      ) : (
        <ArrowUp size={16} strokeWidth={2.4} />
      )}
    </button>
  );
}

function SeedButton({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  const fixed = value >= 0;
  return (
    <IconButton label={fixed ? `种子固定为 ${value}，点击改回随机` : '随机种子，点击固定一个种子（方便复现）'} active={fixed} onClick={() => onChange(fixed ? -1 : Math.floor(Math.random() * 2 ** 31))}>
      <Dices size={16} />
    </IconButton>
  );
}

type Updater = <T extends NodeType>(patch: Partial<NodeDataOf<T>>) => void;

const CUSTOM_SECONDS = -1;

/**
 * Duration dropdown with all presets plus a "自定义…" entry that switches to a number input.
 * The `<select aria-label="时长">` stays in place for presets and automated tests.
 */
export function SecondsPicker({
  value,
  onChange,
  ariaLabel = '时长',
  presets = SECOND_PRESETS,
}: {
  value: number;
  onChange: (seconds: number) => void;
  ariaLabel?: string;
  presets?: readonly number[];
}) {
  const current = clampSeconds(value);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(String(current));
  useEffect(() => {
    if (!editing) setDraft(String(current));
  }, [current, editing]);

  if (editing) {
    const commit = () => {
      const next = parseCustomSeconds(draft) ?? current;
      if (next !== current) onChange(next);
      setDraft(String(next));
      setEditing(false);
    };
    return (
      <span className="flex items-center gap-1">
        <input
          type="number"
          min={MIN_SECONDS}
          max={MAX_SECONDS}
          step={0.1}
          autoFocus
          value={draft}
          aria-label={`${ariaLabel}（自定义秒数）`}
          data-testid="custom-seconds-input"
          title={`可填 ${MIN_SECONDS}～${MAX_SECONDS} 秒，回车确认，Esc 取消`}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter') {
              e.preventDefault();
              commit();
            } else if (e.key === 'Escape') {
              e.preventDefault();
              setDraft(String(current));
              setEditing(false);
            }
          }}
          className="nodrag h-7 w-[68px] rounded-lg bg-ink-2 px-2 text-[12px] text-fg ring-1 ring-amber/40 focus:outline-none"
        />
        <span className="text-[11px] text-fg-3">秒</span>
      </span>
    );
  }

  const options: Array<{ value: number; label: string }> = Array.from(new Set<number>([...presets, current]))
    .sort((a, b) => a - b)
    .map((s) => ({ value: s, label: `${s} 秒` }));
  options.push({ value: CUSTOM_SECONDS, label: '自定义…' });
  return (
    <Select
      ariaLabel={ariaLabel}
      value={current}
      options={options}
      onChange={(v) => {
        if (v === CUSTOM_SECONDS) {
          setDraft(String(current));
          setEditing(true);
        } else {
          onChange(v);
        }
      }}
    />
  );
}

function ToolbarFor<T extends GenType>({ type, data, update }: { type: T; data: NodeDataOf<T> | undefined; update: Updater }) {
  if (!data) return null;
  switch (type) {
    case 'image.gen': {
      const d = data as NodeDataOf<'image.gen'>;
      return (
        <>
          <Select ariaLabel="画面比例" value={d.aspect} options={IMAGE_ASPECTS.map((v) => ({ value: v, label: v }))} onChange={(aspect) => update({ aspect })} />
          <Select ariaLabel="分辨率" value={d.megapixels} options={IMAGE_MP.map((v) => ({ value: v, label: IMAGE_MP_LABEL[v] }))} onChange={(megapixels) => update({ megapixels })} />
          <Select ariaLabel="生成数量" value={d.count} options={COUNT_OPTIONS} onChange={(count) => update({ count })} />
        </>
      );
    }
    case 'video.gen': {
      const d = data as NodeDataOf<'video.gen'>;
      return (
        <>
          <Select ariaLabel="画面比例" value={d.aspect} options={VIDEO_ASPECTS.map((v) => ({ value: v, label: v }))} onChange={(aspect) => update({ aspect })} />
          <Select ariaLabel="清晰度" value={d.mp} options={VIDEO_MP.map((v) => ({ value: v, label: `${v}MP` }))} onChange={(mp) => update({ mp })} />
          <SecondsPicker value={d.seconds} onChange={(seconds) => update({ seconds })} />
          <Select ariaLabel="生成数量" value={d.count} options={COUNT_OPTIONS} onChange={(count) => update({ count })} />
          <IconButton label={d.audio ? '带声音：点击改成无声' : '无声：点击改成带声音'} onClick={() => update({ audio: !d.audio })}>
            {d.audio ? <Volume2 size={16} /> : <VolumeX size={16} />}
          </IconButton>
        </>
      );
    }
    case 'swap': {
      const d = data as NodeDataOf<'swap'>;
      return (
        <>
          <Select ariaLabel="角色画风" value={d.charType} options={CHAR_TYPES.map((c) => ({ value: c.value, label: c.label }))} onChange={(charType) => update({ charType })} />
          <Select
            ariaLabel="原片人物处理"
            value={d.blur}
            options={[
              { value: 'full_body', label: '原片人物模糊全身' },
              { value: 'whole', label: '原片整幅画面都模糊' },
              { value: 'head_only', label: '原片只模糊头部' },
              { value: 'none', label: '原片不模糊' },
            ]}
            onChange={(blur) => update({ blur })}
          />
          <Select
            ariaLabel="处理范围"
            value={d.durationMode}
            options={[
              { value: 'preview_5s', label: '只做前 5 秒' },
              { value: 'full', label: '整段视频' },
            ]}
            onChange={(durationMode) => update({ durationMode })}
          />
        </>
      );
    }
    case 'upscale': {
      const d = data as NodeDataOf<'upscale'>;
      return (
        <>
          <Select ariaLabel="放大模型" value={d.upscaler} options={UPSCALERS.map((u) => ({ value: u.value, label: u.label.split('（')[0] }))} onChange={(upscaler) => update({ upscaler })} />
          <Select ariaLabel="放大倍数" value={d.scale} options={SCALE_OPTIONS} onChange={(scale) => update({ scale })} />
        </>
      );
    }
    case 'frame': {
      const d = data as NodeDataOf<'frame'>;
      return (
        <div className="flex items-center gap-0.5">
          {(
            [
              { value: 'first', label: '首帧' },
              { value: 'last', label: '尾帧' },
              { value: 'time', label: '指定秒' },
            ] as const
          ).map((p) => (
            <button key={p.value} type="button" onClick={() => update({ position: p.value })} className={cn('nodrag h-7 rounded-lg px-2.5 text-[12px]', d.position === p.value ? 'bg-ink-4 text-fg' : 'text-fg-2 hover:bg-ink-3')}>
              {p.label}
            </button>
          ))}
          {d.position === 'time' && (
            <input
              type="number"
              min={0}
              step={0.1}
              value={d.at}
              aria-label="第几秒"
              onChange={(e) => update({ at: Math.max(0, Number(e.target.value) || 0) })}
              className="nodrag h-7 w-16 rounded-lg bg-ink-2 px-2 text-[12px] text-fg focus:outline-none"
            />
          )}
        </div>
      );
    }
    case 'trim': {
      const d = data as NodeDataOf<'trim'>;
      const field = 'nodrag h-7 w-16 rounded-lg bg-ink-2 px-2 text-[12px] text-fg focus:outline-none';
      const pixels = (v: string) => Math.max(0, Math.round(Number(v) || 0));
      return (
        <>
          <span className="flex items-center gap-1 text-[12px] text-fg-3">
            <input type="number" min={0} step={0.1} value={d.start} aria-label="开始秒" onChange={(e) => update({ start: Math.max(0, Number(e.target.value) || 0) })} className={field} />
            秒 →
            <input type="number" min={0} step={0.1} value={d.end} aria-label="结束秒" title="填 0 表示一直到结尾" onChange={(e) => update({ end: Math.max(0, Number(e.target.value) || 0) })} className={field} />
            秒
          </span>
          <span className="flex items-center gap-1 text-[12px] text-fg-3" title="裁掉画面顶部和底部的横条（比如水印、字幕），声音不受影响；0 表示不裁">
            画面 上裁
            <input type="number" min={0} step={2} value={d.cropTop} aria-label="画面上方裁掉的像素" onChange={(e) => update({ cropTop: pixels(e.target.value) })} className={field} />
            下裁
            <input type="number" min={0} step={2} value={d.cropBottom} aria-label="画面下方裁掉的像素" onChange={(e) => update({ cropBottom: pixels(e.target.value) })} className={field} />
            像素
          </span>
        </>
      );
    }
    case 'decodeAV': return <span className="text-xs text-fg-3">按连线顺序 · 自动去重叠帧</span>;
    case 'latent':
    case 'continueAV': {
      const d = data as NodeDataOf<'latent' | 'continueAV'>;
      return <Select ariaLabel="每段总帧数" value={d.frames} options={[39,73,124,175].map(value => ({value,label: value+' 帧 · '+(value/24).toFixed(1)+' 秒'}))} onChange={frames => update({frames})} />;
    }
    case 'extend': {
      const d = data as NodeDataOf<'extend'>;
      return (
        <span className="flex items-center gap-1.5 text-[12px] text-fg-3">
          往后延长
          <Select ariaLabel="延长时长" value={d.frames} options={EXTEND_FRAMES} onChange={(frames) => update({ frames })} />
          {d.frames > 0 && <span>≈ {snappedSeconds(d.frames / 24).toFixed(1).replace(/\.0$/, '')} 秒</span>}
        </span>
      );
    }
    default:
      return <span className="text-[12px] text-fg-3">更多参数在右侧面板</span>;
  }
}

function ResultMedia({ media, count, onPreview }: { media: MediaRef; count: number; onPreview: () => void }) {
  const ratio = media.width && media.height ? `${media.width} / ${media.height}` : '16 / 9';
  return (
    <div className="tc-node-result-in group/r relative overflow-hidden rounded-lg bg-ink-2 ring-1 ring-line" style={{ aspectRatio: ratio, maxHeight: 300 }}>
      <MediaView media={media} className="!object-cover" onClick={onPreview} />
      {media.kind === 'video' && (
        <div className="pointer-events-none absolute inset-0 grid place-items-center">
          <span className="grid h-11 w-11 place-items-center rounded-full bg-black/55 text-white backdrop-blur-sm transition-transform group-hover/r:scale-105">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden>
              <path d="M5 3.2v9.6l8-4.8z" />
            </svg>
          </span>
        </div>
      )}
      {count > 1 && (
        <span className="absolute right-1.5 top-1.5 flex h-5 items-center gap-1 rounded bg-black/65 px-1.5 text-[11px] text-white">
          {media.kind === 'video' ? <Film size={11} /> : <ImageIcon size={11} />}
          {count}
        </span>
      )}
      {media.durationSec ? <span className="absolute bottom-1.5 right-1.5 rounded bg-black/65 px-1.5 text-[11px] leading-[18px] text-white">{media.durationSec < 1 ? '<1' : Math.round(media.durationSec)}s</span> : null}
    </div>
  );
}

function ShotsEditor({ shots, onChange }: { shots: ShotItem[]; onChange: (s: ShotItem[]) => void }) {
  const set = (i: number, patch: Partial<ShotItem>) => onChange(shots.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  return (
    <div className="mt-2 flex flex-col gap-1.5">
      {shots.map((s, i) => (
        <div key={s.id} className="nodrag flex items-start gap-2 rounded-lg bg-ink-2 p-2">
          <span className="mt-1.5 w-5 shrink-0 text-center text-[11px] text-fg-3">{i + 1}</span>
          <textarea
            value={s.prompt}
            rows={2}
            spellCheck={false}
            placeholder={`第 ${i + 1} 镜的画面和动作…`}
            onChange={(e) => set(i, { prompt: e.target.value })}
            onKeyDown={(e) => e.stopPropagation()}
            className="nowheel min-w-0 flex-1 resize-none bg-transparent text-[12px] leading-relaxed text-fg placeholder:text-fg-3 focus:outline-none"
          />
          <div className="flex shrink-0 flex-col items-end gap-1">
            <SecondsPicker ariaLabel="这一镜的时长" value={s.seconds} presets={[2.5, 3, 5, 6.58, 10]} onChange={(seconds) => set(i, { seconds })} />
            <div className="flex items-center gap-1">
              <button type="button" title={s.chain ? '和上一镜衔接' : '独立镜头'} onClick={() => set(i, { chain: !s.chain })} className={cn('rounded-md px-1.5 text-[11px]', s.chain ? 'bg-ink-4 text-fg' : 'text-fg-3 hover:text-fg-2')}>
                衔接
              </button>
              <button type="button" aria-label="删除这一镜" onClick={() => onChange(shots.filter((_, j) => j !== i))} className="rounded-md p-1 text-fg-3 hover:bg-ink-4 hover:text-danger">
                <X size={13} />
              </button>
            </div>
          </div>
        </div>
      ))}
      <Button size="xs" variant="ghost" icon={<Plus size={14} />} onClick={() => onChange([...shots, { id: `shot_${Math.random().toString(36).slice(2, 8)}`, prompt: '', seconds: 5, chain: true }])} className="self-start">
        加一镜
      </Button>
    </div>
  );
}
