import { Handle, Position, useConnection, type NodeProps } from '@xyflow/react';
import { useContext, type CSSProperties } from 'react';
import type { SchemaFlowNode } from '@/common/types/canvas/flow-nodes';
import { NODE_LOOK } from '@/common/constants/canvas/node-look';
import { TypeTile } from '@/ui/components/type-tile';
import { isConnectTarget } from './connect';
import { HandlesContext } from './sheet-context';

// the keyboard-focus ring sits on the `.react-flow__node` wrapper (React Flow removes its outline), so the box
// answers to the wrapper's :focus-visible; an outline stays apart from the selection's box-shadow, both can show.
// Every class carries the variant: a node never has a plain `outline*` class (see canvas.test.tsx).
// Written out in full: Tailwind finds classes in the source text, it does not run string templates.
// `\_` (so String.raw): a bare underscore in an arbitrary variant turns into a space.
const FOCUS_RING = String.raw`in-[.react-flow\_\_node:focus-visible]:outline-2 in-[.react-flow\_\_node:focus-visible]:outline-accent in-[.react-flow\_\_node:focus-visible]:outline-offset-2`;
// High contrast (Windows) drops the fills that show the state, so the states here are system colours, not the
// variables of the theme. The focus colour is for every node: the ring is on the box, the focus on the wrapper.
const BOX = `group flex size-full items-center border px-3 text-text forced-colors:outline-[Highlight]! ${FOCUS_RING}`;
// a selected node: accent border plus a 1px accent ring, as on the mockup
// Without `forced-color-adjust: none` the text gets a window-coloured backplate. With it the children keep the
// colours of the theme: the type tile (first child, inline style) and the ring of the shadow are overridden.
const SELECTED =
  'border-accent shadow-[0_0_0_1px_var(--color-accent)] forced-colors:forced-color-adjust-none forced-colors:bg-[Highlight] forced-colors:text-[HighlightText] forced-colors:border-[Highlight] forced-colors:shadow-none forced-colors:*:first:text-[HighlightText]! forced-colors:*:first:bg-transparent!';
// a node a connection being dragged may end at: the border of a selected node and a light fill of the accent
// High contrast: a 4px frame in `::before`, under the connection points; no `relative` on the box, or the
// points would be placed from inside its border.
const CONNECT_TARGET =
  'border-accent bg-[color-mix(in_srgb,var(--color-accent)_14%,var(--color-node))] forced-colors:before:absolute forced-colors:before:inset-0 forced-colors:before:rounded-[inherit] forced-colors:before:border-4 forced-colors:before:border-[Highlight] forced-colors:before:pointer-events-none';
// High contrast: system colours on every node, or the variables of the theme decide how a point looks there.
// `!`: the stylesheet of React Flow is not in a layer, so without it its 6px dot wins over these utilities
const HANDLE =
  'size-3! border-2! border-solid! border-node! bg-accent! opacity-0 transition-opacity ' +
  'group-hover:opacity-100 group-data-[selected=true]:opacity-100 ' +
  'forced-colors:bg-[Canvas]! forced-colors:border-[CanvasText]!';

/**
 * A connection point on each side. Every one is a `source` and the sheet connects in loose mode,
 * so a line can start at any of them and end at any of them; the id is the side.
 */
const SIDES = [Position.Top, Position.Right, Position.Bottom, Position.Left];

const HIDDEN: CSSProperties = { visibility: 'hidden' };

function join(...classes: (string | false)[]) {
  return classes.filter(Boolean).join(' ');
}

/** The border says the state of the node: selected wins over the end a dragged connection may take. */
function borderColour(selected: boolean | undefined, target: boolean): string {
  if (selected) {
    return SELECTED;
  }

  return target ? CONNECT_TARGET : 'border-border';
}

/** One node of the sheet: type icon on a tile in the type colour, name, type key in mono. */
export function SchemaNode({
  id,
  data,
  selected,
  positionAbsoluteX,
  positionAbsoluteY,
}: NodeProps<SchemaFlowNode>) {
  const showHandles = useContext(HandlesContext);
  const target = useConnection(
    (connection) =>
      connection.inProgress &&
      isConnectTarget(
        { id, typeKey: data.typeKey, position: { x: positionAbsoluteX, y: positionAbsoluteY } },
        { fromId: connection.fromNode.id, toId: connection.toNode?.id ?? null, to: connection.to },
      ),
  );
  const attributes = {
    // first, so that the attributes keep their order in the markup; React writes none for `undefined`
    'data-connect-target': target ? 'true' : undefined,
    'data-testid': 'canvas-node',
    'data-node-id': id,
    'data-node-type': data.typeKey,
    'data-selected': selected ? 'true' : 'false',
  };

  if (data.look === NODE_LOOK.note) {
    return (
      <div
        {...attributes}
        title={data.name}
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
  const border =
    data.look === NODE_LOOK.external ? 'border-dashed bg-clip-padding' : 'border-solid';

  return (
    <div
      {...attributes}
      title={data.name}
      className={join(
        BOX,
        borderColour(selected, target),
        border,
        'gap-2.5 rounded-lg',
        !target && 'bg-node',
      )}
    >
      <TypeTile colorToken={data.colorToken} icon={data.icon} size="sm" />
      <span className="flex min-w-0 flex-col">
        <span data-testid="canvas-node-name" className="line-clamp-2 text-title wrap-anywhere">
          {data.name}
        </span>
        <span className="truncate font-mono text-key text-faint forced-colors:group-data-[selected=true]:text-[HighlightText]">
          {data.typeKey}
        </span>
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
