import { describe, expect, it, vi } from 'vitest';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { blankSchema } from '@/model/fixtures';
import { createEditorStore } from '@/editor/core/store';
import { createPersistence } from './persistence';

function noContracts() {
  return Promise.resolve();
}

/** `saveAll`: what a caller does before it drops the schema — flush, then save what is still unsaved. */

function setup(autosave: boolean, save?: (schema: SchemaFile) => Promise<unknown>) {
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

  return { store, p: persistence, write, written, edit };
}

describe('saveAll', () => {
  it('nothing unsaved: true, and nothing is written', async () => {
    const { p, write } = setup(false);

    expect(await p.saveAll()).toBe(true);
    expect(write).not.toHaveBeenCalled();
    p.dispose();
  });

  it('autosave off: writes the unsaved schema, which flush alone would leave', async () => {
    const { p, written, edit } = setup(false);

    edit('v1');
    await p.flush();
    expect(p.hasUnsavedChanges()).toBe(true);

    expect(await p.saveAll()).toBe(true);
    expect(written).toEqual(['v1']);
    expect(p.hasUnsavedChanges()).toBe(false);
    expect(p.status).toBe('saved');
    p.dispose();
  });

  it('autosave on, the quiet period not over: one write, of the latest state', async () => {
    const { p, written, edit } = setup(true);

    edit('v1');
    edit('v2');

    expect(await p.saveAll()).toBe(true);
    expect(written).toEqual(['v2']);
    p.dispose();
  });

  it('an edit made while the write runs is written too', async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { p, written, edit } = setup(true, () => held);

    edit('v1');
    const saving = p.saveAll();

    await Promise.resolve();
    edit('v2');
    release();

    expect(await saving).toBe(true);
    expect(written).toEqual(['v1', 'v2']);
    p.dispose();
  });

  it('a failed write: false, the error stays, the schema stays unsaved', async () => {
    const { p, edit } = setup(false, () => Promise.reject(new Error('disk gone')));

    edit('v1');

    expect(await p.saveAll()).toBe(false);
    expect(p.hasUnsavedChanges()).toBe(true);
    expect(p.lastError?.message).toBe('disk gone');
    expect(p.status).toBe('error');
    p.dispose();
  });

  it('autosave on and the write fails: the repeat by save() is made, then false', async () => {
    const { p, write, edit } = setup(true, () => Promise.reject(new Error('disk gone')));

    edit('v1');

    expect(await p.saveAll()).toBe(false);
    // flush writes once and stops at the failure; save() tries once more
    expect(write).toHaveBeenCalledTimes(2);
    p.dispose();
  });

  it('after a failure the next call writes again and returns true', async () => {
    let fail = true;
    const { p, written, edit } = setup(false, () =>
      fail ? Promise.reject(new Error('disk gone')) : Promise.resolve(),
    );

    edit('v1');
    expect(await p.saveAll()).toBe(false);

    fail = false;
    expect(await p.saveAll()).toBe(true);
    expect(written).toEqual(['v1', 'v1']);
    expect(p.lastError).toBeNull();
    p.dispose();
  });
});
