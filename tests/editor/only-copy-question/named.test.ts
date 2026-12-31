// @vitest-environment node
// No edit is left in the window and a part is nowhere but in it: both questions name that part.
import { afterEach, describe, expect, it } from 'vitest';
import {
  CONTRACTS_PATH_X,
  NEWER_CONTRACTS,
  NEWER_SHEET,
  OTHER_CONTRACTS,
  OTHER_SHEET,
  SCHEMA_Z,
  SHEET,
  cleanUp,
  editPart,
  enterRoom,
  expectClosesQuietly,
  giveContractsPath,
  lay,
  question,
  refuseThenUndo,
  undo,
  waitUntil,
  writesIn,
} from '@tests/editor/undo-after-refusal/support';
import {
  askBoth,
  askToClose,
  bothName,
  cancelLeave,
  editAndSave,
  failWrite,
  goAway,
  loseKnown,
  mendWithoutStamp,
  namedOnLeave,
  refuseBoth,
  refuseContracts,
  refuseSheet,
  saveLostRefused,
  takeOut,
} from './support';
import type { MakeRoom } from './support';

afterEach(cleanUp);

/** "Undo" during a write of the sheet that passes, then somebody else in its place. */
async function lagThenForeign() {
  const room = await enterRoom();

  editPart(room, 'sheet');

  room.calls.before('writeText', SHEET, () => {
    undo(room);
    room.calls.before('readBytes', SHEET, () => lay(room, { [SHEET]: OTHER_SHEET }));
  });

  await room.save();
  expect(room.status()).toBe('error');

  return room;
}

async function lostWithFiles() {
  const room = await enterRoom();

  await loseKnown(room, [SHEET, CONTRACTS_PATH_X]);
  failWrite(room, SHEET);
  await saveLostRefused(room);

  return room;
}

/** The contracts are written beside a sheet that is gone, the write of the sheet is refused by the disk. */
async function contractsWithoutSheet() {
  const room = await enterRoom();

  await takeOut(room, [SHEET]);
  failWrite(room, SHEET);
  await editAndSave(room, 'contracts');
  expect(await room.titles()).toEqual({ e1: ['mine'] });
  expect(await room.disk(SHEET)).toBeUndefined();

  return room;
}

async function pathGivenAway() {
  const room = await enterRoom();

  await giveContractsPath(room);
  await editAndSave(room, 'contracts');
  undo(room);

  return room;
}

const SCHEMA_ONLY: [string, MakeRoom][] = [
  ['another sheet in place of the sheet', refuseSheet],
  ['the diagram taken out with its files, its sheet not written', lostWithFiles],
  ['neither the sheet nor the contracts are on disk', refuseBoth],
  ['the sheet was ahead of the window, then replaced', lagThenForeign],
  [
    'a newer version of the same sheet',
    () => refuseThenUndo({ part: 'sheet', files: { [SHEET]: NEWER_SHEET } }),
  ],
  ['the contracts passed, the sheet is gone and refused by the disk', contractsWithoutSheet],
];

describe('both questions name the diagram', () => {
  it.each(SCHEMA_ONLY)('%s', async (_, make) => {
    const room = await make();
    const files = await room.world.snap();

    expect(await askBoth(room)).toEqual(bothName('schema'));
    expect(await room.world.snap()).toEqual(files);
  });
});

/** "Save the diagram" writes the sheet, the disk refuses the contracts. */
async function lostContractsRefused() {
  const room = await enterRoom();

  await loseKnown(room, [SHEET, CONTRACTS_PATH_X]);
  failWrite(room, CONTRACTS_PATH_X);
  await saveLostRefused(room);
  expect(await room.disk(SHEET)).toBeDefined();

  return room;
}

const CONTRACTS_ONLY: [string, MakeRoom][] = [
  ['the contracts of another diagram in their place', refuseContracts],
  ['the lost diagram is written, its contracts are not', lostContractsRefused],
  [
    'a newer version of the same contracts',
    () => refuseThenUndo({ part: 'contracts', files: { [CONTRACTS_PATH_X]: NEWER_CONTRACTS } }),
  ],
  // Nothing is asked of the disk, so contracts that wait to go beside a returned sheet are named too
  ['the sheet is back without its stamp, they wait', () => mendWithoutStamp('sheet')],
  ['project.json gave their path to another diagram', pathGivenAway],
];

describe('both questions name the contracts', () => {
  it.each(CONTRACTS_ONLY)('%s', async (_, make) => {
    const room = await make();
    const files = await room.world.snap();

    expect(await askBoth(room)).toEqual(bothName('contracts'));
    expect(await room.world.snap()).toEqual(files);
  });

  it('a delete of another diagram brought the entry back, the edit of the contracts is undone', async () => {
    const room = await enterRoom();

    editPart(room, 'contracts');
    await takeOut(room, []);
    expect(await room.session.remove(SCHEMA_Z.id)).toEqual({ ok: true });
    undo(room);

    expect(await askBoth(room, { isToProjects: true })).toEqual(bothName('contracts'));
  });
});

describe('autosave is on: one more try is refused before the question', () => {
  it.each([
    ['schema', { part: 'sheet', files: { [SHEET]: OTHER_SHEET } }],
    ['contracts', { part: 'contracts', files: { [CONTRACTS_PATH_X]: OTHER_CONTRACTS } }],
  ] as const)('the question names the %s', async (named, refusal) => {
    const room = await refuseThenUndo(refusal);

    room.autosave(true);
    expect(await askBoth(room, { autosave: true })).toEqual(bothName(named));
    expect(writesIn(room)).toEqual([]);
  });
});

interface UnderQuestion {
  gone: string[];
  want: { named: string; hasError: boolean; isContractsOnly: boolean };
}

const UNDER_QUESTION: [string, UnderQuestion][] = [
  [
    'the foreign sheet is gone: the contracts are named',
    { gone: [SHEET], want: { named: 'contracts', hasError: true, isContractsOnly: true } },
  ],
  [
    'nothing is gone: the diagram is named, now with the refusal',
    { gone: [], want: { named: 'schema', hasError: true, isContractsOnly: false } },
  ],
  [
    'both are gone: the words of the changes and no refusal',
    {
      gone: [SHEET, CONTRACTS_PATH_X],
      want: { named: 'changes', hasError: false, isContractsOnly: false },
    },
  ],
];

describe('a save under the open question changes what it names', () => {
  it.each(UNDER_QUESTION)('leaving, %s', async (_, { gone, want }) => {
    const room = await refuseBoth();

    await goAway(room);
    expect(namedOnLeave(room)).toBe('schema');
    await lay(room, Object.fromEntries(gone.map((file) => [file, null])));
    await room.save();

    await waitUntil(() =>
      expect({
        named: namedOnLeave(room),
        hasError: Boolean(question(room)?.error),
        isContractsOnly: question(room)?.hasRefusedContracts ?? false,
      }).toEqual(want),
    );
    await cancelLeave(room);
  });

  it.each(UNDER_QUESTION)('closing, %s', async (_, { gone, want }) => {
    const room = await refuseBoth();
    const closing = await askToClose(room);

    expect(closing.named()).toBe('schema');
    await lay(room, Object.fromEntries(gone.map((file) => [file, null])));
    await room.save();

    await waitUntil(() =>
      expect({
        named: closing.named(),
        hasError: Boolean(closing.guard.getState().error),
        isContractsOnly: closing.guard.getState().hasRefusedContracts ?? false,
      }).toEqual(want),
    );
    expect(closing.windowAsked).toEqual(['unsaved']);
    closing.guard.answer('discard');
    await waitUntil(() => expect(closing.request.state).toBe('closed'));
  });

  it('after both were written the window closes with no question', async () => {
    const room = await refuseBoth();

    await lay(room, { [SHEET]: null, [CONTRACTS_PATH_X]: null });
    await room.save();

    await expectClosesQuietly(room);
  });
});
