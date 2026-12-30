import { useLayoutEffect } from 'react';
import type { ProjectSession } from '@/common/types/features/editor/session/project-session';
import { useReversalGate, useSessionCommands } from '@/features/editor/screen/use-session-commands';

export type Commands = ReturnType<typeof useSessionCommands>;

export interface SheetProps {
  model: ProjectSession;
  /** The commands of the open sheet as they are after every draw. */
  onCommands(commands: Commands): void;
}

export function CommandsOf({ model, onCommands }: SheetProps) {
  const { session, isBusy } = model.getSnapshot();

  if (session === null) {
    throw new Error('no schema is open');
  }

  const reversal = useReversalGate();
  const commands = useSessionCommands({
    session,
    isBusy,
    report: model.report,
    canvas: { screenToSheet: (point) => point },
    sheetRef: { current: null },
    measureCorner: () => (corner) => corner,
    reversal,
  });

  useLayoutEffect(() => onCommands(commands));

  return null;
}
