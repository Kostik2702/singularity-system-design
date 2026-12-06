import type { NodeProps } from '@xyflow/react';
import { Icon } from '../ui/components/icon';
import type { SchemaFlowNode } from './flow-nodes';

const BOX = 'flex size-full items-center rounded-md border px-3 text-text';
const SELECTED = 'outline-2 outline-offset-2 outline-accent';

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
    </div>
  );
}
