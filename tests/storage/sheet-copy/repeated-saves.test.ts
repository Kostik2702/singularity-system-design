// Saves one after another, renames between them, and a second window over the same files.
import { describe, expect, it } from 'vitest';
import {
  FIRST_COPY,
  FOREIGN,
  NO_COPY,
  OPENED,
  SECOND_COPY,
  SECOND_FOREIGN,
  changedSheet,
  copiesIn,
  oneCopyOf,
  openSheet,
  openWindow,
  outcomeOf,
  raw,
  rawOf,
} from './support';

describe('as many copies as foreign versions written over', () => {
  it('one version and five saves give one copy', async () => {
    const { world, window } = await openSheet();

    await world.put('a.json', FOREIGN);

    for (let i = 0; i < 5; i += 1) {
      await window.editAndSave();
    }

    expect(await outcomeOf(window)).toEqual(oneCopyOf(FOREIGN));
  });

  it.each([
    ['another version', FOREIGN, SECOND_FOREIGN],
    ['the same version put back', FOREIGN, FOREIGN],
    ['the sheet as it was opened', FOREIGN, OPENED],
  ])('%s after a save gives a second copy', async (_name, first, second) => {
    const { world, window } = await openSheet();

    await world.put('a.json', first);
    await window.editAndSave();
    await world.put('a.json', second);
    await window.editAndSave();

    expect(await outcomeOf(window)).toEqual({
      copies: { [FIRST_COPY]: raw(first), [SECOND_COPY]: raw(second) },
      isOfWindow: true,
      named: [FIRST_COPY, SECOND_COPY],
    });
  });

  it('two versions before one save: only the last one is there to copy', async () => {
    const { world, window } = await openSheet();

    await world.put('a.json', FOREIGN);
    await world.put('a.json', SECOND_FOREIGN);
    await window.editAndSave();

    expect(await outcomeOf(window)).toEqual(oneCopyOf(SECOND_FOREIGN));
  });
});

describe('a rename of the open schema', () => {
  it('alone gives no copy', async () => {
    const { window } = await openSheet();

    await window.rename('Stock');
    await window.editAndSave();

    expect(await outcomeOf(window)).toEqual(NO_COPY);
  });

  it('over a foreign version: the copy has everything of it under the new name', async () => {
    const { world, window } = await openSheet();

    await world.put('a.json', FOREIGN);
    await window.rename('Stock');
    await window.editAndSave();
    const copies = await copiesIn(world);
    const copied: unknown = JSON.parse(copies[FIRST_COPY] ?? '');

    expect(Object.keys(copies)).toEqual([FIRST_COPY]);
    expect(copied).toEqual({ ...JSON.parse(FOREIGN.slice(1)), name: 'Stock' });
  });

  it('before the foreign version: the copy is that file byte for byte', async () => {
    const { world, window } = await openSheet();

    await window.rename('Stock');
    await world.put('a.json', FOREIGN);
    await window.editAndSave();

    expect(await outcomeOf(window)).toEqual(oneCopyOf(FOREIGN));
  });

  it('refused by project.json and rolled back: the copy is the file byte for byte', async () => {
    const { world, window } = await openSheet();

    await world.put('a.json', FOREIGN);
    world.storage.failOn('writeText', { match: world.manifest });
    const renamed = await window.rename('Stock');

    await window.editAndSave();

    expect(renamed.ok).toBe(false);
    expect(await outcomeOf(window)).toEqual(oneCopyOf(FOREIGN));
  });

  it('over a file where only the name was foreign gives no copy', async () => {
    const { world, window } = await openSheet();

    await world.put(
      'a.json',
      changedSheet((doc) => Object.assign(doc, { name: 'Theirs' })),
    );
    await window.rename('Stock');
    await window.editAndSave();

    expect(await outcomeOf(window)).toEqual(NO_COPY);
  });
});

describe('two windows over one project', () => {
  it('each save over the sheet of the other window copies it', async () => {
    const { world, window } = await openSheet();
    const second = await openWindow(world);

    await window.editAndSave();
    const ofFirst = await rawOf(world);

    second.edit();
    second.edit();
    await second.editAndSave();
    const ofSecond = await rawOf(world);

    await window.editAndSave();

    expect(Object.values(await copiesIn(world)).sort()).toEqual([ofFirst, ofSecond].sort());
    expect([window.named.length, second.named.length]).toEqual([1, 1]);
  });

  it('a window that only reads the sheet makes it known to no other window', async () => {
    const { world, window } = await openSheet();

    await world.put('a.json', FOREIGN);
    const reader = await openWindow(world);

    await window.editAndSave();

    expect(reader.schema.nodes).toHaveLength(4);
    expect(await outcomeOf(window)).toEqual(oneCopyOf(FOREIGN));
  });
});
