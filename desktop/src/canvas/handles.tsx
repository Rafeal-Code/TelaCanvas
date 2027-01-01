// The two anchor kinds every node uses: a "+" to pull a wire out, a ring to land one.

import { Handle, Position } from '@xyflow/react';
import { Plus } from 'lucide-react';
import type { CSSProperties } from 'react';
import { cn } from '../lib/cn';
import type { PortType } from '../../core/node-types';
import { portById } from '../../core/node-types';
import type { NodeType } from '../../core/graph';

/** CSS colour variable for a port data type (keeps wires and their rings in sync). */
export function wireColorVar(tone: PortType): string {
  switch (tone) {
    case 'text':
      return 'var(--color-wire-text)';
    case 'image':
      return 'var(--color-wire-image)';
    case 'video':
      return 'var(--color-wire-video)';
    case 'audio':
      return 'var(--color-wire-audio)';
    default:
      return 'var(--color-wire-media)';
  }
}

export function portToneOf(nodeType: NodeType, portId: string): PortType {
  return portById(nodeType, portId)?.type ?? 'media';
}

/** Output anchor on the node's right edge. Drag from it to pull a wire. */
export function OutHandle({ className, style }: { className?: string; style?: CSSProperties }) {
  return (
    <Handle type="source" position={Position.Right} id="out" className={cn('tc-handle-out', className)} style={style}>
      <Plus size={13} strokeWidth={2.4} />
    </Handle>
  );
}

/** Input anchor. `id` is the handle id ("in:first", "in:ref:2"...); place it with `style`. */
export function InHandle({ id, className, style, label, invalid, tone = 'media', compat }: { id: string; className?: string; style?: CSSProperties; label?: string; invalid?: boolean; tone?: PortType; compat?: boolean }) {
  return (
    <Handle
      type="target"
      position={Position.Left}
      id={id}
      aria-label={label}
      data-tone={tone}
      data-label={label}
      className={cn('tc-handle-in', className, invalid && 'validation-error', compat && 'tc-compat')}
      style={style}
    />
  );
}
