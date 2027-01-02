// @vitest-environment node
// What the scenarios do not say: "Redo" round the question, another diagram beside a marked one, a new diagram, and a
// mark that must not outlive the save that mended the disk.
import { afterEach, describe, expect, it } from 'vitest';
import {
  CONTRACTS_PATH_X,
  OTHER_CONTRACTS,
  OTHER_SHEET,
  SCHEMA_X,
  SCHEMA_Z,
  SHEET,
  cleanUp,
  editPart,
  enterRoom,
  lay,
  question,
  redo,
  refuseThenUndo,
  shownNames,
  undo,
  waitUntil,
} from '@tests/editor/undo-after-refusal/support';
import type { Room } from '@tests/editor/undo-after-refusal/support';
import {
  askBoth,
  askToClose,
  bothName,
  cancelLeave,
  failWrite,
  goAway,
  loseRecordOnly,
  namedOnLeave,
  refuseContracts,
  refuseContractsEditSheet,
  refuseSheet,
  saveLostRefused,
} from './support';

afterEach(cleanUp);

async function openAfterDiscard(room: Room, id: string): Promise<void> {
  room.session.select(id);
  await waitUntil(() => expect(question(room)).not.toBeNull());
  room.session.answerLeave('discard');
  await waitUntil(() => expect(room.open().schemaId).toBe(id));
}

describe('"Redo" brings the refused edit back', () => {
  it.each([
    ['schema', refuseSheet],
    ['contracts', refuseContracts],
  ] as const)(
    'between two questions, %s: the part is named with the edit and without it',
    async (named, make) => {
      const room = await make();
      const first = await askBoth(room);

      redo(room);
      const second = await askBoth(room);

      undo(room);

      expect({ first, second, third: await askBoth(room) }).toEqual({
        first: bothName(named),
        second: bothName(named),
        third: bothName(named),
      });
    },
  );

  it('under the open question: the diagram is named also after the next refused save', async () => {
    const room = await refuseSheet();

    await goAway(room);
    redo(room);
    await room.save();
    await waitUntil(() => expect(question(room)?.error).toBeTruthy());
    expect({ names: shownNames(room), named: namedOnLeave(room) }).toEqual({
      names: ['mine', 'Ledger', 'Books'],
      named: 'schema',
    });
    await cancelLeave(room);
    undo(room);
    const closing = await askToClose(room);

    redo(room);
    await room.save();
    await waitUntil(() => expect(closing.guard.getState().error).toBeTruthy());
    expect(closing.named()).toBe('schema');
    closing.guard.answer('cancel');
  });

  it('the sheet beside refused contracts: both, the contracts, both again', async () => {
    const room = await refuseContractsEditSheet();
    const first = await askBoth(room);

    undo(room);
    const second = await askBoth(room);

    redo(room);

    expect({ first, second, third: await askBoth(room) }).toEqual({
      first: bothName('contracts_with_sheet_edit'),
      second: bothName('contracts'),
      third: bothName('contracts_with_sheet_edit'),
    });
  });
});

describe('another diagram is open after a marked one', () => {
  it('an edit of it is a change, and its own refusal names it', async () => {
    const room = await refuseSheet();

    await openAfterDiscard(room, SCHEMA_Z.id);
    editPart(room, 'sheet', 'of Z');
    const closing = await askToClose(room);
    const withEdit = closing.named();

    closing.guard.answer('cancel');
    await lay(room, { [SCHEMA_Z.file]: OTHER_SHEET });
    await room.save();
    undo(room);
    const refused = await askToClose(room);

    expect({ withEdit, refused: refused.named() }).toEqual({
      withEdit: 'changes',
      refused: 'schema',
    });
    refused.guard.answer('cancel');
  });

  it('contracts refused beside an edit of the sheet are not named for the next diagram', async () => {
    const room = await refuseContractsEditSheet();

    await openAfterDiscard(room, SCHEMA_Z.id);
    editPart(room, 'sheet', 'of Z');
    const closing = await askToClose(room);

    expect(closing.named()).toBe('changes');
    closing.guard.answer('cancel');
  });

  it('the marked one is opened again from a mended disk: its edit is a change', async () => {
    const room = await enterRoom();
    const own = await room.world.get(SHEET);

    await refuseThenUndo({ part: 'sheet', files: { [SHEET]: OTHER_SHEET }, room });
    await openAfterDiscard(room, SCHEMA_Z.id);
    await lay(room, { [SHEET]: own });
    room.session.select(SCHEMA_X.id);
    await waitUntil(() => expect(room.open().schemaId).toBe(SCHEMA_X.id));
    await waitUntil(() => expect(room.session.getSnapshot().isBusy).toBe(false));
    editPart(room, 'sheet');

    expect(await askBoth(room)).toEqual(bothName('changes'));
  });
});

describe('the question about a new diagram', () => {
  it.each([
    ['schema', refuseSheet],
    ['contracts', refuseContracts],
    ['contracts_with_sheet_edit', refuseContractsEditSheet],
  ] as const)(
    'names the %s, "Cancel" keeps it, "Don\'t save" opens the new one',
    async (named, make) => {
      const room = await make();
      const cancelled = room.session.create('First');

      await waitUntil(() => expect(question(room)).not.toBeNull());
      const first = namedOnLeave(room);

      await cancelLeave(room);
      await cancelled;
      expect(room.open().schemaId).toBe(SCHEMA_X.id);
      const creation = room.session.create('Second');

      await waitUntil(() => expect(question(room)).not.toBeNull());
      const second = namedOnLeave(room);

      room.session.answerLeave('discard');
      await creation;

      expect({ first, second, open: room.editor().schema.name }).toEqual({
        first: named,
        second: named,
        open: 'Second',
      });
    },
  );
});

describe('the disk refuses with no part owed to it before', () => {
  it('only the record of a lost diagram is missing: the contracts kept as they lie are not named', async () => {
    const room = await enterRoom();
    const files = await room.world.snap();

    await loseRecordOnly(room);
    failWrite(room);
    await saveLostRefused(room);
    failWrite(room);
    await room.save();

    expect(room.status()).toBe('error');
    expect((await room.world.snap())[CONTRACTS_PATH_X]).toBe(files[CONTRACTS_PATH_X]);
    expect(await askBoth(room)).toEqual(bothName('changes'));
  });
});

describe('the mark ends with the save that mends the disk', () => {
  it.each([
    ['sheet', { file: SHEET, foreign: OTHER_SHEET }],
    ['contracts', { file: CONTRACTS_PATH_X, foreign: OTHER_CONTRACTS }],
  ] as const)(
    '%s: a later lag with a broken disk speaks of the changes',
    async (part, { file, foreign }) => {
      const room = await refuseThenUndo({ part, files: { [file]: foreign } });

      await lay(room, { [file]: null });
      await room.save();
      expect(room.status()).toBe('saved');
      editPart(room, part);

      room.calls.before('writeText', file, () => {
        undo(room);
        failWrite(room, file);
      });

      await room.save();
      expect(room.status()).toBe('error');

      expect(await askBoth(room)).toEqual(bothName('changes'));
    },
  );

  it('the sheet is mended, the contracts are not: the contracts are named next', async () => {
    const room = await refuseSheet();

    await lay(room, { [SHEET]: null, [CONTRACTS_PATH_X]: OTHER_CONTRACTS });
    editPart(room, 'contracts');
    await room.save();
    undo(room);
    await room.save();

    expect(await askBoth(room)).toEqual(bothName('contracts'));
  });
});
