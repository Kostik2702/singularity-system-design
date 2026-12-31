// @vitest-environment node
// What a person who edits the contracts, turns an edge round or presses "Start over" meets while a contracts file lies
// in place of the sheet: no half of the step on the disk, no copy, and the edit stays in the window.
import { afterEach, describe, expect, it } from 'vitest';
import { cleanUp, reverse, sheetOf, sourceOfEdge } from '@tests/editor/contracts-outside/support';
import {
  CONTRACTS_PATH_X,
  OWN_CONTRACTS,
  OTHER_CONTRACTS,
  OWN,
  SCHEMA_X,
  SCHEMA_Z,
  SHEET,
  createRoom,
  dropEntry,
  enterRoom,
  expectRefused,
  lastError,
  lay,
  nameNode,
  refusalOf,
  shownNames,
  waitUntil,
  writtenNames,
} from './support';
import type { LyingPair, Room } from './support';

const LEAF = sheetOf(['e1']);
const MOVED = 'schemas/moved.json';

afterEach(cleanUp);

const EDITS: [string, (room: Room) => Promise<void> | void][] = [
  ['a contract is edited', (room) => room.title('mine')],
  ['an edge is turned round', (room) => reverse(room)],
];

const LIES: [string, LyingPair & { schemaId: string }][] = [
  ['contracts of another diagram', { sheet: OTHER_CONTRACTS, schemaId: SCHEMA_Z.id }],
  ['the pair has swapped names', { sheet: OWN_CONTRACTS, pair: LEAF, schemaId: SCHEMA_X.id }],
  ['no project.json', { sheet: OTHER_CONTRACTS, hasManifest: false, schemaId: SCHEMA_Z.id }],
];

function editedTitles(room: Room): string[] {
  const { contracts } = room.editor();

  if (contracts.kind !== 'ready') {
    return [contracts.kind];
  }

  const list = contracts.doc.edges.e1 as { title: string }[];

  return list.map((contract) => contract.title);
}

function sideShown(room: Room): string | undefined {
  return room.editor().schema.edges.find((edge) => edge.id === 'e1')?.from.node;
}

describe.each(EDITS)('%s', (what, edit) => {
  const isTurn = what.includes('turned');

  it.each(LIES)('%s: refused, every file is as it was', async (_, lying) => {
    const room = await enterRoom();
    const files = await lay(room, lying);

    await edit(room);
    await room.save();

    await expectRefused(room, { schemaId: lying.schemaId, files });
    expect(room.open().persistence.failure?.isContractsOnly).toBe(true);
    expect(room.calls.log.filter((call) => /^(write|remove|mkdir)/.test(call))).toEqual([]);
    expect({ side: sideShown(room), titles: editedTitles(room) }).toEqual({
      side: isTurn ? 'n_2' : 'n_1',
      titles: [isTurn ? 'c1' : 'mine'],
    });
  });

  it('the sheet is put back: the whole step is written with no copy', async () => {
    const room = await enterRoom();

    await lay(room, { sheet: OTHER_CONTRACTS });
    await edit(room);
    await room.save();
    await room.world.put(SHEET, LEAF);
    await room.save();

    expect(room.status()).toBe('saved');
    expect(await room.titles()).toEqual({ e1: [isTurn ? 'c1' : 'mine'] });
    expect(await sourceOfEdge(room)).toBe(isTurn ? 'n_2' : 'n_1');
    expect(await room.copyNames()).toEqual([]);
  });

  it('the entry is gone: the pair goes under the next name', async () => {
    const room = await enterRoom();

    await lay(room, { sheet: OTHER_CONTRACTS });
    await dropEntry(room);
    await edit(room);
    await room.save();
    const file = 'schemas/x-2.json';
    const sheet = JSON.parse(await room.world.get(file)) as { edges: { from: { node: string } }[] };

    expect({ status: room.status(), file: await room.world.fileOf(SCHEMA_X.id) }).toEqual({
      status: 'saved',
      file,
    });
    expect(sheet.edges[0]?.from.node).toBe(isTurn ? 'n_2' : 'n_1');
    expect(await room.titles('schemas/x-2.contracts.json')).toEqual({
      e1: [isTurn ? 'c1' : 'mine'],
    });
    expect(await room.world.get(SHEET)).toBe(OTHER_CONTRACTS);
  });

  it('each call to the disk fails in its turn: no file of the pair changes', async () => {
    const room = await enterRoom();
    const files = await lay(room, { sheet: OWN_CONTRACTS, pair: LEAF });

    await edit(room);
    await room.save();
    const total = room.calls.log.length;

    expect(total).toBeGreaterThan(1);

    for (let i = 1; i <= total; i++) {
      const broken = room.calls.log.length + i;

      room.calls.fails = (_, at) => at === broken;
      await room.save();
      room.calls.fails = null;
      expect({ status: room.status(), files: await room.world.snap() }).toEqual({
        status: 'error',
        files,
      });
    }
  });

  it('the path moves onto a contracts file in the middle of a save: that file is kept', async () => {
    const room = await enterRoom();

    await room.world.put(MOVED, OTHER_CONTRACTS);
    room.calls.before('writeText', CONTRACTS_PATH_X, () =>
      room.world.edit((all) =>
        all.map((entry) => (entry.id === SCHEMA_X.id ? { ...entry, file: MOVED } : entry)),
      ),
    );
    await edit(room);
    await room.save();

    expect({ status: room.status(), error: lastError(room) }).toEqual({
      status: 'error',
      error: expect.objectContaining(refusalOf(room, SCHEMA_Z.id, MOVED)) as unknown,
    });
    expect(await room.world.get(MOVED)).toBe(OTHER_CONTRACTS);
    expect(await room.world.has('schemas/moved.contracts.json')).toBe(false);
    expect(await room.world.fileOf(SCHEMA_X.id)).toBe(MOVED);
    expect(room.open().persistence.hasUnsavedChanges()).toBe(true);
  });
});

it('the sheet and the contracts are both edited: the refusal is of the sheet', async () => {
  const room = await enterRoom();
  const files = await lay(room, { sheet: OTHER_CONTRACTS });

  nameNode(room, 'first');
  room.title('mine');
  await room.save();

  await expectRefused(room, { schemaId: SCHEMA_Z.id, files });
  expect(room.open().persistence.failure?.isContractsOnly).toBe(false);
  expect({ names: shownNames(room)[0], titles: editedTitles(room) }).toEqual({
    names: 'first',
    titles: ['mine'],
  });
});

it('an edge turned round with no entry into the contracts lands whole or not at all', async () => {
  const room = await createRoom({ file: OWN });

  await reverse(room);
  const files = await lay(room, { sheet: OTHER_CONTRACTS });

  await room.save();
  await expectRefused(room, { schemaId: SCHEMA_Z.id, files });
  await room.world.remove(SHEET);
  await room.save();

  // With no sheet at all the diagram counts as erased: it is written again, then its contracts
  await waitUntil(() => expect(room.status()).toBe('saved'));
  expect(await sourceOfEdge(room)).toBe('n_2');
  expect((await writtenNames(room))[0]).toBe('Web');
});

describe('"Start over"', () => {
  it.each<[string, boolean]>([
    ['with project.json', true],
    ['without project.json', false],
  ])(
    'over a sheet under the name of the contracts, %s: nothing changes',
    async (_, hasManifest) => {
      const room = await createRoom({ file: OWN });
      const files = await lay(room, { sheet: OWN_CONTRACTS, pair: LEAF, hasManifest });

      await room.enter();
      expect(room.phase()).toBe('blocked');
      const told: object[] = [];

      await room.open().contracts.startOver((error) => told.push(error));

      expect(room.phase()).toBe('blocked');
      expect(told).toEqual([{ ...refusalOf(room, SCHEMA_X.id), foreignAt: 'schema' }]);
      expect(await room.world.snap()).toEqual(files);
    },
  );
});
