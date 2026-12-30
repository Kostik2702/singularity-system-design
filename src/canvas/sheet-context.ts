import { createContext, createElement } from 'react';
import type { WaypointCommandSender, SheetContextProps } from '@/common/types/canvas/sheet-context';

/**
 * False hides the connection points (the picture of the sheet) but keeps their size, not `display: none`:
 * a line ends at its point, and a point without a box would pull it to the corner of the page.
 */
export const HandlesContext = createContext(true);

/** Without it (outside a sheet) an edge has no handles and no double click to add a bend. */
export const WaypointCommandContext = createContext<WaypointCommandSender | null>(null);

/** Passed to the names past the edges: when the layer moves, only the names are drawn again. */
export const LabelLayerContext = createContext(0);

/**
 * The three contexts stay three: one object of them all would be new whenever the layer moves, and the edges,
 * which read the other two, would be drawn again.
 */
export function SheetContextProvider({
  shouldShowHandles,
  sendWaypoints,
  labelLayer,
  children,
}: SheetContextProps) {
  return createElement(
    HandlesContext,
    { value: shouldShowHandles },
    createElement(
      WaypointCommandContext,
      { value: sendWaypoints },
      createElement(LabelLayerContext, { value: labelLayer }, children),
    ),
  );
}
