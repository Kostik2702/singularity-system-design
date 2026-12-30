import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { advanceTime } from '@/storage/testing/tasks';
import { AUTOSAVE_DELAY_MS } from './persistence';
import { createWriter } from './writer';
import { partsStore, saves, setup } from './testing/parts-store';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('a document that is not ready is never written', () => {
  it.each(['unloaded', 'loading', 'blocked'] as const)(
    'phase %s with a dirty flag: no saveContracts from autosave, save, flush, saveAll, close',
    async (kind) => {
      const { set, mocks, persistence } = setup({ isAutosaveOn: true, phase: kind });

      set({ hasUnsavedContracts: true, contractsRevision: 1 });
      await advanceTime(10 * AUTOSAVE_DELAY_MS);
      await persistence.save();
      await persistence.flush();
      expect(await persistence.saveAll()).toBe(true);
      expect((await persistence.close()).ok).toBe(true);
      expect(mocks.saveContracts).not.toHaveBeenCalled();
      expect(mocks.saveSchema).not.toHaveBeenCalled();
      expect(persistence.hasUnsavedChanges()).toBe(false);
      expect(persistence.hasSettledContracts()).toBe(true);
    },
  );

  it('the schema is still written when the contracts are not ready', async () => {
    const { editSchema, set, mocks } = setup({ isAutosaveOn: true, phase: 'loading' });

    set({ hasUnsavedContracts: true });
    editSchema();
    await advanceTime(AUTOSAVE_DELAY_MS);
    expect(mocks.log).toEqual(['schema']);
    mocks.finish();
    await advanceTime(0);
    expect(mocks.log).toEqual(['schema']);
  });

  it('the phase leaves ready during the schema write: the contracts of the cycle are skipped', async () => {
    const { editSchema, editContracts, setPhase, mocks, persistence } = setup();

    editSchema();
    editContracts();
    await advanceTime(AUTOSAVE_DELAY_MS);
    setPhase('blocked');
    mocks.finish();
    await advanceTime(0);
    expect(mocks.log).toEqual(['schema']);
    expect(persistence.status).toBe('saved');
  });

  it('the phase leaves ready during the contracts write: not marked saved, not stale', async () => {
    const { editContracts, setPhase, marked, mocks, persistence } = setup();

    editContracts();
    await advanceTime(AUTOSAVE_DELAY_MS);
    setPhase('unloaded');
    mocks.finish();
    await advanceTime(0);
    expect(marked).toEqual([]);
    expect(persistence.hasUnsavedChanges()).toBe(false);
    await advanceTime(10 * AUTOSAVE_DELAY_MS);
    expect(mocks.log).toEqual(['contracts']);
  });
});

describe('contractsSettled', () => {
  it('is true on a clean start, false while dirty, false while writing, true after a successful write', async () => {
    const { editContracts, mocks, persistence } = setup();

    expect(persistence.hasSettledContracts()).toBe(true);
    editContracts();
    expect(persistence.hasSettledContracts()).toBe(false);
    await advanceTime(AUTOSAVE_DELAY_MS);
    expect(persistence.status).toBe('saving');
    expect(persistence.hasSettledContracts()).toBe(false);
    mocks.finish();
    await advanceTime(0);
    expect(persistence.hasSettledContracts()).toBe(true);
  });

  it('stays false while the contracts are written even when the store looks clean (an undo to the saved state)', async () => {
    const { editContracts, set, mocks, persistence } = setup();

    editContracts();
    await advanceTime(AUTOSAVE_DELAY_MS);
    set({ hasUnsavedContracts: false, contractsRevision: 0 });
    expect(persistence.hasSettledContracts()).toBe(false);
    mocks.finish();
    await advanceTime(0);
    // The written document is not the one the store holds now: written again, settled after that
    expect(persistence.hasSettledContracts()).toBe(false);
    await advanceTime(AUTOSAVE_DELAY_MS);
    mocks.finish();
    await advanceTime(0);
    expect(persistence.hasSettledContracts()).toBe(true);
  });

  it('a dirty schema does not unsettle the contracts', async () => {
    const { editSchema, persistence } = setup();

    editSchema();
    expect(persistence.hasSettledContracts()).toBe(true);
  });

  it('is false while the schema is written and the contracts wait for their turn', async () => {
    const { editSchema, editContracts, mocks, persistence } = setup();

    editSchema();
    editContracts();
    await advanceTime(AUTOSAVE_DELAY_MS);
    expect(mocks.log).toEqual(['schema']);
    expect(persistence.hasSettledContracts()).toBe(false);
  });

  it('is false after a failed write of the contracts', async () => {
    const { editContracts, mocks, persistence } = setup();

    editContracts();
    await advanceTime(AUTOSAVE_DELAY_MS);
    mocks.fail('x');
    await advanceTime(0);
    expect(persistence.hasSettledContracts()).toBe(false);
  });
});

describe('save, flush, saveAll and close cover both parts', () => {
  it('save writes both parts with autosave off', async () => {
    const { editSchema, editContracts, mocks, persistence } = setup({ isAutosaveOn: false });

    editSchema();
    editContracts();
    await advanceTime(10 * AUTOSAVE_DELAY_MS);
    expect(mocks.log).toEqual([]);
    expect(persistence.status).toBe('dirty');
    const pending = persistence.save();

    await advanceTime(0);
    mocks.finish();
    await advanceTime(0);
    mocks.finish();
    await pending;
    expect(mocks.log).toEqual(['schema', 'contracts']);
    expect(persistence.status).toBe('saved');
  });

  it('save with only the contracts dirty writes only the contracts', async () => {
    const { editContracts, mocks, persistence } = setup({ isAutosaveOn: false });

    editContracts();
    const pending = persistence.save();

    await advanceTime(0);
    mocks.finish();
    await pending;
    expect(mocks.log).toEqual(['contracts']);
  });

  it('flush with autosave on waits for both parts', async () => {
    const { editSchema, editContracts, mocks, persistence } = setup({ isAutosaveOn: true });

    editSchema();
    editContracts();
    let isFlushed = false;

    void persistence.flush().then(() => {
      isFlushed = true;
    });

    await advanceTime(0);
    mocks.finish();
    await advanceTime(0);
    expect(isFlushed).toBe(false);
    mocks.finish();
    await advanceTime(0);
    expect(isFlushed).toBe(true);
    expect(mocks.log).toEqual(['schema', 'contracts']);
  });

  it('flush with autosave off starts nothing', async () => {
    const { editSchema, editContracts, mocks, persistence } = setup({ isAutosaveOn: false });

    editSchema();
    editContracts();
    await persistence.flush();
    expect(mocks.log).toEqual([]);
  });

  it('saveAll writes both parts and reports whether nothing is left', async () => {
    const { editSchema, editContracts, mocks, persistence } = setup({ isAutosaveOn: false });

    editSchema();
    editContracts();
    const pending = persistence.saveAll();

    await advanceTime(0);
    mocks.finish();
    await advanceTime(0);
    mocks.finish();
    await expect(pending).resolves.toBe(true);
    expect(mocks.log).toEqual(['schema', 'contracts']);
  });

  it('saveAll is false when the contracts failed, and the schema was still written', async () => {
    const { editSchema, editContracts, mocks, persistence } = setup({ isAutosaveOn: false });

    editSchema();
    editContracts();
    const pending = persistence.saveAll();

    await advanceTime(0);
    mocks.finish();
    await advanceTime(0);
    mocks.fail('C');
    await expect(pending).resolves.toBe(false);
    expect(persistence.lastError?.message).toBe('C');
  });

  it('close writes both parts and returns ok', async () => {
    const { editSchema, editContracts, mocks, persistence } = setup({ isAutosaveOn: true });

    editSchema();
    editContracts();
    const closing = persistence.close();

    await advanceTime(0);
    mocks.finish();
    await advanceTime(0);
    mocks.finish();
    await expect(closing).resolves.toEqual({ ok: true });
    expect(mocks.log).toEqual(['schema', 'contracts']);
  });

  it('close returns the error of the contracts, after the schema was written', async () => {
    const { editSchema, editContracts, mocks, persistence } = setup({ isAutosaveOn: true });

    editSchema();
    editContracts();
    const closing = persistence.close();

    await advanceTime(0);
    mocks.finish();
    await advanceTime(0);
    mocks.fail('C failed');
    const result = await closing;

    expect(result.ok).toBe(false);
    expect(!result.ok && result.error.message).toBe('C failed');
    expect(mocks.log).toEqual(['schema', 'contracts']);
  });

  it('close writes the contracts although the schema failed', async () => {
    const { editSchema, editContracts, mocks, persistence } = setup({ isAutosaveOn: true });

    editSchema();
    editContracts();
    const closing = persistence.close();

    await advanceTime(0);
    mocks.fail('S failed');
    await advanceTime(0);
    mocks.finish();
    const result = await closing;

    expect(!result.ok && result.error.message).toBe('S failed');
    expect(mocks.log).toEqual(['schema', 'contracts']);
  });

  it('after close nothing starts from a late edit of the contracts', async () => {
    const { editContracts, mocks, persistence } = setup({ isAutosaveOn: true });

    await persistence.close();
    editContracts();
    await advanceTime(10 * AUTOSAVE_DELAY_MS);
    expect(mocks.log).toEqual([]);
  });
});

describe('writer cycle', () => {
  it('start with nothing unsaved still writes the schema (the caller insists), never the contracts', async () => {
    const store = partsStore();
    const mocks = saves();
    const writer = createWriter({
      store: store.store,
      saveSchema: mocks.saveSchema,
      saveContracts: mocks.saveContracts,
    });

    writer.start(() => undefined);
    mocks.finish();
    await writer.inFlight;
    expect(mocks.log).toEqual(['schema']);
  });

  it('one afterWrite per cycle, with ok false when a part failed', async () => {
    const store = partsStore();
    const mocks = saves();
    const afterWrite = vi.fn();
    const writer = createWriter({
      store: store.store,
      saveSchema: mocks.saveSchema,
      saveContracts: mocks.saveContracts,
    });

    store.editSchema();
    store.editContracts();
    writer.start(afterWrite);
    mocks.finish();
    await advanceTime(0);
    mocks.fail('C');
    await expect(writer.inFlight).resolves.toBe(false);
    expect(afterWrite).toHaveBeenCalledTimes(1);
    expect(afterWrite).toHaveBeenCalledWith(false);
    expect(writer.hasUnsavedChanges).toBe(true);
  });

  it('forgetStale takes one part or both', async () => {
    const store = partsStore();
    const mocks = saves();
    const writer = createWriter({
      store: store.store,
      saveSchema: mocks.saveSchema,
      saveContracts: mocks.saveContracts,
    });

    store.editSchema();
    store.editContracts();
    writer.start(() => undefined);
    store.editSchema();
    mocks.finish();
    await advanceTime(0);
    store.editContracts();
    mocks.finish();
    await writer.inFlight;
    expect(writer.isDiskStale).toBe(true);
    writer.forgetStale('schema');
    expect(writer.isDiskStale).toBe(true);
    writer.forgetStale('contracts');
    expect(writer.isDiskStale).toBe(false);
  });
});
