// @vitest-environment node
// What the scenarios do not say: every call of the disk failing after the refusal, other diagrams and operations beside
// a marked one, contracts let go and read again, and ids that are names of the language.
import { afterEach, describe, expect, it } from 'vitest';
import {
  CONTRACTS_PATH_X,
  GIT_CONTRACTS,
  GIT_SHEET,
  MANIFEST,
  NAMES,
  NEWER_CONTRACTS,
  OTHER_CONTRACTS,
  OTHER_SHEET,
  PLACES,
  SAVED,
  SCHEMA_X,
  SCHEMA_Z,
  SHEET,
  cleanUp,
  createCall,
  dropEntry,
  editPart,
  enterRoom,
  expectAsksToClose,
  fileOf,
  giveContractsPath,
  latin,
  lay,
  nameNode,
  question,
  refusedWith,
  refuseThenUndo,
  shownTitles,
  toldBy,
  undo,
  waitUntil,
  writesIn,
  writtenNames,
} from './support';
import type { EditedPart, Room } from './support';

afterEach(cleanUp);

const FOREIGN: Record<EditedPart, string> = { sheet: OTHER_SHEET, contracts: OTHER_CONTRACTS };
const PAIR_BESIDE = 'schemas/z.contracts.json';

async function selected(room: Room, id: string): Promise<void> {
  room.session.select(id);

  await waitUntil(() => {
    expect(room.session.getSnapshot().isBusy).toBe(false);
    expect(room.open().schemaId).toBe(id);
  });
}

async function leaveUnsaved(room: Room): Promise<void> {
  room.session.select(SCHEMA_Z.id);
  await waitUntil(() => expect(question(room)).not.toBeNull());
  room.session.answerLeave('discard');
  await waitUntil(() => expect(room.open().schemaId).toBe(SCHEMA_Z.id));
}

describe('each call to the disk fails in its turn after the refusal', () => {
  it.each(['sheet', 'contracts'] as const)('the %s: refused still, then mended', async (part) => {
    const files = { [PLACES[part]]: FOREIGN[part] };
    const counted = await refuseThenUndo({ part, files });

    await counted.save();
    const total = counted.calls.log.length;

    expect(total).toBeGreaterThan(1);

    for (let i = 1; i <= total; i += 1) {
      const room = await refuseThenUndo({ part, files });
      const lying = await room.world.snap();

      room.calls.fails = (_, at) => at === i;
      await room.save();
      room.calls.fails = null;
      expect({ ...toldBy(room), code: 'any', path: 'any' }).toEqual(refusedWith('any', 'any'));
      expect(await room.world.snap()).toEqual(lying);
      await lay(room, { [PLACES[part]]: null });
      await room.save();

      expect(toldBy(room)).toEqual(SAVED);
      expect(await writtenNames(room)).toEqual(NAMES);
      expect(await room.titles()).toEqual({ e1: ['c1'] });
    }
  });

  it('the place is mended and the calls of the save that mends it fail', async () => {
    const files = { [CONTRACTS_PATH_X]: GIT_CONTRACTS, [SHEET]: null };
    const refusal = { part: 'sheet', files: { [SHEET]: OTHER_SHEET } } as const;
    const counted = await refuseThenUndo(refusal);

    await lay(counted, files);
    await counted.save();
    const total = counted.calls.log.length;

    expect(total).toBeGreaterThan(10);

    for (let i = 1; i <= total; i += 1) {
      const room = await refuseThenUndo(refusal);

      await lay(room, files);
      room.calls.fails = (_, at) => at === i;
      await room.save();
      room.calls.fails = null;
      await room.save();

      expect(toldBy(room), `call ${i}`).toEqual(SAVED);
      expect(await writtenNames(room), `call ${i}`).toEqual(NAMES);
      const kept = [...(await room.copies()), await room.disk()];

      expect(kept, `call ${i}`).toContain(latin(GIT_CONTRACTS));
    }
  });
});

describe('two diagrams', () => {
  it.each(['sheet', 'contracts'] as const)(
    'the %s of X is marked: Z begins clean, X opened again too',
    async (part) => {
      const room = await enterRoom();
      const own = await room.world.get(PLACES[part]);

      await refuseThenUndo({ part, files: { [PLACES[part]]: FOREIGN[part] }, room });
      await leaveUnsaved(room);
      expect(toldBy(room)).toEqual(SAVED);
      nameNode(room, 'of Z', 'n_1');
      undo(room);
      expect(toldBy(room)).toEqual(SAVED);
      await lay(room, { [PLACES[part]]: own });
      await selected(room, SCHEMA_X.id);
      nameNode(room, 'mine');
      undo(room);

      expect(toldBy(room)).toEqual(SAVED);
    },
  );

  it('Z is marked after X was: each error is told in its own diagram', async () => {
    const room = await refuseThenUndo({ part: 'sheet', files: { [SHEET]: OTHER_SHEET } });

    await leaveUnsaved(room);
    await lay(room, { [SCHEMA_Z.file]: OTHER_SHEET });
    nameNode(room, 'of Z', 'n_1');
    await room.save();
    undo(room);

    expect(toldBy(room)).toEqual(refusedWith('schema_mismatch', SCHEMA_Z.file));
  });

  it('another diagram is chosen while the write that will be refused runs: the person is asked', async () => {
    const room = await enterRoom();

    await lay(room, { [SHEET]: OTHER_SHEET });
    editPart(room, 'sheet');

    room.calls.before('readBytes', SHEET, () => {
      undo(room);
      room.session.select(SCHEMA_Z.id);
    });

    await room.save();
    await waitUntil(() => expect(question(room)).not.toBeNull());

    expect(room.open().schemaId).toBe(SCHEMA_X.id);
    expect(toldBy(room)).toEqual(refusedWith('schema_mismatch', SHEET));
    room.session.answerLeave('discard');
    await waitUntil(() => expect(room.open().schemaId).toBe(SCHEMA_Z.id));
    expect(await room.disk(SHEET)).toBe(latin(OTHER_SHEET));
  });

  it('the deletion of another diagram writes nothing over the foreign file', async () => {
    const room = await refuseThenUndo({ part: 'sheet', files: { [SHEET]: OTHER_SHEET } });

    await room.session.remove(SCHEMA_Z.id);
    await room.settled();

    expect(room.session.getSnapshot().project.manifest.schemas.map(({ id }) => id)).toEqual([
      SCHEMA_X.id,
    ]);
    expect(toldBy(room)).toEqual(refusedWith('schema_mismatch', SHEET));
    expect(await room.disk(SHEET)).toBe(latin(OTHER_SHEET));
    expect(await room.world.has(PAIR_BESIDE)).toBe(false);
  });
});

describe('the contracts beside a marked sheet', () => {
  it('let go and read again: the sheet stays unsaved, the contracts are those of the disk', async () => {
    const room = await refuseThenUndo({ part: 'sheet', files: { [SHEET]: OTHER_SHEET } });

    room.leave();
    expect(room.phase()).not.toBe('ready');
    expect(toldBy(room)).toEqual(refusedWith('schema_mismatch', SHEET));
    await lay(room, { [SHEET]: null, [CONTRACTS_PATH_X]: GIT_CONTRACTS });
    await room.enter();
    await room.save();

    expect(toldBy(room)).toEqual(SAVED);
    expect(shownTitles(room)).toEqual(['from git']);
    expect(await room.disk()).toBe(latin(GIT_CONTRACTS));
    expect(await room.copies()).toEqual([]);
  });

  it('refused themselves too: the sheet alone is mended, and they keep the error', async () => {
    const room = await refuseThenUndo({
      part: 'contracts',
      files: { [CONTRACTS_PATH_X]: OTHER_CONTRACTS },
    });

    await refuseThenUndo({ part: 'sheet', files: { [SHEET]: OTHER_SHEET }, room });
    await lay(room, { [CONTRACTS_PATH_X]: null });
    await room.save();
    expect(toldBy(room)).toEqual(refusedWith('schema_mismatch', SHEET));
    expect(await room.world.has(CONTRACTS_PATH_X)).toBe(false);
    await lay(room, { [SHEET]: GIT_SHEET, [CONTRACTS_PATH_X]: NEWER_CONTRACTS });
    await room.save();

    expect(toldBy(room)).toEqual(refusedWith('newer_version', CONTRACTS_PATH_X));
    expect(await room.disk(SHEET)).toBe(latin(GIT_SHEET));
    await expectAsksToClose(room);
  });

  it('refused, mended out of the view: written, and saved', async () => {
    const room = await refuseThenUndo({
      part: 'contracts',
      files: { [CONTRACTS_PATH_X]: OTHER_CONTRACTS },
    });

    room.leave();
    expect(room.phase()).toBe('ready');
    await lay(room, { [CONTRACTS_PATH_X]: null });
    await room.save();

    expect(toldBy(room)).toEqual(SAVED);
    expect(await room.titles()).toEqual({ e1: ['c1'] });
  });
});

describe('project.json changes under a mark', () => {
  it('the entry is gone: the pair goes under the next name, the foreign file stays', async () => {
    const room = await refuseThenUndo({ part: 'sheet', files: { [SHEET]: OTHER_CONTRACTS } });

    await dropEntry(room);
    await room.save();

    expect(toldBy(room)).toEqual(SAVED);
    expect(await room.world.fileOf(SCHEMA_X.id)).toBe('schemas/x-2.json');
    expect(await writtenNames(room, 'schemas/x-2.json')).toEqual(NAMES);
    expect(await room.titles('schemas/x-2.contracts.json')).toEqual({ e1: ['c1'] });
    expect(await room.disk(SHEET)).toBe(latin(OTHER_CONTRACTS));
  });

  it('the taken path is given back after a save of the sheet: one more edit of it is needed', async () => {
    const room = await enterRoom();
    const manifest = await room.world.get(MANIFEST);

    await giveContractsPath(room);
    await refuseThenUndo({ part: 'contracts', files: {}, room });
    nameNode(room, 'one');
    await room.save();
    await lay(room, { [MANIFEST]: manifest });
    await room.save();
    expect(toldBy(room)).toEqual(refusedWith('contracts_path_conflict', CONTRACTS_PATH_X));
    nameNode(room, 'two', 'n_2');
    await room.save();

    expect(toldBy(room)).toEqual(SAVED);
    expect(await room.titles()).toEqual({ e1: ['c1'] });
  });
});

describe('ids that are names of the language', () => {
  // An edge may not be called so: such a sheet does not open. A contract may.
  it.each(['constructor', '__proto__', 'hasOwnProperty'])('a contract %s', async (id) => {
    const own = fileOf({ e1: [createCall(id, 'c1')] });
    const room = await enterRoom({ file: own });

    await lay(room, { [CONTRACTS_PATH_X]: OTHER_CONTRACTS });
    room.title('mine', 'e1', id);
    await room.save();
    undo(room);
    expect(toldBy(room)).toEqual(refusedWith('schema_mismatch', CONTRACTS_PATH_X));
    expect(shownTitles(room)).toEqual(['c1']);
    await lay(room, { [CONTRACTS_PATH_X]: null });
    await room.save();

    expect(toldBy(room)).toEqual(SAVED);
    expect(JSON.parse(await room.world.get(CONTRACTS_PATH_X))).toEqual(JSON.parse(own));
    expect(({} as Record<string, unknown>).title).toBeUndefined();
  });

  it.each(['constructor', '__proto__'])('the sheet of a diagram %s in the place', async (id) => {
    const room = await refuseThenUndo({
      part: 'sheet',
      files: { [SHEET]: OTHER_SHEET.replace('"sch_other"', JSON.stringify(id)) },
    });

    expect(toldBy(room)).toEqual(refusedWith('schema_mismatch', SHEET));
    await room.save();
    expect(writesIn(room)).toEqual([]);
  });
});
