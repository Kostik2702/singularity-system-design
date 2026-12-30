import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { advanceTime } from '@/storage/testing/tasks';
import { createPersistence } from './persistence';
import { WriteFailure } from './fixtures-failure';
import { partsStore, saves, setup } from './testing/parts-store';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

interface AloneOptions {
  isSaved: boolean;
  during?: () => void;
}

describe('which write the standing error speaks of', () => {
  type Setup = ReturnType<typeof setup>;

  /** Saves and refuses every write the save asks for. */
  async function saveRefused({ persistence, mocks }: Setup) {
    const saving = persistence.save();

    for (;;) {
      await advanceTime(0);

      if (!mocks.next()) {
        return saving;
      }

      mocks.fail('no space');
    }
  }

  /** The contracts alone, as after the record of the schema came back; `during` runs while they are written. */
  async function alone({ persistence, mocks }: Setup, { isSaved: ok, during }: AloneOptions) {
    const bringing = persistence.bringContracts();

    await advanceTime(0);
    expect(mocks.next().part).toBe('contracts');
    during?.();

    if (ok) {
      mocks.finish();
    } else {
      mocks.fail('no space');
    }

    await advanceTime(0);
    await bringing;
  }

  /** A reversal not saved yet, refused: the contracts went first, the sheet was not written. */
  async function reversalRefused() {
    const stage = setup({ isAutosaveOn: false });

    stage.set({ hasUnsavedLink: true });
    stage.editSchema();
    stage.editContracts();
    await saveRefused(stage);
    expect(stage.mocks.log).toEqual(['contracts']);

    return stage;
  }

  const undoSchema = (stage: Setup) => stage.set({ hasUnsavedSchema: false });
  const undoContracts = (stage: Setup) => stage.set({ hasUnsavedContracts: false });

  it('a reversal whose contracts were refused: the contracts', async () => {
    const stage = await reversalRefused();

    expect(stage.persistence.hasRefusedContracts).toBe(true);
  });

  it('contracts unsaved although their edit is undone: the contracts', async () => {
    const stage = setup({ isAutosaveOn: false });

    stage.editContracts();
    await stage.persistence.bringContracts();
    undoContracts(stage);
    await saveRefused(stage);
    expect(stage.persistence.status).toBe('error');
    expect(stage.persistence.hasRefusedContracts).toBe(true);
  });

  it('nothing failed: not the contracts', () => {
    expect(setup().persistence.hasRefusedContracts).toBe(false);
  });

  it('the sheet refused, alone or with the contracts: the sheet, whatever is edited after', async () => {
    const stage = setup({ isAutosaveOn: false });

    stage.editSchema();
    stage.editContracts();
    await saveRefused(stage);
    expect(stage.persistence.hasRefusedContracts).toBe(false);
    undoSchema(stage);
    expect(stage.persistence.hasRefusedContracts).toBe(false);
  });

  it('the sheet refused without an edit of it: the sheet', async () => {
    const store = partsStore();
    const mocks = saves();
    const persistence = createPersistence({
      store: store.store,
      saveSchema: mocks.saveSchema,
      saveContracts: mocks.saveContracts,
      isAutosaveOn: () => false,
      isGone: () => true,
    });

    await saveRefused({ ...store, mocks, flag: { autosave: false }, persistence });
    expect(mocks.log).toEqual(['schema']);
    expect(persistence.status).toBe('error');
    expect(persistence.hasRefusedContracts).toBe(false);
  });

  it('a sheet edited after the contracts were refused: still the contracts', async () => {
    const stage = setup({ isAutosaveOn: false });

    stage.editContracts();
    await saveRefused(stage);
    stage.editSchema();
    expect(stage.persistence.hasRefusedContracts).toBe(true);
  });

  it('the sheet refused and still unsaved, then the contracts alone refused: the sheet', async () => {
    const stage = setup({ isAutosaveOn: false });

    stage.editSchema();
    await saveRefused(stage);
    await alone(stage, { isSaved: false });
    expect(stage.persistence.status).toBe('error');
    expect(stage.persistence.hasRefusedContracts).toBe(false);
  });

  it('both refused, the sheet edit undone, the contracts refused again: the contracts', async () => {
    const stage = setup({ isAutosaveOn: false });

    stage.editSchema();
    stage.editContracts();
    await saveRefused(stage);
    undoSchema(stage);
    await saveRefused(stage);
    expect(stage.persistence.hasRefusedContracts).toBe(true);
  });

  it('the bar left with the undone sheet edit: a later refusal of the contracts is theirs', async () => {
    const stage = setup({ isAutosaveOn: false });

    stage.editSchema();
    await saveRefused(stage);
    undoSchema(stage);
    expect(stage.persistence.lastError).toBeNull();
    stage.editSchema();
    await alone(stage, { isSaved: false });
    expect(stage.persistence.hasRefusedContracts).toBe(true);
  });

  it('an edit of the sheet during the write does not revive its earlier refusal', async () => {
    const stage = setup({ isAutosaveOn: false });

    stage.editSchema();
    stage.editContracts();
    await saveRefused(stage);
    undoSchema(stage);
    undoContracts(stage);
    stage.editContracts();
    const saving = stage.persistence.save();

    await advanceTime(0);
    stage.editSchema();
    stage.mocks.fail('no space');
    await saving;
    expect(stage.persistence.hasRefusedContracts).toBe(true);
  });

  it('a retry that passes ends it; the next refusal is judged anew', async () => {
    const stage = setup({ isAutosaveOn: false });

    stage.editContracts();
    await saveRefused(stage);
    const saving = stage.persistence.save();

    await advanceTime(0);
    stage.mocks.finish();
    await saving;
    expect(stage.persistence.lastError).toBeNull();
    expect(stage.persistence.hasRefusedContracts).toBe(false);
    stage.editSchema();
    await saveRefused(stage);
    expect(stage.persistence.hasRefusedContracts).toBe(false);
  });

  it('the contracts alone written: their refusal is gone although the sheet is unsaved', async () => {
    const stage = await reversalRefused();

    undoContracts(stage);
    await alone(stage, { isSaved: true });
    expect(stage.persistence.lastError).toBeNull();
    expect(stage.persistence.status).toBe('dirty');
  });

  it('the contracts alone written: the refusal of the unsaved sheet stays', async () => {
    const stage = setup({ isAutosaveOn: false });

    stage.editSchema();
    await saveRefused(stage);
    await alone(stage, { isSaved: true });
    expect(stage.persistence.status).toBe('error');
    expect(stage.persistence.lastError?.message).toBe('no space');
    expect(stage.persistence.hasRefusedContracts).toBe(false);
  });

  // What the leave and close windows and the bar say, as one value.
  const elsewhere = () => new WriteFailure('other project', { isForeignProject: true });

  /** Saves and refuses the sheet with the first error, the contracts with the second. */
  async function bothRefused(
    { persistence, mocks }: Setup,
    sheet: string | Error,
    contracts: string | Error,
  ) {
    const saving = persistence.save();

    await advanceTime(0);
    mocks.fail(sheet);
    await advanceTime(0);
    mocks.fail(contracts);
    await saving;
  }

  const said = ({ persistence }: Setup) => [
    persistence.failure?.error.message,
    persistence.failure?.isContractsOnly,
  ];

  it('both refused: the error of the sheet, the same object until it changes', async () => {
    const stage = setup({ isAutosaveOn: false });

    expect(stage.persistence.failure).toBeNull();
    stage.editSchema();
    stage.editContracts();
    await bothRefused(stage, 'sheet', 'contracts');
    expect(stage.persistence.lastError?.message).toBe('contracts');
    expect(said(stage)).toEqual(['sheet', false]);
    expect(stage.persistence.failure).toBe(stage.persistence.failure);
  });

  it('the contracts alone refused: theirs', async () => {
    const stage = setup({ isAutosaveOn: false });

    stage.editContracts();
    await saveRefused(stage);
    expect(said(stage)).toEqual(['no space', true]);
    expect(stage.persistence.failure?.error).toBe(stage.persistence.lastError);
  });

  it('the sheet refused and still unsaved: its error after the contracts alone, refused or written', async () => {
    const stage = setup({ isAutosaveOn: false });

    stage.editSchema();
    const saving = stage.persistence.save();

    await advanceTime(0);
    stage.mocks.fail('sheet');
    await saving;
    await alone(stage, { isSaved: false });
    expect(said(stage)).toEqual(['sheet', false]);
    await alone(stage, { isSaved: true });
    expect(said(stage)).toEqual(['sheet', false]);
  });

  it('another project is told only while the last refusal says so', async () => {
    const stage = setup({ isAutosaveOn: false });

    stage.editSchema();
    stage.editContracts();
    await bothRefused(stage, 'sheet', elsewhere());
    expect(said(stage)).toEqual(['other project', false]);
    await bothRefused(stage, elsewhere(), 'contracts');
    expect(said(stage)).toEqual(['contracts', false]);
  });

  it('a retry that passes: nothing to say', async () => {
    const stage = setup({ isAutosaveOn: false });

    stage.editSchema();
    await saveRefused(stage);
    const saving = stage.persistence.save();

    await advanceTime(0);
    stage.mocks.finish();
    await saving;
    expect(stage.persistence.failure).toBeNull();
  });
});
