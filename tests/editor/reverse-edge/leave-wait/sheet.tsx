// The sheet of the open schema with the commands of its hook.
import { render } from '@testing-library/react';
import { useSyncExternalStore } from 'react';
import { EditorProvider } from '@/editor';
import {
  CommandsOf,
  type Commands,
  type SheetProps,
} from '@tests/editor/reverse-edge/leave-wait-commands';
import type { ProjectSession } from './session';

/** The sheet as the screen mounts it: one for every opening of a schema, gone with it. */
function Sheet({ model, onCommands }: SheetProps) {
  const { session } = useSyncExternalStore(model.subscribe, model.getSnapshot);

  if (session === null) {
    return null;
  }

  return (
    <EditorProvider key={session.key} store={session.store}>
      <CommandsOf model={model} onCommands={onCommands} />
    </EditorProvider>
  );
}

export function renderSheet(session: ProjectSession) {
  const box = {} as { commands: Commands };
  const keepCommands = (commands: Commands) => {
    box.commands = commands;
  };

  const view = render(<Sheet model={session} onCommands={keepCommands} />);

  return { box, view };
}
