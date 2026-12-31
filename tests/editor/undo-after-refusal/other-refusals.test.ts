// @vitest-environment node
// Refusals that say nothing of a file of somebody else: alone they do not outlive "Undo", after such a file they only
// change the reason.
import { afterEach, describe, expect, it } from 'vitest';
import {
  CONTRACTS_PATH_X,
  MANIFEST,
  NAMES,
  OTHER_CONTRACTS,
  OTHER_SHEET,
  PLACES,
  SAVED,
  SHEET,
  cleanUp,
  editPart,
  enterRoom,
  expectAsksToClose,
  expectClosesQuietly,
  lay,
  refuseThenUndo,
  toldBy,
  undo,
  writtenNames,
} from './support';
import type { EditedPart, Room } from './support';

afterEach(cleanUp);

type Harm = (room: Room) => Promise<void> | void;

const MARKS = '<<<<<<< HEAD\n{}';

async function rewriteManifest(room: Room, change: object): Promise<void> {
  const manifest = JSON.parse(await room.world.get(MANIFEST)) as object;

  await room.world.put(MANIFEST, JSON.stringify({ ...manifest, ...change }));
}

function takeFolder(room: Room): Promise<void> {
  return rewriteManifest(room, { id: 'prj_other' });
}

function breakManifest(room: Room): Promise<void> {
  return lay(room, { [MANIFEST]: MARKS });
}

function failCall(op: 'readBytes' | 'writeText', file: string): Harm {
  return (room) => room.calls.failNext(op, file);
}

const HARMS: [string, { part: EditedPart; harm: Harm; code: string }][] = [
  ['the sheet cannot be read', { part: 'sheet', harm: failCall('readBytes', SHEET), code: 'io' }],
  [
    'the sheet cannot be written',
    { part: 'sheet', harm: failCall('writeText', SHEET), code: 'io' },
  ],
  [
    'the contracts cannot be read',
    { part: 'contracts', harm: failCall('readBytes', CONTRACTS_PATH_X), code: 'io' },
  ],
  [
    'the contracts cannot be written',
    { part: 'contracts', harm: failCall('writeText', CONTRACTS_PATH_X), code: 'io' },
  ],
  ['the folder is taken, the sheet', { part: 'sheet', harm: takeFolder, code: 'project_mismatch' }],
  [
    'the folder is taken, the contracts',
    { part: 'contracts', harm: takeFolder, code: 'project_mismatch' },
  ],
  [
    'a newer project.json',
    {
      part: 'sheet',
      harm: (room) => rewriteManifest(room, { formatVersion: 99 }),
      code: 'manifest_unreadable',
    },
  ],
  [
    'project.json is broken, the contracts',
    { part: 'contracts', harm: breakManifest, code: 'manifest_unreadable' },
  ],
];

describe('the refusal alone is forgotten with the edit', () => {
  it.each(HARMS)('%s', async (what, { part, harm, code }) => {
    const room = await enterRoom();

    // Read only when the window does not know what lies there
    if (what === 'the contracts cannot be read') {
      await room.world.put(CONTRACTS_PATH_X, `${await room.world.get(CONTRACTS_PATH_X)}\n`);
    }

    await harm(room);
    editPart(room, part);
    await room.save();
    expect({ status: room.status(), code: room.error() }).toEqual({ status: 'error', code });
    undo(room);

    expect(toldBy(room)).toEqual(SAVED);
    await expectClosesQuietly(room);
  });
});

describe('the part was written, or gone, before the refusal: it stays unsaved as before', () => {
  it.each<[string, { part: EditedPart; harm: Harm }]>([
    [
      'the sheet, the stamp is refused by the disk',
      { part: 'sheet', harm: failCall('writeText', MANIFEST) },
    ],
    ['the sheet, project.json is broken', { part: 'sheet', harm: breakManifest }],
    [
      'the contracts, the stamp is refused by the disk',
      { part: 'contracts', harm: failCall('writeText', MANIFEST) },
    ],
    [
      'the contracts, the sheet is gone and cannot be put back',
      {
        part: 'contracts',
        harm: async (room) => {
          await lay(room, { [SHEET]: null });
          room.calls.failNext('writeText', SHEET);
        },
      },
    ],
  ])('%s', async (_, { part, harm }) => {
    const room = await enterRoom();
    const manifest = await room.world.get(MANIFEST);

    await harm(room);
    editPart(room, part);
    await room.save();
    expect(room.status()).toBe('error');
    undo(room);
    expect(room.status()).toBe('error');
    await lay(room, { [MANIFEST]: manifest });
    await room.save();

    expect(toldBy(room)).toEqual(SAVED);
    expect(await writtenNames(room)).toEqual(NAMES);
    expect(await room.titles()).toEqual({ e1: ['c1'] });
  });
});

const AFTER: [string, { part: EditedPart; harm: Harm; code: string }][] = [
  ['the sheet, then `io`', { part: 'sheet', harm: failCall('readBytes', SHEET), code: 'io' }],
  [
    'the sheet, then the folder is taken',
    { part: 'sheet', harm: takeFolder, code: 'project_mismatch' },
  ],
  [
    'the contracts, then `io`',
    { part: 'contracts', harm: failCall('readBytes', CONTRACTS_PATH_X), code: 'io' },
  ],
  [
    'the contracts, then a broken project.json',
    { part: 'contracts', harm: breakManifest, code: 'manifest_unreadable' },
  ],
  [
    'the contracts, then the folder is taken',
    { part: 'contracts', harm: takeFolder, code: 'project_mismatch' },
  ],
];

describe('after a file of somebody else the reason changes, the error stays', () => {
  it.each(AFTER)('%s', async (_, { part, harm, code }) => {
    const files = { [PLACES[part]]: part === 'sheet' ? OTHER_SHEET : OTHER_CONTRACTS };
    const room = await refuseThenUndo({ part, files });
    const manifest = await room.world.get(MANIFEST);

    await harm(room);
    await room.save();

    expect(toldBy(room)).toMatchObject({ status: 'error', code, isUnsaved: true });
    await expectAsksToClose(room);
    await lay(room, { [MANIFEST]: manifest, [PLACES[part]]: null });
    await room.save();

    expect(toldBy(room)).toEqual(SAVED);
    expect(await writtenNames(room)).toEqual(NAMES);
    expect(await room.titles()).toEqual({ e1: ['c1'] });
  });
});
