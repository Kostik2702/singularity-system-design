// What is a difference and what is the same sheet written another way.
import { describe, expect, it } from 'vitest';
import {
  FOREIGN,
  NO_COPY,
  OPENED,
  changedSheet,
  oneCopyOf,
  openSheet,
  outcomeOf,
  raw,
  rawOf,
  sheetDoc,
} from './support';

function reversedKeys(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(reversedKeys);
  }

  if (typeof value !== 'object' || value === null) {
    return value;
  }

  const entries = Object.entries(value).reverse();

  return Object.fromEntries(entries.map(([key, child]) => [key, reversedKeys(child)]));
}

function withCount(contractCount: unknown): string {
  return changedSheet((doc) => {
    Object.assign(doc.edges[0] ?? {}, { contractCount });
  });
}

describe('the same content written another way is no foreign version', () => {
  it.each<[string, string]>([
    ['CRLF', OPENED.replace(/\n/g, '\r\n')],
    ['a BOM', `\uFEFF${OPENED}`],
    ['four spaces of indent', JSON.stringify(sheetDoc(), null, 4)],
    ['one line', JSON.stringify(sheetDoc())],
    ['keys the other way round', JSON.stringify(reversedKeys(sheetDoc()))],
    [
      'layout of a node and an edge that are not there',
      changedSheet(({ layout }) => {
        layout.nodes.n_gone = { x: 1, y: 2 };
        layout.edges.e_gone = { waypoints: [] };
      }),
    ],
    ['a negative contract count', withCount(-1)],
    ['a contract count that is a string', withCount('2')],
  ])('%s', async (_name, lying) => {
    const { world, window } = await openSheet();

    await world.put('a.json', lying);
    const saved = await window.editAndSave();

    expect(saved.ok).toBe(true);
    expect(await outcomeOf(window)).toEqual(NO_COPY);
  });

  it('the very sheet the window is about to write', async () => {
    const twin = await openSheet();
    const { world, window } = await openSheet();

    await twin.window.editAndSave();
    await world.put('a.json', await twin.world.storage.inner.readText(twin.world.path('a.json')));
    const saved = await window.editAndSave();

    expect(saved.ok).toBe(true);
    expect(await outcomeOf(window)).toEqual(NO_COPY);
  });
});

describe('a real difference is copied byte for byte', () => {
  it.each<[string, string]>([
    ['a foreign version with a BOM and CRLF', FOREIGN],
    ['an unknown field of the file', changedSheet((doc) => Object.assign(doc, { 'x-a': 1 }))],
    [
      'an unknown field of a node',
      changedSheet(({ nodes }) => Object.assign(nodes[0] ?? {}, { 'x-a': 1 })),
    ],
    [
      'an unknown field of an edge',
      changedSheet(({ edges }) => Object.assign(edges[0] ?? {}, { 'x-a': 1 })),
    ],
    [
      'an unknown field of the layout',
      changedSheet(({ layout }) => Object.assign(layout, { 'x-a': 1 })),
    ],
    ['nodes in another order', changedSheet(({ nodes }) => nodes.reverse())],
    ['edges in another order', changedSheet(({ edges }) => edges.reverse())],
    [
      'an edge of a note',
      changedSheet(({ edges }) => {
        const ends = { from: { node: 'n_3' }, to: { node: 'n_1' } };

        edges.push({ id: 'e_3', type: 'sync', name: 'see', ...ends });
      }),
    ],
    [
      'one coordinate one pixel away',
      changedSheet(({ layout }) => {
        layout.nodes.n_1 = { x: 41, y: 80 };
      }),
    ],
    ['another name', changedSheet((doc) => Object.assign(doc, { name: 'Else' }))],
    ['a name written twice', OPENED.replace('"name": "Orders"', '"name": "x", "name": "Orders"')],
    [
      'no nodes and no edges',
      changedSheet((doc) =>
        Object.assign(doc, { nodes: [], edges: [], layout: { nodes: {}, edges: {} } }),
      ),
    ],
  ])('%s', async (_name, lying) => {
    const { world, window } = await openSheet();

    await world.put('a.json', lying);
    const saved = await window.editAndSave();

    expect(saved.ok).toBe(true);
    expect(await outcomeOf(window)).toEqual(oneCopyOf(lying));
  });

  it('the sheet of this window two saves ago', async () => {
    const { world, window } = await openSheet();

    await window.editAndSave();
    const older = await world.storage.inner.readBytes(world.path('a.json'));

    await window.editAndSave();
    await window.editAndSave();
    await world.put('a.json', older);
    await window.editAndSave();

    expect(await outcomeOf(window)).toEqual(oneCopyOf(older));
  });
});

describe('numbers a JS number cannot hold', () => {
  const BIG = OPENED.replace('{', '{\n  "x-big": 9007199254740993,\n  "x-one": 1.0,');

  it.each([
    ['with CRLF', BIG.replace(/\n/g, '\r\n')],
    ['with the one written without a fraction', BIG.replace('1.0', '1')],
  ])('the same sheet %s is known, and the save keeps them', async (_name, lying) => {
    const { world, window } = await openSheet({ sheet: BIG });

    await world.put('a.json', lying);
    await window.editAndSave();

    expect(await outcomeOf(window)).toMatchObject({ copies: {}, named: [] });
    expect(await rawOf(world)).toContain('9007199254740993');
  });

  it('another last digit is a foreign version', async () => {
    const { world, window } = await openSheet({ sheet: BIG });
    const lying = BIG.replace('9007199254740993', '9007199254740992');

    await world.put('a.json', lying);
    await window.editAndSave();
    const { copies } = await outcomeOf(window);

    expect(Object.values(copies)).toEqual([raw(lying)]);
  });
});
