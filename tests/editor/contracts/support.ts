import { expect } from 'vitest';
import type { EditorStore } from '@/common/types/editor/store';
import type { EditorCommand } from '@/common/types/editor/editor-command';
import { ModelError } from '@/model/ops/index';
import { readyDoc } from '@/editor/core/test-support';

/** Refused with the code, and nothing of the store moved: the state is the same object with the same content. */
export function expectRefused(store: EditorStore, command: EditorCommand, code: string) {
  const state = store.getState();
  const before = structuredClone(readyDoc(store));

  expect(dispatchCode(store, command)).toBe(code);
  expect(store.getState()).toBe(state);
  expect(readyDoc(store)).toEqual(before);
}

export function dispatchCode(store: EditorStore, command: EditorCommand): string {
  const result = store.getState().dispatch(command);

  if (result.ok) {
    return 'ok';
  }

  expect(result.error).toBeInstanceOf(ModelError);

  return (result.error as ModelError).code;
}
