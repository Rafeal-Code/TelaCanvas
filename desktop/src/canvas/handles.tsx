// The two anchor kinds every node uses: a "+" to pull a wire out, a ring to land one.

import { Handle, Position } from '@xyflow/react';
import { Plus } from 'lucide-react';
import type { CSSProperties } from 'react';
import { cn } from '../lib/cn';

/** Output anchor on the node's right edge. Drag from it to pull a wire. */
export function OutHandle({ className, style }: { className?: string; style?: CSSProperties }) {
  return (
    <Handle type="source" position={Position.Right} id="out" className={cn('tc-handle-out', className)} style={style}>
      <Plus size={13} strokeWidth={2.4} />
    </Handle>
  );
}

/** Input anchor. `id` is the handle id ("in:first", "in:ref:2"...); place it with `style`. */
export function InHandle({ id, className, style, label, invalid }: { id: string; className?: string; style?: CSSProperties; label?: string; invalid?: boolean }) {
  return <Handle type="target" position={Position.Left} id={id} title={label} className={cn('tc-handle-in', className, invalid && 'validation-error')} style={style} />;
}
