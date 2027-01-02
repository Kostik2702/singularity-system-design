// @vitest-environment node
// The session of a project where contracts lie in place of the sheet of a diagram: its deletion says nothing of them,
// the edits of a diagram deleted while it is open come back nowhere, and a save over them is refused.
import { afterEach, describe, expect, it } from 'vitest';
import {
  OTHER_CONTRACTS,
  SCHEMA_X,
  SCHEMA_Z,
  SHEET,
  cleanUp,
  createCall,
  dropEntry,
  enterRoom,
  fileOf,
  lay,
  latin,
  nameNode,
  refusedWith,
  shownNames,
  toldBy,
  waitUntil,
} from '@tests/editor/undo-after-refusal/support';
import type { Room } from '@tests/editor/undo-after-refusal/support';
import { sheetOf } from '@tests/editor/contracts-outside/support';

afterEach(cleanUp);

const ORPHAN = fileOf({ z1: [createCall('z')] }, 'sch_gone');

async function openOther(room: Room): Promise<void> {
  room.session.select(SCHEMA_Z.id);
  await waitUntil(() => expect(room.open().schemaId).toBe(SCHEMA_Z.id));
}

function listed(room: Room): string[] {
  return room.session.getSnapshot().project.manifest.schemas.map(({ id }) => id);
}

describe('X is deleted while another diagram is open', () => {
  it.each([
    ['contracts of a diagram outside the project', { content: ORPHAN, notice: null }],
    ['contracts of the open diagram', { content: OTHER_CONTRACTS, notice: null }],
    [
      'the sheet of the open diagram',
      {
        content: sheetOf(['e1'], SCHEMA_Z.id),
        notice: {
          kind: 'deletedFileKept',
          name: SCHEMA_X.name,
          ownerId: SCHEMA_Z.id,
          owner: SCHEMA_Z.name,
          file: 'z.json',
        },
      },
    ],
  ])('%s in place of its sheet', async (_, { content, notice }) => {
    const room = await enterRoom();

    await openOther(room);
    await lay(room, { [SHEET]: content });
    const answer = await room.session.remove(SCHEMA_X.id);

    expect(answer).toEqual({ ok: true });
    expect(listed(room)).toEqual([SCHEMA_Z.id]);
    expect(room.notice()).toEqual(
      notice === null ? null : { ...notice, path: room.world.path(SHEET) },
    );
    expect(await room.disk(SHEET)).toBe(latin(content));
  });
});

describe('the open X with an unsaved edit is deleted over contracts of a diagram outside', () => {
  it.each([
    ['autosave off', false],
    ['autosave on', true],
  ])('%s: the edit goes with X, the contracts stay', async (_, autosave) => {
    const room = await enterRoom();

    await lay(room, { [SHEET]: ORPHAN });
    nameNode(room, 'mine');
    room.autosave(autosave);
    const answer = await room.session.remove(SCHEMA_X.id);

    await waitUntil(() => expect(room.open().schemaId).toBe(SCHEMA_Z.id));
    room.dispatch({ type: 'updateNode', id: 'n_1', patch: { name: 'of Z' } });
    await room.save();

    expect({ answer, status: room.status(), notice: room.notice() }).toEqual({
      answer: { ok: true },
      status: 'saved',
      notice: null,
    });
    expect({
      lying: await room.disk(SHEET),
      entries: await room.world.places(),
      names: await room.world.names(),
    }).toEqual({
      lying: latin(ORPHAN),
      entries: [[SCHEMA_Z.id, SCHEMA_Z.file]],
      names: ['x.json', 'z.contracts.json', 'z.json'],
    });
  });
});

it('git brings the entry of the open X back without its sheet: refused, the edit stays', async () => {
  const room = await enterRoom();
  const entries = await room.world.entries();

  await lay(room, { [SHEET]: ORPHAN });
  await dropEntry(room);
  await room.world.edit(() => entries);
  nameNode(room, 'mine');
  await room.save();

  expect(toldBy(room)).toEqual(refusedWith('schema_mismatch', SHEET));
  expect(shownNames(room)[0]).toBe('mine');
  expect(await room.disk(SHEET)).toBe(latin(ORPHAN));
});
