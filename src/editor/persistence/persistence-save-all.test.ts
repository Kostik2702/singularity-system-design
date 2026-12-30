import { describe, expect, it, vi } from 'vitest';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { blankSchema } from '@/model/fixtures';
import { createEditorStore } from '@/editor/core/store';
import { createPersistence } from './persistence';

function noContracts() {
  return Promise.resolve();
}

interface SetupOptions {
  isAutosaveOn: boolean;
  save?: (schema: SchemaFile) => Promise<unknown>;
}

/** `saveAll`: what a caller does before it drops the schema — flush, then save what is still unsaved. */

function setup({ isAutosaveOn: autosave, save }: SetupOptions) {
  const store = createEditorStore(blankSchema({ name: 'v0' }));
  const written: string[] = [];
  const write = vi.fn(async (schema: SchemaFile) => {
    written.push(schema.name);
    await save?.(schema);
  });
  const persistence = createPersistence({
    store,
    saveSchema: write,
    saveContracts: noContracts,
    isAutosaveOn: () => autosave,
  });
  const edit = (name: string) => store.getState().dispatch({ type: 'renameSchema', name });

  return { store, persistence, write, written, edit };
}

describe('saveAll', () => {
  it('nothing unsaved: true, and nothing is written', async () => {
    const { persistence, write } = setup({ isAutosaveOn: false });

    expect(await persistence.saveAll()).toBe(true);
    expect(write).not.toHaveBeenCalled();
    persistence.dispose();
  });

  it('autosave off: writes the unsaved schema, which flush alone would leave', async () => {
    const { persistence, written, edit } = setup({ isAutosaveOn: false });

    edit('v1');
    await persistence.flush();
    expect(persistence.hasUnsavedChanges()).toBe(true);

    expect(await persistence.saveAll()).toBe(true);
    expect(written).toEqual(['v1']);
    expect(persistence.hasUnsavedChanges()).toBe(false);
    expect(persistence.status).toBe('saved');
    persistence.dispose();
  });

  it('autosave on, the quiet period not over: one write, of the latest state', async () => {
    const { persistence, written, edit } = setup({ isAutosaveOn: true });

    edit('v1');
    edit('v2');

    expect(await persistence.saveAll()).toBe(true);
    expect(written).toEqual(['v2']);
    persistence.dispose();
  });

  it('an edit made while the write runs is written too', async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { persistence, written, edit } = setup({ isAutosaveOn: true, save: () => held });

    edit('v1');
    const saving = persistence.saveAll();

    await Promise.resolve();
    edit('v2');
    release();

    expect(await saving).toBe(true);
    expect(written).toEqual(['v1', 'v2']);
    persistence.dispose();
  });

  it('a failed write: false, the error stays, the schema stays unsaved', async () => {
    const { persistence, edit } = setup({
      isAutosaveOn: false,
      save: () => Promise.reject(new Error('disk gone')),
    });

    edit('v1');

    expect(await persistence.saveAll()).toBe(false);
    expect(persistence.hasUnsavedChanges()).toBe(true);
    expect(persistence.lastError?.message).toBe('disk gone');
    expect(persistence.status).toBe('error');
    persistence.dispose();
  });

  it('autosave on and the write fails: the repeat by save() is made, then false', async () => {
    const { persistence, write, edit } = setup({
      isAutosaveOn: true,
      save: () => Promise.reject(new Error('disk gone')),
    });

    edit('v1');

    expect(await persistence.saveAll()).toBe(false);
    // `flush` writes once and stops at the failure; `save()` tries once more
    expect(write).toHaveBeenCalledTimes(2);
    persistence.dispose();
  });

  it('after a failure the next call writes again and returns true', async () => {
    let shouldFail = true;
    const { persistence, written, edit } = setup({
      isAutosaveOn: false,
      save: () => (shouldFail ? Promise.reject(new Error('disk gone')) : Promise.resolve()),
    });

    edit('v1');
    expect(await persistence.saveAll()).toBe(false);

    shouldFail = false;
    expect(await persistence.saveAll()).toBe(true);
    expect(written).toEqual(['v1', 'v1']);
    expect(persistence.lastError).toBeNull();
    persistence.dispose();
  });
});
