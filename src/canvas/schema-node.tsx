import { Handle, Position, type NodeProps } from '@xyflow/react';
import { createContext, useContext, type CSSProperties } from 'react';
import { Icon } from '../ui/components/icon';
import type { SchemaFlowNode } from './flow-nodes';

const BOX = 'group flex size-full items-center border px-3 text-text';
// a selected node: accent border plus a 1px accent ring, as on the mockup
const SELECTED = 'border-accent shadow-[0_0_0_1px_var(--color-accent)]';
// `!`: the stylesheet of React Flow is not in a layer, so without it its 6px dot wins over these utilities
const HANDLE =
  'size-3! border-2! border-solid! border-node! bg-accent! opacity-0 transition-opacity ' +
  'group-hover:opacity-100 group-data-[selected=true]:opacity-100';

/**
 * A connection point on each side. Every one is a `source` and the sheet connects in loose mode,
 * so a line can start at any of them and end at any of them; the id is the side.
 */
const SIDES = [Position.Top, Position.Right, Position.Bottom, Position.Left];

/**
 * False draws the connection points out of sight (the picture of the sheet). They keep their place
 * and size, not `display: none`: the lines end at the points, and a point without a box would
 * pull them to the corner of the page.
 */
export const HandlesContext = createContext(true);
const HIDDEN: CSSProperties = { visibility: 'hidden' };

const join = (...classes: (string | false)[]) => classes.filter(Boolean).join(' ');

/** One node of the sheet: type icon on a tile in the type colour, name, type key in mono. */
export function SchemaNode({ id, data, selected }: NodeProps<SchemaFlowNode>) {
  const showHandles = useContext(HandlesContext);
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
          selected ? SELECTED : 'border-note-border',
          'rounded-sm bg-note-bg py-2.5 text-note-text',
        )}
      >
        <span className="line-clamp-4 text-caption wrap-anywhere">{data.name}</span>
      </div>
    );
  }

  // the gaps of a dashed border show what is under it: without `bg-clip-padding` that is the node's own
  // fill, almost the colour of the line, and the dashes cannot be told from a solid border
  const border = data.look === 'external' ? 'border-dashed bg-clip-padding' : 'border-solid';
  return (
    <div
      {...attributes}
      className={join(
        BOX,
        selected ? SELECTED : 'border-border',
        border,
        'gap-2.5 rounded-lg bg-node',
      )}
    >
      <span
        className="grid size-node-icon shrink-0 place-items-center rounded-md"
        style={{
          backgroundColor: `color-mix(in srgb, var(--color-${data.colorToken}) 15%, transparent)`,
          color: `var(--color-${data.colorToken})`,
        }}
      >
        <Icon name={data.icon} size="sm" />
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="truncate text-title">{data.name}</span>
        <span className="truncate font-mono text-key text-faint">{data.typeKey}</span>
      </span>
      {SIDES.map((side) => (
        <Handle
          key={side}
          id={side}
          type="source"
          position={side}
          className={HANDLE}
          style={showHandles ? undefined : HIDDEN}
        />
      ))}
    </div>
  );
}
