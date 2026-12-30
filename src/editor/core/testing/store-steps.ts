import { expect } from 'vitest';
import type { EditorStore } from '@/common/types/editor/store';
import type { EditorCommand } from '@/common/types/editor/editor-command';
import { abcSchema } from '@/model/fixtures';
import { createEditorStore } from '@/editor/core/store';
import { createClock } from '@/editor/core/test-support';

export const base = abcSchema;

export function setup() {
  const clock = createClock();
  const store = createEditorStore(base(), { now: clock.now });

  return { store, clock };
}

export function rename(name: string): EditorCommand {
  return { type: 'renameSchema', name };
}

export function nodeName(id: string, name: string): EditorCommand {
  return {
    type: 'updateNode',
    id,
    patch: { name },
  };
}

export function addServiceNode(id: string): EditorCommand {
  return {
    type: 'addNode',
    args: { id, type: 'service', name: id.toUpperCase(), position: { x: 0, y: 0 } },
  };
}

export function run(store: EditorStore, command: EditorCommand) {
  const result = store.getState().dispatch(command);

  expect(result).toEqual({ ok: true });
}

export function undo(store: EditorStore) {
  store.getState().undo();
}

export function redo(store: EditorStore) {
  store.getState().redo();
}
