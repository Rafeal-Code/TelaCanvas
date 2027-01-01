// Shown when a wire is dropped on empty canvas: pick what to attach to the dragged end.
// Pulled from a node's output, the picker offers what to do next with it; pulled from an input
// ring, it offers what could feed that input.

import { ArrowRight, Film, Image as ImageIcon, X } from 'lucide-react';
import type { ReactNode } from 'react';
import { MENU_NODE_TYPES, NODE_META, portById, typesCompatible } from '../../core/node-types';
import type { PortType } from '../../core/node-types';
import { fileName } from '../../core/media';
import { useShell } from '../state/shell';
import type { MenuItem, QuickAddState } from '../state/shell';
import { addConnected, addFeeding, applyNextStep, nodeWidthGuess, stepsFor } from './nextSteps';
import { nodeIcon } from './NodeParts';
import { FloatingMenu } from './ContextMenu';
import { pickMedia } from './SimpleNodes';

function firstInputPort(type: (typeof MENU_NODE_TYPES)[number], output: PortType): string | null {
  const ports = NODE_META[type].ports.filter((p) => p.dir === 'in');
  const byType = ports.find((p) => p.type === output);
  if (byType) return byType.id;
  if (output !== 'text') {
    const media = ports.find((p) => p.type === 'media');
    if (media) return media.id;
  }
  return null;
}

function Header({ icon, text, onClose }: { icon: ReactNode; text: string; onClose: () => void }) {
  return (
    <div className="mb-1 flex items-center gap-2 px-2.5 py-1.5">
      {icon}
      <span className="text-[12px] text-fg-3">{text}</span>
      <button type="button" aria-label="取消" onClick={onClose} className="ml-auto grid h-6 w-6 place-items-center rounded-md text-fg-3 hover:bg-ink-4 hover:text-fg">
        <X size={14} />
      </button>
    </div>
  );
}

export function QuickAdd() {
  const qa = useShell((s) => s.quickAdd);
  const close = () => useShell.getState().set({ quickAdd: null });
  if (!qa) return null;
  return qa.dir === 'out' ? <QuickAddAfter qa={qa} onClose={close} /> : <QuickAddBefore qa={qa} onClose={close} />;
}

/** The wire was pulled from a node's output: what should come after it? */
function QuickAddAfter({ qa, onClose }: { qa: Extract<QuickAddState, { dir: 'out' }>; onClose: () => void }) {
  const at = { x: qa.worldX, y: qa.worldY };
  const steps = stepsFor(qa.sourceType);
  const covered = new Set(steps.map((s) => s.type));
  const coveredPorts = new Set(steps.map((s) => `${s.type}:${s.port}`));

  const items: MenuItem[] = steps.map((step) => ({
    id: `step-${step.id}`,
    label: step.label,
    icon: <ArrowRight size={15} />,
    group: '快捷衔接',
    keywords: 'next step quick',
    onSelect: () => applyNextStep(qa.sourceId, step, at),
  }));

  let first = true;
  for (const type of MENU_NODE_TYPES) {
    const port = firstInputPort(type, qa.outputType);
    if (!port || (covered.has(type) && coveredPorts.has(`${type}:${port}`))) continue;
    const Icon = nodeIcon(type);
    items.push({
      id: `node-${type}`,
      label: `新建「${NODE_META[type].label}」并连上`,
      icon: (
        <span className="flex items-center justify-center" style={{ color: NODE_META[type].accent }}>
          <Icon size={15} />
        </span>
      ),
      separatorAbove: first,
      group: '新建并连上',
      keywords: `${type} ${NODE_META[type].label}`,
      onSelect: () => addConnected(qa.sourceId, type, port, at),
    });
    first = false;
  }

  const SourceIcon = nodeIcon(qa.sourceType);
  return (
    <FloatingMenu
      x={qa.x}
      y={qa.y}
      items={items}
      onClose={onClose}
      testId="quick-add"
      searchable
      header={<Header onClose={onClose} icon={<SourceIcon size={14} className="text-fg-3" />} text="接着做什么？" />}
    />
  );
}

/** The wire was pulled from an input ring: what should feed it? */
function QuickAddBefore({ qa, onClose }: { qa: Extract<QuickAddState, { dir: 'in' }>; onClose: () => void }) {
  const port = portById(qa.targetType, qa.portId);
  // The new node sits to the left of the drop, its output side at the drop.
  const place = (type: (typeof MENU_NODE_TYPES)[number]) => ({ x: qa.worldX - nodeWidthGuess(type) - 40, y: qa.worldY - 150 });
  const feed = async (kind: 'image' | 'video') => {
    onClose();
    const items = await pickMedia([kind]);
    if (!items[0]) return;
    addFeeding(qa.targetId, qa.portId, qa.handleId, kind, place(kind), { source: items[0], title: fileName(items[0].path).replace(/\.[a-z]+$/i, '') } as never);
  };

  const items: MenuItem[] = [];
  if (port && (port.type === 'image' || port.type === 'media')) {
    items.push({ id: 'upload-image', label: '上传图片并连上', icon: <ImageIcon size={15} />, onSelect: () => void feed('image') });
  }
  if (port && (port.type === 'video' || port.type === 'media')) {
    items.push({ id: 'upload-video', label: '上传视频并连上', icon: <Film size={15} />, onSelect: () => void feed('video') });
  }
  let first = items.length === 0;
  for (const type of MENU_NODE_TYPES) {
    if (!port || !typesCompatible(type, qa.targetType, qa.portId)) continue;
    const Icon = nodeIcon(type);
    items.push({
      id: `node-${type}`,
      label: `新建「${NODE_META[type].label}」并连上`,
      icon: (
        <span className="flex items-center justify-center" style={{ color: NODE_META[type].accent }}>
          <Icon size={15} />
        </span>
      ),
      separatorAbove: first,
      group: '可接入的节点',
      keywords: `${type} ${NODE_META[type].label}`,
      onSelect: () => {
        onClose();
        addFeeding(qa.targetId, qa.portId, qa.handleId, type, place(type));
      },
    });
    first = false;
  }

  const TargetIcon = nodeIcon(qa.targetType);
  return (
    <FloatingMenu
      x={qa.x}
      y={qa.y}
      items={items}
      onClose={onClose}
      testId="quick-add"
      searchable
      header={<Header onClose={onClose} icon={<TargetIcon size={14} className="text-fg-3" />} text={port ? `接一个什么节点进来当「${port.label}」？` : '接一个什么节点进来？'} />}
    />
  );
}
