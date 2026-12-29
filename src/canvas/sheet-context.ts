import { createContext, createElement, type ReactNode } from 'react';
import type { DispatchOptions, EditorCommand } from '../common/types/editor/editor-command';

/**
 * False draws the connection points out of sight (the picture of the sheet). They keep their place
 * and size, not `display: none`: the lines end at the points, and a point without a box would
 * pull them to the corner of the page.
 */
export const HandlesContext = createContext(true);

/**
 * How the handles send a command: the sheet dispatches it and reports a rejection. `gesture` is of one
 * drag, `arrowBend` of an arrow press on a handle.
 */
export type WaypointCommandSender = (
  command: EditorCommand,
  options?: Pick<DispatchOptions, 'gesture' | 'arrowBend'>,
) => void;

/** Set by the sheet; an edge drawn without it (outside a sheet) has no handles and no double-click to add one. */
export const WaypointCommandContext = createContext<WaypointCommandSender | null>(null);

/**
 * The z-index of the layer of names (`labelLayer`), which the sheet works out from the selection. It
 * goes to the names through the context, past the edges: a name is the only one to read it, so when
 * the layer moves only the names are drawn again, not the edges that carry them.
 */
export const LabelLayerContext = createContext(0);

export interface SheetContextProps {
  handles: boolean;
  sendWaypoints: WaypointCommandSender;
  labelLayer: number;
  children: ReactNode;
}

/**
 * The three contexts of the sheet, set together. They stay three: one object holding all of them would
 * be new whenever the layer moves, and the edges, which read the other two, would be drawn again.
 */
export function SheetContextProvider({
  handles,
  sendWaypoints,
  labelLayer,
  children,
}: SheetContextProps) {
  return createElement(
    HandlesContext,
    { value: handles },
    createElement(
      WaypointCommandContext,
      { value: sendWaypoints },
      createElement(LabelLayerContext, { value: labelLayer }, children),
    ),
  );
}
