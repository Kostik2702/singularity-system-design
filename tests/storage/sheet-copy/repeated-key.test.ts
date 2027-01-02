// A key written twice in the sheet before it was opened: only its last entry is read, and the first save copies it.
import { describe, expect, it } from 'vitest';
import {
  FIRST_COPY,
  FOREIGN,
  OPENED,
  SECOND_COPY,
  changedSheet,
  copiesIn,
  duringCall,
  openSheet,
  raw,
  rawOf,
  sheetDoc,
} from './support';

const NODES = JSON.stringify(sheetDoc().nodes.slice(0, 1));
const NAME_TWICE = withNameTwice(OPENED);
const FOREIGN_TWICE = withNameTwice(FOREIGN);
const FIRST_KEPT = changedSheet(({ nodes }) => Object.assign(nodes[0] ?? {}, { name: 'First' }));
const NUMBERS = OPENED.replace(
  '{',
  '{\n "x": [1.0, 1e3, -0], "y": {"a": 1}, "z": {"a": 1}, "s": "{\\"a\\":1,\\"a\\":2}",',
);

function withNameTwice(sheet: string): string {
  return sheet.replace('"name": "Orders"', '"name": "First", "name": "Orders"');
}

describe('the first save over a repeat copies the file, the second does not', () => {
  it.each([
    ['the name of a node', NAME_TWICE],
    ['the place of a node', OPENED.replace('"n_1": {', '"n_1": { "x": 7, "y": 7 },\n "n_1": {')],
    ['the list of nodes', OPENED.replace('"nodes": [', `"nodes": ${NODES},\n "nodes": [`)],
    [
      'the name of a node, once spelled with an escape',
      OPENED.replace('"name": "Orders"', '"name": "First", "\\u006eame": "Orders"'),
    ],
  ])('%s', async (_name, sheet) => {
    const { world, window } = await openSheet({ sheet });

    expect(sheet).not.toBe(OPENED);
    expect(await rawOf(world)).toBe(raw(sheet));
    await window.editAndSave();
    await window.editAndSave();

    expect(await copiesIn(world)).toEqual({ [FIRST_COPY]: raw(sheet) });
    expect(window.named).toEqual([{ path: world.path(FIRST_COPY), hasRepeatedKey: true }]);
  });

  it('a repeat in a foreign version is told as a repeat', async () => {
    const { world, window } = await openSheet({ sheet: NAME_TWICE });
    const lying = NAME_TWICE.replace('"Billing"', '"Payments"');

    await world.put('a.json', lying);
    await window.editAndSave();

    expect(await copiesIn(world)).toEqual({ [FIRST_COPY]: raw(lying) });
    expect(window.named).toEqual([{ path: world.path(FIRST_COPY), hasRepeatedKey: true }]);
  });

  it('a refused write keeps the reason for the save that lands', async () => {
    const { world, window } = await openSheet({ sheet: NAME_TWICE });

    world.storage.failOn('writeText', { match: world.path('a.json') });
    await window.editAndSave();

    expect(window.named).toEqual([]);
    await window.editAndSave();

    expect(await copiesIn(world)).toEqual({ [FIRST_COPY]: raw(NAME_TWICE) });
    expect(window.named).toEqual([{ path: world.path(FIRST_COPY), hasRepeatedKey: true }]);
  });

  it('a refused write keeps the reason though the file is gone before the repeat', async () => {
    const { world, window } = await openSheet({ sheet: NAME_TWICE });

    world.storage.failOn('writeText', { match: world.path('a.json') });
    const refused = await window.editAndSave();

    await world.storage.inner.remove(world.path('a.json'));
    const saved = await window.save();

    expect({ isRefusedOk: refused.ok, isSavedOk: saved.ok }).toEqual({
      isRefusedOk: false,
      isSavedOk: true,
    });
    expect(await copiesIn(world)).toEqual({ [FIRST_COPY]: raw(NAME_TWICE) });
    expect(window.named).toEqual([{ path: world.path(FIRST_COPY), hasRepeatedKey: true }]);
  });

  it('a save with nothing to write leaves the file, the edit after it copies', async () => {
    const { world, window } = await openSheet({ sheet: NAME_TWICE });

    await window.saveMissing();

    expect(await rawOf(world)).toBe(raw(NAME_TWICE));
    await window.editAndSave();

    expect(await copiesIn(world)).toEqual({ [FIRST_COPY]: raw(NAME_TWICE) });
  });
});

describe('the sheet changes while it is copied: the reason told is that of the second version', () => {
  it.each([
    ['only the second has a repeat', { lying: FOREIGN, next: FOREIGN_TWICE, hasRepeat: true }],
    ['only the first has a repeat', { lying: FOREIGN_TWICE, next: FOREIGN, hasRepeat: false }],
  ])('%s', async (_name, { lying, next, hasRepeat }) => {
    const { world, window } = await openSheet();

    await world.put('a.json', lying);
    await duringCall(
      world,
      { op: 'writeBytes' },
      { save: () => window.editAndSave(), change: () => world.put('a.json', next) },
    );
    const [told] = window.named;

    expect(await copiesIn(world)).toEqual({ [FIRST_COPY]: raw(lying), [SECOND_COPY]: raw(next) });
    expect(window.named).toHaveLength(1);
    expect({ path: told?.path, hasRepeat: told?.hasRepeatedKey ?? false }).toEqual({
      path: world.path(SECOND_COPY),
      hasRepeat,
    });
  });
});

describe('no repeat is left at the first save', () => {
  it('after a rename nothing is copied', async () => {
    const { world, window } = await openSheet({ sheet: NAME_TWICE });

    await window.rename('Stock');
    await window.editAndSave();

    expect(await copiesIn(world)).toEqual({});
    expect(window.named).toEqual([]);
  });

  it('a foreign change after the rename is copied as a change', async () => {
    const { world, window } = await openSheet({ sheet: NAME_TWICE });

    await window.rename('Stock');
    const renamed = await world.storage.inner.readText(world.path('a.json'));
    const lying = renamed.replace('400', '401');

    await world.put('a.json', lying);
    await window.editAndSave();

    expect(lying).not.toBe(renamed);
    expect(await copiesIn(world)).toEqual({ [FIRST_COPY]: raw(lying) });
    expect(window.named).toEqual([{ path: world.path(FIRST_COPY) }]);
  });

  it.each([
    ['the last entry', { lying: OPENED, copies: [] }],
    ['the first entry', { lying: FIRST_KEPT, copies: [raw(FIRST_KEPT)] }],
  ])('a file repaired outside that kept %s', async (_name, { lying, copies }) => {
    const { world, window } = await openSheet({ sheet: NAME_TWICE });

    await world.put('a.json', lying);
    await window.editAndSave();

    expect(Object.values(await copiesIn(world))).toEqual(copies);
    expect(window.named.some(({ hasRepeatedKey }) => hasRepeatedKey)).toBe(false);
  });

  it('numbers, keys of different objects and a text with braces are no repeat', async () => {
    const { world, window } = await openSheet({ sheet: NUMBERS });

    await window.editAndSave();
    await window.editAndSave();

    expect(await copiesIn(world)).toEqual({});
    expect(window.named).toEqual([]);
  });
});
