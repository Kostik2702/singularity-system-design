// A call of the storage fails on the way: the foreign file is never lost, and its copy is made and named once.
import { describe, expect, it } from 'vitest';
import {
  FIRST_COPY,
  FOREIGN,
  FOREIGN_OF_SAME_LENGTH,
  SECOND_COPY,
  SECOND_FOREIGN,
  copiesIn,
  oneCopyOf,
  openSheet,
  outcomeOf,
  raw,
  rawOf,
} from './support';

describe('the sheet cannot be compared or copied', () => {
  it.each([
    ['the sheet is not read', { op: 'readBytes', at: 'schemas/a.json' }],
    ['the folder is not listed', { op: 'list', at: 'schemas' }],
    ['the copy is not written', { op: 'writeBytes', at: `schemas/${FIRST_COPY}` }],
  ] as const)('%s: nothing is written, the next save copies once', async (_name, { op, at }) => {
    const { world, window } = await openSheet();
    const path = `${world.dir}/${at}`;

    await world.put('a.json', FOREIGN);
    world.storage.failOn(op, { match: (called) => called === path });
    const refused = await window.editAndSave();

    expect(refused).toMatchObject({ ok: false, error: { code: 'io', path } });
    expect(await rawOf(world)).toBe(raw(FOREIGN));
    expect({ copies: await copiesIn(world), named: window.named }).toEqual({
      copies: {},
      named: [],
    });
    await window.save();

    expect(await outcomeOf(window)).toEqual(oneCopyOf(FOREIGN));
  });

  it('the second read is refused: the copy stays and is taken by the next save', async () => {
    const { world, window } = await openSheet();

    await world.put('a.json', FOREIGN);
    const held = world.storage.hold('writeBytes');
    const saving = window.editAndSave();

    await held.reached;
    world.storage.failOn('readBytes', { match: world.path('a.json') });
    held.release();
    const refused = await saving;

    expect(refused).toMatchObject({ ok: false, error: { code: 'io', path: world.path('a.json') } });
    expect(await rawOf(world)).toBe(raw(FOREIGN));
    expect({ copies: await copiesIn(world), named: window.named }).toEqual({
      copies: { [FIRST_COPY]: raw(FOREIGN) },
      named: [],
    });
    await window.save();

    expect(await outcomeOf(window)).toEqual(oneCopyOf(FOREIGN));
  });
});

describe('the copy is made and the write is refused', () => {
  it.each([
    ['the same edit twice', { times: 2, isEdited: false }],
    ['a new edit each of three times', { times: 3, isEdited: true }],
  ])('%s: one copy, named when the sheet lands', async (_name, { times, isEdited }) => {
    const { world, window } = await openSheet();

    await world.put('a.json', FOREIGN);
    world.storage.failOn('writeText', { match: world.path('a.json'), times });
    window.edit();

    for (let i = 0; i < times; i += 1) {
      const refused = await window.save();

      expect(refused.ok).toBe(false);

      if (isEdited) {
        window.edit();
      }
    }

    expect(window.named).toEqual([]);
    await window.save();

    expect(await outcomeOf(window)).toEqual(oneCopyOf(FOREIGN));
  });

  it('a write that landed with an error is not copied by its repeat', async () => {
    const { world, window } = await openSheet();

    await world.put('a.json', FOREIGN);
    world.storage.failOn('writeText', { match: world.path('a.json'), isAfterInner: true });
    await window.editAndSave();
    await window.editAndSave();

    expect(await outcomeOf(window)).toEqual(oneCopyOf(FOREIGN));
  });

  it('project.json refused twice: the copy is named by the first try alone', async () => {
    const { world, window } = await openSheet();

    await world.put('a.json', FOREIGN);
    world.storage.failOn('writeText', { match: world.manifest, times: 2 });
    const first = await window.editAndSave();

    expect(first).toMatchObject({ ok: false, error: { isSchemaWritten: true } });
    expect(await outcomeOf(window)).toEqual(oneCopyOf(FOREIGN));
    await window.save();
    await window.save();

    expect(await outcomeOf(window)).toEqual(oneCopyOf(FOREIGN));
  });

  it('project.json with conflict markers: the sheet is written and the copy is named', async () => {
    const { world, window } = await openSheet();

    await world.put('a.json', FOREIGN);
    await world.storage.inner.writeText(world.manifest, '<<<<<<< HEAD\n');
    const saved = await window.editAndSave();

    expect(saved).toMatchObject({ ok: false, error: { isSchemaWritten: true } });
    expect(await outcomeOf(window)).toEqual(oneCopyOf(FOREIGN));
  });

  it('the ready copy was erased: it is made anew', async () => {
    const { world, window } = await openSheet();

    await world.put('a.json', FOREIGN);
    world.storage.failOn('writeText', { match: world.path('a.json') });
    await window.editAndSave();
    await world.storage.inner.remove(world.path(FIRST_COPY));
    await window.save();

    expect(await outcomeOf(window)).toEqual(oneCopyOf(FOREIGN));
  });

  it('a version of the same length came before the repeat: it gets a copy of its own', async () => {
    const { world, window } = await openSheet();

    await world.put('a.json', FOREIGN);
    world.storage.failOn('writeText', { match: world.path('a.json') });
    const refused = await window.editAndSave();

    await world.put('a.json', FOREIGN_OF_SAME_LENGTH);
    await window.save();

    expect(refused.ok).toBe(false);
    expect(await outcomeOf(window)).toEqual({
      copies: { [FIRST_COPY]: raw(FOREIGN), [SECOND_COPY]: raw(FOREIGN_OF_SAME_LENGTH) },
      isOfWindow: true,
      named: [SECOND_COPY],
    });
  });

  it('another file took the name of the ready copy: it stays, and the copy is made beside it', async () => {
    const { world, window } = await openSheet();

    await world.put('a.json', FOREIGN);
    world.storage.failOn('writeText', { match: world.path('a.json') });
    await window.editAndSave();
    await world.put(FIRST_COPY, SECOND_FOREIGN);
    await window.save();

    expect(await outcomeOf(window)).toEqual({
      copies: { [FIRST_COPY]: raw(SECOND_FOREIGN), [SECOND_COPY]: raw(FOREIGN) },
      isOfWindow: true,
      named: [SECOND_COPY],
    });
  });
});
