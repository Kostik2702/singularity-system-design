// The sheet changes again while its copy is being made, and one call that writes the sheet twice.
import { describe, expect, it } from 'vitest';
import {
  SCHEMA_A,
  SCHEMA_B,
  SHEET_FILE_A,
  sheetOf,
} from '@tests/storage/contracts/delete-schema-owner/documents';
import type { World } from '@tests/storage/contracts/delete-schema-owner/world';
import {
  FIRST_COPY,
  FOREIGN,
  FOREIGN_OF_SAME_LENGTH,
  OPENED,
  SECOND_COPY,
  SECOND_FOREIGN,
  THIRD_FOREIGN,
  changedSheet,
  copiesIn,
  duringCall,
  oneCopyOf,
  openSheet,
  outcomeOf,
  raw,
  rawOf,
} from './support';

const NEWER = changedSheet((doc) => Object.assign(doc, { formatVersion: 9 }));
const DAMAGED = changedSheet((doc) => Object.assign(doc, { nodes: 'broken' }));
const WITH_NOTE_EDGE = changedSheet(({ edges }) => {
  edges.push({ id: 'e_3', type: 'sync', from: { node: 'n_3' }, to: { node: 'n_1' } });
});

/** The save of an edit over the foreign version, `change` made while its copy is written. */
async function saveWhile(change: (world: World) => Promise<void>) {
  const { world, window } = await openSheet();

  await world.put('a.json', FOREIGN);
  const saved = await duringCall(
    world,
    { op: 'writeBytes' },
    { save: () => window.editAndSave(), change: () => change(world) },
  );

  return { world, window, saved };
}

const BOTH = { [FIRST_COPY]: raw(FOREIGN), [SECOND_COPY]: raw(SECOND_FOREIGN) };

describe('the sheet changes while it is copied', () => {
  it('a second version is copied too, and it is the one named', async () => {
    const { window } = await saveWhile((world) => world.put('a.json', SECOND_FOREIGN));

    expect(await outcomeOf(window)).toEqual({
      copies: BOTH,
      isOfWindow: true,
      named: [SECOND_COPY],
    });
  });

  it('a second version of the same length is copied too, and it is the one named', async () => {
    const { window } = await saveWhile((world) => world.put('a.json', FOREIGN_OF_SAME_LENGTH));

    expect(raw(FOREIGN_OF_SAME_LENGTH)).toHaveLength(raw(FOREIGN).length);
    expect(await outcomeOf(window)).toEqual({
      copies: { [FIRST_COPY]: raw(FOREIGN), [SECOND_COPY]: raw(FOREIGN_OF_SAME_LENGTH) },
      isOfWindow: true,
      named: [SECOND_COPY],
    });
  });

  it('a third version is not looked for', async () => {
    const { world, window } = await saveWhile(async (at) => {
      await at.put('a.json', SECOND_FOREIGN);
      const held = at.storage.hold('writeBytes');

      void held.reached.then(async () => {
        await at.put('a.json', THIRD_FOREIGN);
        held.release();
      });
    });

    expect(await outcomeOf(window)).toMatchObject({ copies: BOTH, isOfWindow: true });
    expect(world.readsOf(SCHEMA_A[1])).toBe(2);
  });

  it.each<[string, (world: World) => Promise<void>]>([
    ['the same version again', (world) => world.put('a.json', FOREIGN)],
    ['the sheet that was opened', (world) => world.put('a.json', OPENED)],
    ['no file', (world) => world.storage.inner.remove(world.path('a.json'))],
  ])('%s: one copy, and the sheet is written', async (_name, change) => {
    const { window } = await saveWhile(change);

    expect(await outcomeOf(window)).toEqual(oneCopyOf(FOREIGN));
  });

  it.each([
    ['another schema', sheetOf('sch_b'), 'schema_mismatch'],
    ['a newer version', NEWER, 'newer_version'],
  ])('%s stays, and the save is refused', async (_name, lying, code) => {
    const { world, window, saved } = await saveWhile((at) => at.put('a.json', lying));

    expect(saved).toMatchObject({
      ok: false,
      error: { code, path: world.path('a.json'), foreignAt: 'schema' },
    });
    expect(await rawOf(world)).toBe(raw(lying));
    expect({ copies: await copiesIn(world), named: window.named }).toEqual({
      copies: { [FIRST_COPY]: raw(FOREIGN) },
      named: [],
    });
  });
});

/** Another program gives A another file, with `lying` in it. */
async function moveTo(world: World, { file, lying }: { file: string; lying: string }) {
  await world.put(file, lying);
  await world.writeEntries([[SCHEMA_A[0], `schemas/${file}`], SCHEMA_B]);
}

/** `save` runs, and the file moves between its two reads of project.json. */
function movedMeanwhile<Result>(world: World, lying: string, save: () => Promise<Result>) {
  const written = { op: 'writeText', path: world.path('a.json') } as const;

  return duringCall(world, written, {
    save,
    change: () => moveTo(world, { file: 'moved.json', lying }),
  });
}

describe('one call writes the sheet twice, as the file moved under it', () => {
  it('the same foreign version in both places is copied once', async () => {
    const { world, window } = await openSheet();

    await world.put('a.json', FOREIGN);
    await movedMeanwhile(world, FOREIGN, () => window.editAndSave());

    expect(await outcomeOf(window, 'moved.json')).toEqual(oneCopyOf(FOREIGN));
    expect(await world.names()).not.toContain(SHEET_FILE_A);
  });

  it('the opened sheet in the new place stays known after it was not read', async () => {
    const { world, window } = await openSheet();

    world.storage.failOn('readBytes', { match: world.path('moved.json') });
    const refused = await movedMeanwhile(world, OPENED, () => window.editAndSave());

    await window.editAndSave();

    expect(refused).toMatchObject({ ok: false, error: { hasSchemaMoved: true } });
    expect(await outcomeOf(window, 'moved.json')).toMatchObject({ copies: {}, named: [] });
  });

  it('the opened sheet stays known though the save wrote over a landed try of its own', async () => {
    const { world, window } = await openSheet();

    world.storage.failOn('writeText', { match: world.path('a.json'), isAfterInner: true });
    await window.editAndSave();
    world.storage.failOn('readBytes', { match: world.path('moved.json') });
    const refused = await movedMeanwhile(world, OPENED, () => window.editAndSave());

    await window.editAndSave();

    expect(refused).toMatchObject({ ok: false, error: { hasSchemaMoved: true } });
    expect(await outcomeOf(window, 'moved.json')).toMatchObject({ copies: {}, named: [] });
  });

  it('the opened sheet stays known when the file moves again during the second write', async () => {
    const { world, window } = await openSheet();
    const second = { op: 'writeText', path: world.path('moved.json') } as const;
    const refused = await duringCall(world, second, {
      save: () => movedMeanwhile(world, OPENED, () => window.editAndSave()),
      change: () => moveTo(world, { file: 'again.json', lying: OPENED }),
    });

    await window.editAndSave();

    expect(refused).toMatchObject({ ok: false, error: { hasSchemaMoved: true } });
    expect(await outcomeOf(window, 'again.json')).toMatchObject({ copies: {}, named: [] });
  });

  it.each([
    ['the sheet that was opened', { lying: WITH_NOTE_EDGE, copies: [] }],
    ['a foreign version', { lying: FOREIGN, copies: [raw(FOREIGN)] }],
    ['a damaged sheet', { lying: DAMAGED, copies: [raw(DAMAGED)] }],
  ])('%s left there by a save of what is missing', async (_name, { lying, copies }) => {
    const { world, window } = await openSheet({ sheet: WITH_NOTE_EDGE });

    // A session drops the edge of a note when it opens the schema
    window.schema = { ...window.schema, edges: window.schema.edges.slice(0, 2) };
    await world.storage.inner.remove(world.path('a.json'));
    const left = await movedMeanwhile(world, lying, () => window.saveMissing());
    const kept = await rawOf(world, 'moved.json');

    await window.editAndSave();

    expect({ isOk: left.ok, kept }).toEqual({ isOk: true, kept: raw(lying) });
    expect(Object.values(await copiesIn(world))).toEqual(copies);
    expect(window.named).toHaveLength(copies.length);
  });

  it('a copy made before the file moved to a sheet that is left is named by the next save', async () => {
    const { world, window } = await openSheet();

    await world.put('a.json', '<<<<<<< HEAD\n');
    const left = await movedMeanwhile(world, OPENED, () => window.saveMissing());

    expect({ isOk: left.ok, named: window.named }).toEqual({ isOk: true, named: [] });
    await window.editAndSave();

    expect(await outcomeOf(window, 'moved.json')).toEqual(oneCopyOf('<<<<<<< HEAD\n'));
  });

  it('the copy of an earlier try beside the old name does not hide the moved file', async () => {
    const { world, window } = await openSheet();

    await world.put('a.json', FOREIGN);
    world.storage.failOn('writeText', { match: world.path('a.json') });
    await window.editAndSave();
    await world.storage.inner.remove(world.path('a.json'));
    await moveTo(world, { file: 'moved.json', lying: FOREIGN });
    await window.editAndSave();
    const { copies, isOfWindow, named } = await outcomeOf(window, 'moved.json');

    expect({ isOfWindow, copied: new Set(Object.values(copies)) }).toEqual({
      isOfWindow: true,
      copied: new Set([raw(FOREIGN)]),
    });
    expect(named).toHaveLength(1);
    expect(copies).toHaveProperty([named[0] ?? '']);
  });
});
