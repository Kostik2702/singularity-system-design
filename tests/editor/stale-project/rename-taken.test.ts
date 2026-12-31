// @vitest-environment node
// X is open and is renamed, its entry is gone, and another program gives x.json away between two readings of it. What
// the person sees: the refusal, the bar, and what "Save the schema" does.
import { describe, expect, it } from 'vitest';
import { isLostBarShown } from '@/features/editor/screen/project-session';
import { contractsOf, part, schemaOf, toJsonText } from '@tests/storage/stale-project/support';
import {
  SCHEMA_D,
  SCHEMA_X,
  CONTRACTS_PATH_X,
  SCHEMA_Z,
  afterRead,
  createRoom,
  undo,
  whole,
} from './loss';
import type { Stage } from './loss';
import { allWrites } from './move';
import { waitUntil } from './stage';

function yOf(more: object = {}) {
  return toJsonText({ ...schemaOf('sch_y', 'y'), ...more });
}

function listY(stage: Stage) {
  return stage.world.edit((all) => [...all, { id: 'sch_y', file: SCHEMA_X.file, name: 'y' }]);
}

function isBarShown(stage: Stage) {
  return isLostBarShown(stage.session.getSnapshot(), { isAutosaveOn: false });
}

function list(stage: Stage) {
  return stage.session.getSnapshot().project.manifest.schemas.map((entry) => entry.id);
}

interface Reading {
  content: string | null;
  code: string;
  isStanding: boolean;
}

type Row = [nth: number, what: string, reading: Reading];

const ROWS: Row[] = [
  [1, 'Y with an entry', { content: yOf(), code: 'schema_not_found', isStanding: true }],
  [1, 'Y', { content: yOf(), code: 'schema_not_found', isStanding: true }],
  [2, 'Y with an entry', { content: yOf(), code: 'schema_not_found', isStanding: true }],
  [2, 'Y', { content: yOf(), code: 'schema_not_found', isStanding: true }],
  [2, 'Y with a BOM', { content: `\uFEFF${yOf()}`, code: 'schema_not_found', isStanding: true }],
  [
    2,
    'Y of a newer version',
    { content: yOf({ formatVersion: 999 }), code: 'schema_not_found', isStanding: true },
  ],
  [2, 'nothing', { content: null, code: 'not_found', isStanding: true }],
  [
    2,
    'a sheet without an id',
    { content: toJsonText({ formatVersion: 1 }), code: 'corrupt', isStanding: false },
  ],
  [2, 'a text that is no JSON', { content: '<<<<<<< HEAD', code: 'corrupt', isStanding: false }],
  [2, 'an empty file', { content: '', code: 'corrupt', isStanding: false }],
  [
    2,
    'X of a newer version',
    {
      content: toJsonText({ ...schemaOf(SCHEMA_X.id, SCHEMA_X.name), formatVersion: 999 }),
      code: 'newer_version',
      isStanding: false,
    },
  ],
];

describe('X is open, its entry is gone, x.json is changed while it is renamed', () => {
  it.each(ROWS)('after the reading %i: %s', async (nth, what, { content, code, isStanding }) => {
    const stage = await createRoom();

    await stage.dropEntry();
    let lay: Record<string, string> = {};
    const hook = afterRead(stage.storage, { file: SCHEMA_X.file, nth }, async () => {
      if (content === null) {
        await stage.world.remove(SCHEMA_X.file);
      } else {
        await stage.world.put(SCHEMA_X.file, content);
      }

      if (what === 'Y with an entry') {
        await listY(stage);
      }

      lay = await stage.world.snap();
    });
    const answer = await stage.session.rename(SCHEMA_X.id, 'New');

    expect(hook.fired()).toBe(true);
    expect(await stage.world.snap()).toEqual(lay);
    expect(answer).toMatchObject({ ok: false, error: { code } });
    expect(allWrites(stage)).toEqual([]);
    expect(isBarShown(stage)).toBe(isStanding);

    if (!isStanding) {
      return;
    }

    stage.session.saveLost();
    const file = content === null ? SCHEMA_X.file : 'schemas/x-2.json';

    await waitUntil(async () => expect(await stage.world.fileOf(SCHEMA_X.id)).toBe(file));
    await waitUntil(() => expect(stage.status()).toBe('saved'));
    await whole(stage, { file });

    if (content !== null) {
      expect((await stage.world.snap())[SCHEMA_X.file]).toBe(lay[SCHEMA_X.file]);
    }

    if (what === 'Y with an entry') {
      expect(await stage.world.fileOf('sch_y')).toBe(SCHEMA_X.file);
    }

    expect(isBarShown(stage)).toBe(false);
  });
});

describe('not X alone is lost, or another schema is renamed', () => {
  it('X, Z and D are lost, Y comes while z.json is looked for', async () => {
    const stage = await createRoom();

    await stage.world.edit(() => []);

    for (const file of [SCHEMA_Z.file, SCHEMA_D.file]) {
      await stage.world.remove(file);
    }

    let lay: Record<string, string> = {};

    stage.storage.before({ op: 'readBytes', ends: SCHEMA_Z.file, nth: 1 }, async () => {
      await stage.world.put(SCHEMA_X.file, yOf());
      await stage.world.put(CONTRACTS_PATH_X, toJsonText(contractsOf('sch_y')));
      await listY(stage);
      lay = await stage.world.snap();
    });

    expect(await stage.session.rename(SCHEMA_X.id, 'New')).toMatchObject({
      ok: false,
      error: { code: 'schema_not_found' },
    });
    expect(lay[SCHEMA_X.file]).toBeDefined();
    expect(await stage.world.snap()).toEqual(lay);
    expect([...stage.session.getSnapshot().removed].sort()).toEqual([
      SCHEMA_D.id,
      SCHEMA_X.id,
      SCHEMA_Z.id,
    ]);
    // The open one stays in the list
    expect(list(stage)).toEqual([SCHEMA_X.id]);
    expect(isBarShown(stage)).toBe(true);
    stage.session.saveLost();
    await waitUntil(async () =>
      expect(await stage.world.fileOf(SCHEMA_X.id)).toBe('schemas/x-2.json'),
    );
    await waitUntil(() => expect(stage.status()).toBe('saved'));
    await whole(stage, { file: 'schemas/x-2.json' });
    expect(part(await stage.world.snap(), [SCHEMA_X.file, CONTRACTS_PATH_X])).toEqual(
      part(lay, [SCHEMA_X.file, CONTRACTS_PATH_X]),
    );
  });

  it('Z is lost and renamed, X is open and in the project', async () => {
    const stage = await createRoom();

    await stage.world.edit((all) => all.filter((entry) => entry.id !== SCHEMA_Z.id));
    let lay: Record<string, string> = {};
    const hook = afterRead(stage.storage, { file: SCHEMA_Z.file, nth: 2 }, async () => {
      await stage.world.put(SCHEMA_Z.file, yOf());
      lay = await stage.world.snap();
    });

    expect(await stage.session.rename(SCHEMA_Z.id, 'New')).toMatchObject({
      ok: false,
      error: { code: 'schema_not_found' },
    });
    expect(hook.fired()).toBe(true);
    expect(await stage.world.snap()).toEqual(lay);
    expect([...stage.session.getSnapshot().removed]).toEqual([SCHEMA_Z.id]);
    expect(list(stage)).toEqual([SCHEMA_X.id, SCHEMA_D.id]);
    expect(isBarShown(stage)).toBe(false);
  });
});

interface UndoneWrite {
  edit: (stage: Stage) => void;
  first: string[];
  next: string[];
}

/** The lists were recorded by this very file, before saves learned to find a moved schema or asked for marks. */
describe('X is in its place: the calls are what they were, with "Undo" in the middle too', () => {
  const [look, put] = ['readText project.json', 'writeText project.json'];
  const [seen, sheet, contracts, mark] = [
    'readBytes schemas/x.json',
    'writeText schemas/x.json',
    'writeText schemas/x.contracts.json',
    'fileMark schemas/x.contracts.json',
  ];
  const sheetSteps = [look, seen, sheet, look, put];
  const contractsSteps = [look, seen, mark, contracts, mark, look, put];

  it.each<[string, UndoneWrite]>([
    // "Undo" leaves the disk behind the window, so the same save writes the part once more
    [
      'the sheet',
      { edit: (stage) => stage.move(50), first: [...sheetSteps, ...sheetSteps], next: [] },
    ],
    [
      'the contracts',
      {
        edit: (stage) => stage.retitle('t1'),
        first: [...contractsSteps, ...contractsSteps],
        next: [],
      },
    ],
    [
      'a reversal',
      { edit: (stage) => stage.reverse(), first: [...contractsSteps, ...contractsSteps], next: [] },
    ],
  ])('%s, undone while it is written', async (_, { edit, first, next }) => {
    const stage = await createRoom();

    edit(stage);
    stage.storage.before({ op: 'readText', ends: 'project.json', nth: 1 }, () => undo(stage));
    await stage.save();
    expect(stage.calls()).toEqual(first);
    stage.storage.log = [];
    await stage.save();
    expect(stage.calls()).toEqual(next);
    await whole(stage);
  });

  it('X is renamed, an edit is undone meanwhile', async () => {
    const stage = await createRoom();

    stage.retitle('t1');
    stage.storage.before({ op: 'readText', ends: 'project.json', nth: 1 }, () => undo(stage));
    expect(await stage.session.rename(SCHEMA_X.id, 'New')).toEqual({ ok: true });
    expect(stage.calls()).toEqual([seen, look, sheet, look, put]);
    expect(stage.status()).toBe('saved');
  });
});
