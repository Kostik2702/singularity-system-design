import { describe, expect, it, vi } from 'vitest';
import type { WriterOptions } from '@/common/types/editor/persistence-writer';
import { contractsDoc, readyStore } from '@/editor/core/test-support';
import { WriteFailure, type FailureMarks } from './fixtures-failure';
import { createBaseSchema, editContractTitle } from './test-support';
import { createWriter } from './writer';

type Store = ReturnType<typeof readyStore>['store'];

/** One answer of a save: resolves with `ok`, or rejects with an error that carries the signs of `fail`. */
interface Step {
  ok?: object;
  fail?: FailureMarks;
  during?: (store: Store) => void;
}

const DISK_ERROR: Step = { fail: {} };
const FOREIGN_SHEET: Step = { fail: { isForeignSheet: true } };
const FOREIGN_CONTRACTS: Step = { fail: { hasForeignContracts: true } };
const WRITTEN_WITHOUT_RECORD: Step = { ok: { isSchemaLost: true } };

function reverse(store: Store) {
  store.getState().dispatch({ type: 'reverseEdge', id: 'in' });
}

function editSheet(store: Store) {
  store.getState().dispatch({ type: 'renameSchema', name: 'Edited' });
}

function undo(store: Store) {
  store.getState().undo();
}

function setup(doc = contractsDoc()) {
  const { store } = readyStore(doc);
  const schema: Step[] = [];
  const contracts: Step[] = [];

  async function answer(steps: Step[]) {
    const step = steps.shift() ?? {};

    step.during?.(store);

    if (step.fail) {
      throw new WriteFailure('refused', step.fail);
    }

    return step.ok;
  }

  const saveContracts = vi.fn<WriterOptions['saveContracts']>(() => answer(contracts));
  const writer = createWriter({ store, saveSchema: vi.fn(() => answer(schema)), saveContracts });

  async function cycle() {
    writer.start(() => {});
    await writer.inFlight;
  }

  return { store, writer, schema, contracts, saveContracts, cycle };
}

type Stage = ReturnType<typeof setup>;

/** An edit, a cycle over it and the undo of the edit. */
async function saveAndUndo(stage: Stage, edit: (store: Store) => void): Promise<void> {
  edit(stage.store);
  await stage.cycle();
  undo(stage.store);
}

/** The sheet is written while its edit is undone: the disk lags behind the window. */
async function lagSheet(stage: Stage): Promise<void> {
  stage.schema.push({ during: undo });
  editSheet(stage.store);
  await stage.cycle();
}

describe('the part that is nowhere but in the window', () => {
  it('is none before anything was refused', () => {
    expect(setup().writer.windowOnlyPart).toBeNull();
  });

  it('is the sheet after a refusal by a foreign file and an undo', async () => {
    const stage = setup();

    stage.schema.push(FOREIGN_SHEET);
    await saveAndUndo(stage, editSheet);

    expect(stage.writer.windowOnlyPart).toBe('schema');
  });

  it('is the contracts after a refusal by a foreign file and an undo', async () => {
    const stage = setup();

    stage.contracts.push(FOREIGN_CONTRACTS);
    await saveAndUndo(stage, editContractTitle);

    expect(stage.writer.windowOnlyPart).toBe('contracts');
  });

  it('is the sheet when both are refused', async () => {
    const stage = setup();

    stage.schema.push(FOREIGN_SHEET);
    stage.contracts.push(FOREIGN_CONTRACTS);
    editSheet(stage.store);
    await saveAndUndo(stage, editContractTitle);
    undo(stage.store);

    expect(stage.writer.windowOnlyPart).toBe('schema');
  });

  it.each([
    [
      'the sheet refused, an edit of the sheet',
      { part: 'schema', edit: editSheet, after: 'schema' },
    ],
    [
      'the sheet refused, an edit of the contracts',
      { part: 'schema', edit: editContractTitle, after: 'schema' },
    ],
    [
      'the contracts refused, an edit of them',
      { part: 'contracts', edit: editContractTitle, after: 'contracts' },
    ],
    [
      'the contracts refused, an edit of the sheet',
      { part: 'contracts', edit: editSheet, after: 'contracts_with_sheet_edit' },
    ],
  ] as const)('is named with an edit left: %s', async (_case, { part, edit, after }) => {
    const stage = setup();

    if (part === 'schema') {
      stage.schema.push(FOREIGN_SHEET);
      await saveAndUndo(stage, editSheet);
    } else {
      stage.contracts.push(FOREIGN_CONTRACTS);
      await saveAndUndo(stage, editContractTitle);
    }

    edit(stage.store);

    expect(stage.writer.windowOnlyPart).toBe(after);
  });

  it('is the contracts beside the sheet edit when both parts are edited', async () => {
    const stage = setup();

    stage.contracts.push(FOREIGN_CONTRACTS);
    editContractTitle(stage.store);
    await stage.cycle();
    editSheet(stage.store);

    expect(stage.writer.windowOnlyPart).toBe('contracts_with_sheet_edit');
  });

  it('is the sheet after a disk failure of a write that says the sheet is lost', async () => {
    const stage = setup();

    stage.schema.push({ fail: { isSchemaLost: true } });
    editSheet(stage.store);
    await stage.cycle();

    expect(stage.writer.windowOnlyPart).toBe('schema');
  });

  it.each([
    ['the sheet was written', { isSchemaWritten: true }, 'contracts_with_sheet_edit'],
    ['the sheet was found where it lay', { isSheetKept: true }, null],
  ] as const)('is not the sheet when its record is lost and %s', async (_case, sign, part) => {
    const stage = setup();

    stage.schema.push({ fail: { isSchemaLost: true, ...sign } });
    editSheet(stage.store);
    await stage.cycle();

    expect(stage.writer.windowOnlyPart).toBe(part);
  });

  it('is the sheet after `demand`, also when its write fails', async () => {
    const stage = setup();

    stage.schema.push(DISK_ERROR);
    stage.writer.demand();
    await stage.cycle();

    expect(stage.writer.windowOnlyPart).toBe('schema');
  });

  it('is the contracts when they are held', () => {
    const stage = setup();

    stage.writer.holdContracts();

    expect(stage.writer.windowOnlyPart).toBe('contracts');
  });

  it('is the contracts when they are brought back beside the sheet and fail', async () => {
    const stage = setup();

    stage.contracts.push(DISK_ERROR);
    stage.writer.demand();
    await stage.cycle();

    expect(stage.writer.windowOnlyPart).toBe('contracts');
  });

  it('is the sheet when the contracts pass beside a missing file of it, and its write fails', async () => {
    const stage = setup();

    stage.contracts.push(WRITTEN_WITHOUT_RECORD);
    stage.schema.push(DISK_ERROR);
    editContractTitle(stage.store);
    await stage.cycle();

    expect(stage.writer.windowOnlyPart).toBe('schema');
  });

  it('is none when the contracts pass beside a sheet just found on disk', async () => {
    const stage = setup();

    stage.writer.holdContracts();
    stage.writer.demand();
    stage.schema.push({ fail: { isSheetKept: true } });
    stage.contracts.push(WRITTEN_WITHOUT_RECORD);
    await stage.cycle();

    const shouldKeep = stage.saveContracts.mock.calls[0]?.[2];
    const part = stage.writer.windowOnlyPart;

    expect({ shouldKeep, part }).toEqual({ shouldKeep: true, part: null });
  });

  it.each([
    ['no list', {}],
    ['only empty lists', { web: [] }],
  ])('is none when the document holds %s', (_case, edges) => {
    const stage = setup({ ...contractsDoc(), edges });

    stage.writer.holdContracts();

    expect(stage.writer.windowOnlyPart).toBeNull();
  });

  it('is none after the schema was replaced', async () => {
    const stage = setup();

    stage.schema.push(FOREIGN_SHEET);
    await saveAndUndo(stage, editSheet);
    stage.store.getState().replaceSchema(createBaseSchema());
    stage.writer.forgetStale('schema');

    expect(stage.writer.windowOnlyPart).toBeNull();
  });
});

describe('no part is named when the window knows that the file lies on disk', () => {
  it.each([
    ['the sheet', editSheet],
    ['the contracts', editContractTitle],
  ])('after a disk failure over an edit of %s', async (_case, edit) => {
    const stage = setup();

    stage.schema.push(DISK_ERROR);
    stage.contracts.push(DISK_ERROR);
    edit(stage.store);
    await stage.cycle();

    expect(stage.writer.hasUnsavedChanges).toBe(true);
    expect(stage.writer.windowOnlyPart).toBeNull();
  });

  it('after a lag alone', async () => {
    const stage = setup();

    await lagSheet(stage);
    stage.schema.push(DISK_ERROR);
    await stage.cycle();

    expect(stage.writer.hasUnsavedChanges).toBe(true);
    expect(stage.writer.windowOnlyPart).toBeNull();
  });

  it('but not once a foreign file is seen after the lag', async () => {
    const stage = setup();

    await lagSheet(stage);
    stage.schema.push(FOREIGN_SHEET);
    await stage.cycle();

    expect(stage.writer.windowOnlyPart).toBe('schema');
  });

  it.each([
    ['the sheet written without its record', { isSchemaWritten: true }],
    ['the sheet found where it lay', { isSheetKept: true }],
    [
      'the sheet written to the old file, a foreign one at the new place',
      { isSchemaWritten: true, hasSchemaMoved: true, isForeignSheet: true },
    ],
  ] as const)('%s, also with the debt from before', async (_case, fail) => {
    const stage = setup();

    stage.schema.push(FOREIGN_SHEET, { fail });
    await saveAndUndo(stage, editSheet);
    await stage.cycle();

    expect(stage.writer.hasUnsavedChanges).toBe(true);
    expect(stage.writer.windowOnlyPart).toBeNull();
  });

  it('the contracts written without their record', async () => {
    const stage = setup();

    stage.writer.holdContracts();
    stage.contracts.push({ fail: { hasWrittenContracts: true } });
    await stage.cycle();

    expect(stage.writer.hasUnsavedChanges).toBe(true);
    expect(stage.writer.windowOnlyPart).toBeNull();
  });

  it('and none with half of a reversal on disk', async () => {
    const stage = setup();

    stage.contracts.push({ during: undo }, FOREIGN_CONTRACTS);
    reverse(stage.store);
    await stage.cycle();
    await stage.cycle();

    expect(stage.store.getState().hasUnsavedSchemaEdit).toBe(false);
    expect(stage.store.getState().hasHalfSavedLink).toBe(true);
    expect(stage.writer.windowOnlyPart).toBeNull();
  });
});
