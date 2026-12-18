import { describe, expect, it, vi } from 'vitest';
import { blankSchema } from '../../model/fixtures';
import { createEditorStore } from '../core/store';
import { fromSchemaOnlyStore, schemaOnlyParts } from './schema-only-store';

describe('a schema-only store seen as a store with two parts', () => {
  it('reads the dirty flag as schemaDirty and has no contracts part', () => {
    const store = createEditorStore(blankSchema({ name: 'v0' }));
    const adapted = fromSchemaOnlyStore(store);
    expect(adapted.getState().schemaDirty).toBe(false);
    expect(adapted.getState().contracts).toEqual({ kind: 'unloaded' });
    expect(adapted.getState().contractsDirty).toBe(false);
    store.getState().dispatch({ type: 'renameSchema', name: 'v1' });
    expect(adapted.getState().schemaDirty).toBe(true);
  });

  it('the revision follows the reference: same schema, same revision; an edit or an undo, another', () => {
    const store = createEditorStore(blankSchema({ name: 'v0' }));
    const adapted = fromSchemaOnlyStore(store);
    const before = adapted.getState().schemaRev;
    expect(adapted.getState().schemaRev).toBe(before);
    store.getState().dispatch({ type: 'renameSchema', name: 'v1' });
    const edited = adapted.getState().schemaRev;
    expect(edited).not.toBe(before);
    store.getState().undo();
    expect(adapted.getState().schemaRev).not.toBe(edited);
  });

  it('markSaved of a part marks the schema saved; subscribers get adapted states', () => {
    const store = createEditorStore(blankSchema({ name: 'v0' }));
    const adapted = fromSchemaOnlyStore(store);
    const listener = vi.fn();
    const unsubscribe = adapted.subscribe(listener);
    store.getState().dispatch({ type: 'renameSchema', name: 'v1' });
    expect(listener).toHaveBeenCalledTimes(1);
    const [state, prev] = listener.mock.calls[0]!;
    expect(state.schemaDirty).toBe(true);
    expect(prev.schemaDirty).toBe(false);
    expect(state.schemaRev).not.toBe(prev.schemaRev);
    adapted.getState().markSaved('schema');
    expect(store.getState().isDirty).toBe(false);
    const heard = listener.mock.calls.length;
    unsubscribe();
    store.getState().dispatch({ type: 'renameSchema', name: 'v2' });
    expect(listener).toHaveBeenCalledTimes(heard);
  });

  it('the contracts writer of a schema-only setup resolves and is never needed', async () => {
    const store = createEditorStore(blankSchema({ name: 'v0' }));
    const parts = schemaOnlyParts({ store, save: () => Promise.resolve() });
    await expect(parts.saveContracts()).resolves.toBeUndefined();
  });
});
