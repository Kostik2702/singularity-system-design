import { SCHEMA_COMMAND } from '../../../../common/constants/editor/schema-command';
import type { SheetRect } from '../../../../common/types/canvas/geometry';
import type { Point } from '../../../../common/types/canvas/point';
import type {
  AddNodeContext,
  SessionCommandsInput,
} from '../../../../common/types/features/editor/session-commands';
import { addNodeCommand } from '../add-node';

function middleOf(rect: DOMRect | undefined): Point {
  return {
    x: (rect?.left ?? 0) + (rect?.width ?? 0) / 2,
    y: (rect?.top ?? 0) + (rect?.height ?? 0) / 2,
  };
}

function sheetRectOf(canvas: SessionCommandsInput['canvas'], rect: DOMRect | undefined): SheetRect {
  const topLeft = canvas.screenToSheet({ x: rect?.left ?? 0, y: rect?.top ?? 0 });
  const bottomRight = canvas.screenToSheet({ x: rect?.right ?? 0, y: rect?.bottom ?? 0 });

  return { left: topLeft.x, top: topLeft.y, right: bottomRight.x, bottom: bottomRight.y };
}

/** Adds a node centred on the point of the screen `at`; without it, in the middle of the visible part of the sheet. */
export function addNodeAt(context: AddNodeContext, type: string, at?: Point) {
  const { busy, sheetRef, canvas, measureCorner, store, send } = context;

  // the palette is not under the `inert` of the sheet: nothing is added while the screen is busy
  if (busy) {
    return;
  }

  const rect = sheetRef.current?.getBoundingClientRect();
  const center = canvas.screenToSheet(at ?? middleOf(rect));
  const shown = sheetRectOf(canvas, rect);
  // a given point is kept as it is: no rows of the view, as at a drop on the open sheet
  const view = rect === undefined || at !== undefined ? undefined : shown;
  const command = addNodeCommand(store.getState().schema, center, type, measureCorner(), view);

  if (command !== null && send(command) && command.type === SCHEMA_COMMAND.addNode) {
    store.getState().select({ nodes: [command.args.id], edges: [] });
  }
}
