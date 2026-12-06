import { Handle, Position, type NodeProps } from '@xyflow/react';
import { Icon } from '../ui/components/icon';
import type { SchemaFlowNode } from './flow-nodes';

const BOX = 'group flex size-full items-center rounded-md border px-3 text-text';
const SELECTED = 'outline-2 outline-offset-2 outline-accent';
// `!`: the stylesheet of React Flow is not in a layer, so without it its 6px dot wins over these utilities
const HANDLE =
  'size-3! border-2! border-solid! border-node! bg-accent! opacity-0 transition-opacity ' +
  'group-hover:opacity-100 group-data-[selected=true]:opacity-100';

/**
 * A connection point on each side. Every one is a `source` and the sheet connects in loose mode,
 * so a line can start at any of them and end at any of them; the id is the side.
 */
const SIDES = [Position.Top, Position.Right, Position.Bottom, Position.Left];

const join = (...classes: (string | false)[]) => classes.filter(Boolean).join(' ');

/** One node of the sheet: type icon on a tile in the type colour, name, type key in mono. */
export function SchemaNode({ id, data, selected }: NodeProps<SchemaFlowNode>) {
  const attributes = {
    'data-testid': 'canvas-node',
    'data-node-id': id,
    'data-node-type': data.typeKey,
    'data-selected': selected ? 'true' : 'false',
  };

  if (data.look === 'note') {
    return (
      <div
        {...attributes}
        className={join(
          BOX,
          selected && SELECTED,
          'border-note-border bg-note-bg py-2 text-note-text',
        )}
      >
        <span className="line-clamp-3 text-body wrap-anywhere">{data.name}</span>
      </div>
    );
  }

  const border = data.look === 'external' ? 'border-dashed' : 'border-solid';
  return (
    <div
      {...attributes}
      className={join(BOX, selected && SELECTED, border, 'gap-3 border-border bg-node')}
    >
      <span
        className="grid size-10 shrink-0 place-items-center rounded-sm text-on-accent"
        style={{ backgroundColor: `var(--color-${data.colorToken})` }}
      >
        <Icon name={data.icon} size="md" />
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="truncate text-title">{data.name}</span>
        <span className="truncate font-mono text-mono text-muted">{data.typeKey}</span>
      </span>
      {SIDES.map((side) => (
        <Handle key={side} id={side} type="source" position={side} className={HANDLE} />
      ))}
    </div>
  );
}
