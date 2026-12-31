import { describe, expect, it, vi } from 'vitest';
import { readyStore } from '@/editor/core/test-support';
import { createBaseSchema, editContractTitle } from './test-support';
import { createWriter } from './writer';

type Store = ReturnType<typeof readyStore>['store'];

interface Marks {
  isForeignSheet?: true;
  hasForeignContracts?: true;
  isSchemaWritten?: true;
  hasWrittenContracts?: true;
}

/** One answer of a save: resolves with `ok`, or rejects with an error that carries `fail`. */
interface Step {
  ok?: object;
  fail?: Marks;
  during?: (store: Store) => void;
}

class RefusedWrite extends Error {
  declare isForeignSheet?: true;
  declare hasForeignContracts?: true;
  declare isSchemaWritten?: true;
  declare hasWrittenContracts?: true;

  constructor(message: string, marks: Marks) {
    super(message);
    Object.assign(this, marks);
  }
}

const FOREIGN_SHEET: Step = { fail: { isForeignSheet: true } };
const FOREIGN_CONTRACTS: Step = { fail: { hasForeignContracts: true } };
/** A repeat that only adds to the sheet: the contracts are checked after it. */
const ADDED = ['schema add-only', 'contracts untouched'];

function reverse(store: Store) {
  store.getState().dispatch({ type: 'reverseEdge', id: 'in' });
}

function editSheet(store: Store) {
  store.getState().dispatch({ type: 'renameSchema', name: 'Edited' });
}

function undo(store: Store) {
  store.getState().undo();
}

function setup() {
  const { store } = readyStore();
  const log: string[] = [];
  const schema: Step[] = [];
  const contracts: Step[] = [];

  function answer(call: string, steps: Step[]) {
    log.push(call);
    const step = steps.shift() ?? {};

    step.during?.(store);

    if (step.fail) {
      throw new RefusedWrite(call, step.fail);
    }

    return step.ok;
  }

  const writer = createWriter({
    store,
    saveSchema: vi.fn(async (_schema, isAddOnly?: true) =>
      answer(isAddOnly ? 'schema add-only' : 'schema', schema),
    ),
    saveContracts: vi.fn(async (_doc, isUntouched?: true, shouldKeep?: true) => {
      if (shouldKeep) {
        return answer('contracts kept', contracts);
      }

      return answer(isUntouched ? 'contracts untouched' : 'contracts', contracts);
    }),
  });

  async function cycle() {
    log.length = 0;
    writer.start(() => {});
    await writer.inFlight;

    return [...log];
  }

  return { store, writer, schema, contracts, cycle, state: () => store.getState() };
}

/** An edit of one part, refused as foreign, then undone. */
async function refuseAndUndo(
  stage: ReturnType<typeof setup>,
  edit: (store: Store) => void,
): Promise<void> {
  edit(stage.store);
  await stage.cycle();
  undo(stage.store);
}

describe('a sheet refused by a foreign file', () => {
  it('stays unsaved after an undo, and the repeat only adds what is missing', async () => {
    const stage = setup();

    stage.schema.push(FOREIGN_SHEET);
    await refuseAndUndo(stage, editSheet);

    expect(stage.writer.hasUnsavedChanges).toBe(true);
    await expect(stage.cycle()).resolves.toEqual(ADDED);
    expect(stage.writer.hasUnsavedChanges).toBe(false);
  });

  it('stays unsaved when the undo came during the write', async () => {
    const stage = setup();

    stage.schema.push({ ...FOREIGN_SHEET, during: undo });
    editSheet(stage.store);
    await stage.cycle();

    expect(stage.writer.hasUnsavedChanges).toBe(true);
  });

  it('is not marked by a refusal without the sign', async () => {
    const stage = setup();

    stage.schema.push({ fail: {} });
    await refuseAndUndo(stage, editSheet);

    expect(stage.writer.hasUnsavedChanges).toBe(false);
  });

  it('is not marked when the schema was replaced during the write', async () => {
    const stage = setup();
    const replace = (store: Store) => store.getState().replaceSchema(createBaseSchema());

    stage.schema.push({ ...FOREIGN_SHEET, during: replace });
    editSheet(stage.store);
    await stage.cycle();

    expect(stage.writer.hasUnsavedChanges).toBe(false);
  });

  it('goes the old way when the refused save wrote its own file first', async () => {
    const stage = setup();

    stage.schema.push({ fail: { isForeignSheet: true, isSchemaWritten: true } });
    editSheet(stage.store);
    await stage.cycle();
    undo(stage.store);

    await expect(stage.cycle()).resolves.toEqual(['schema']);
  });

  it('keeps the debt when the write that found it was outrun by an edit', async () => {
    const stage = setup();

    stage.schema.push(FOREIGN_SHEET);
    await refuseAndUndo(stage, editSheet);
    stage.schema.push({ ok: { isSheetKept: true }, during: editSheet });
    await stage.cycle();
    undo(stage.store);

    await expect(stage.cycle()).resolves.toEqual(ADDED);
  });

  it('is forgotten with the schema', async () => {
    const stage = setup();

    stage.schema.push(FOREIGN_SHEET);
    await refuseAndUndo(stage, editSheet);
    stage.writer.forgetStale('schema');

    expect(stage.writer.hasUnsavedChanges).toBe(false);
  });
});

describe('contracts refused by a foreign file', () => {
  it('stay unsaved after an undo and go as unedited ones until a write passes', async () => {
    const stage = setup();

    stage.contracts.push(FOREIGN_CONTRACTS, FOREIGN_CONTRACTS);
    await refuseAndUndo(stage, editContractTitle);

    await expect(stage.cycle()).resolves.toEqual(['contracts untouched']);
    await expect(stage.cycle()).resolves.toEqual(['contracts untouched']);
    expect(stage.writer.hasUnsavedChanges).toBe(false);
  });

  it('stay unsaved when the undo came during the write', async () => {
    const stage = setup();

    stage.contracts.push({ ...FOREIGN_CONTRACTS, during: undo });
    editContractTitle(stage.store);
    await stage.cycle();

    expect(stage.writer.hasUnsavedChanges).toBe(true);
  });

  it('by the file of the sheet leave the sheet owed and themselves saved', async () => {
    const stage = setup();

    stage.contracts.push(FOREIGN_SHEET);
    await refuseAndUndo(stage, editContractTitle);

    expect(stage.writer.hasSettledContracts).toBe(true);
    await expect(stage.cycle()).resolves.toEqual(ADDED);
  });

  it('go the old way when the refused save wrote their own file first', async () => {
    const stage = setup();

    stage.contracts.push({ fail: { hasForeignContracts: true, hasWrittenContracts: true } });
    editContractTitle(stage.store);
    await stage.cycle();
    undo(stage.store);

    await expect(stage.cycle()).resolves.toEqual(['contracts']);
  });

  it('are not left as they lie beside a kept sheet when marked themselves', async () => {
    const stage = setup();

    stage.schema.push(FOREIGN_SHEET, { ok: { isSheetKept: true } });
    stage.contracts.push(FOREIGN_CONTRACTS);
    editSheet(stage.store);
    editContractTitle(stage.store);
    await stage.cycle();
    undo(stage.store);
    undo(stage.store);

    await expect(stage.cycle()).resolves.toEqual(ADDED);
  });
});

describe('a write that put a part on disk and was outrun by an undo', () => {
  it('makes later repeats of the sheet ordinary, also after a foreign file', async () => {
    const stage = setup();

    stage.schema.push({ during: undo }, FOREIGN_SHEET);
    editSheet(stage.store);
    await stage.cycle();
    await stage.cycle();

    await expect(stage.cycle()).resolves.toEqual(['schema']);
  });

  it('is forgotten after a write that nothing outran', async () => {
    const stage = setup();

    stage.schema.push({ during: undo }, {}, FOREIGN_SHEET);
    editSheet(stage.store);
    await stage.cycle();
    await stage.cycle();
    await refuseAndUndo(stage, editSheet);

    await expect(stage.cycle()).resolves.toEqual(ADDED);
  });

  it('is not one when the write only found the sheet', async () => {
    const stage = setup();

    stage.schema.push(FOREIGN_SHEET);
    await refuseAndUndo(stage, editSheet);
    stage.schema.push({ ok: { isSheetKept: true }, during: editSheet }, FOREIGN_SHEET);
    await stage.cycle();
    await stage.cycle();
    undo(stage.store);
    undo(stage.store);

    await expect(stage.cycle()).resolves.toEqual(ADDED);
  });

  it('makes later repeats of the contracts ordinary, also after a foreign file', async () => {
    const stage = setup();

    stage.contracts.push({ during: undo }, FOREIGN_CONTRACTS);
    editContractTitle(stage.store);
    await stage.cycle();
    await stage.cycle();

    await expect(stage.cycle()).resolves.toEqual(['contracts']);
  });

  it('keeps held contracts an ordinary write', async () => {
    const stage = setup();

    stage.contracts.push({ during: undo });
    editContractTitle(stage.store);
    await stage.cycle();
    stage.writer.holdContracts();

    await expect(stage.cycle()).resolves.toEqual(['contracts']);
  });
});

describe('refused contracts beside a half of a reversal', () => {
  it('do not keep the sheet from the disk when they have no edits', async () => {
    const stage = setup();

    stage.schema.push({ fail: {} });
    stage.contracts.push({}, FOREIGN_CONTRACTS, FOREIGN_CONTRACTS);
    reverse(stage.store);
    await stage.cycle();
    await refuseAndUndo(stage, editContractTitle);

    await expect(stage.cycle()).resolves.toEqual(['schema', 'contracts untouched']);
    expect(stage.state().hasHalfSavedLink).toBe(false);
    expect(stage.writer.hasRefusedContracts).toBe(true);
  });
});
