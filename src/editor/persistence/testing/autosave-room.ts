import { expect, vi } from 'vitest';
import type { EditorStore } from '@/common/types/editor/store';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { createEditorStore } from '@/editor/core/store';
import { createPersistence } from '@/editor/persistence/persistence';
import { createBaseSchema } from '@/editor/persistence/test-support';

// The editor store has no contracts document loaded here: this part is never written
export function noContracts() {
  return Promise.resolve();
}

interface WriteCall {
  schema: SchemaFile;
  resolve(): void;
  reject(error: unknown): void;
}

export function saveStub() {
  const calls: WriteCall[] = [];
  let active = 0;
  let maxActive = 0;
  const save = vi.fn(
    (schema: SchemaFile) =>
      new Promise<void>((resolve, reject) => {
        active += 1;
        maxActive = Math.max(maxActive, active);

        calls.push({
          schema,
          resolve: () => {
            active -= 1;
            resolve();
          },
          reject: (error) => {
            active -= 1;
            reject(error);
          },
        });
      }),
  );

  return {
    save,
    calls,
    names: () => calls.map((call) => call.schema.name),
    maxActive: () => maxActive,
  };
}

export function setup(autosave = true) {
  const store = createEditorStore(createBaseSchema());
  const flag = { autosave };
  const stub = saveStub();
  const persistence = createPersistence({
    store,
    saveSchema: stub.save,
    saveContracts: noContracts,
    isAutosaveOn: () => flag.autosave,
  });

  return { store, flag, stub, persistence };
}

export function edit(store: EditorStore, name: string) {
  expect(store.getState().dispatch({ type: 'renameSchema', name })).toEqual({ ok: true });
}

/** Resolves a promise-returning call into a flag the test can read without awaiting. */
export function track(promise: Promise<void>) {
  const state = { done: false };

  void promise.then(() => {
    state.done = true;
  });

  return state;
}
