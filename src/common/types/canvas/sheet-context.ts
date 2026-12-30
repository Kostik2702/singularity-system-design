import type { ReactNode } from 'react';
import type { EditorCommand, DispatchOptions } from '@/common/types/editor/editor-command';

/**
 * How the handles send a command: the sheet dispatches it and reports a rejection. `gesture` is of one
 * drag, `arrowBend` of an arrow press on a handle.
 */
export type WaypointCommandSender = (
  command: EditorCommand,
  options?: Pick<DispatchOptions, 'gesture' | 'arrowBend'>,
) => void;

export interface SheetContextProps {
  shouldShowHandles: boolean;
  sendWaypoints: WaypointCommandSender;
  labelLayer: number;
  children: ReactNode;
}
