// Shown when a wire is dropped on empty canvas: pick what to attach to the other end.

import { ArrowRight, X } from 'lucide-react';
import { MENU_NODE_TYPES, NODE_META } from '../../core/node-types';
import type { PortType } from '../../core/node-types';
import { useShell } from '../state/shell';
import type { MenuItem } from '../state/shell';
import { addConnected, applyNextStep, stepsFor } from './nextSteps';
import { nodeIcon } from './NodeParts';
import { FloatingMenu } from './ContextMenu';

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

export function QuickAdd() {
  const qa = useShell((s) => s.quickAdd);
  const close = () => useShell.getState().set({ quickAdd: null });
  if (!qa) return null;
  const at = { x: qa.worldX, y: qa.worldY };
  const steps = stepsFor(qa.sourceType);
  const covered = new Set(steps.map((s) => s.type));
  const coveredPorts = new Set(steps.map((s) => `${s.type}:${s.port}`));

  const items: MenuItem[] = steps.map((step) => ({
    id: `step-${step.id}`,
    label: step.label,
    icon: <ArrowRight size={15} />,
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
      icon: <Icon size={15} />,
      separatorAbove: first,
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
      onClose={close}
      testId="quick-add"
      header={
        <div className="mb-1 flex items-center gap-2 px-2.5 py-1.5">
          <SourceIcon size={14} className="text-fg-3" />
          <span className="text-[12px] text-fg-3">接一个什么节点？</span>
          <button type="button" aria-label="取消" onClick={close} className="ml-auto grid h-6 w-6 place-items-center rounded-md text-fg-3 hover:bg-ink-4 hover:text-fg">
            <X size={14} />
          </button>
        </div>
      }
    />
  );
}
