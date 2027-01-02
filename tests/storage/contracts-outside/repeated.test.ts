// A contracts file with a key written twice, asked of the storage directly: a window with nothing to write, and the
// size, the depth and the version of the file.
import { describe, expect, it } from 'vitest';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type {
  ContractsBase,
  ContractsToSave,
} from '@/common/types/storage/projects/contracts/contracts';
import { loadContracts, saveContracts } from '@/storage/projects';
import { parseContractsFile } from '@/storage/serialization';
import { hasMorePairsThanKeys } from '@/storage/serialization/parse/repeated-key';
import {
  SCHEMA_X,
  at,
  contractsOf,
  memoryWorld,
  ok,
  toJsonText,
} from '@tests/storage/stale-project/support';

const FILE = 'schemas/x.contracts.json';
const KNOWN = contractsOf(SCHEMA_X.id, '/read');
const TWICE = toJsonText(KNOWN).replace('"e_1":', '"e_1": [{ "id": "lost" }], "e_1":');

/** A window that read a file with an entry written twice. */
async function openRead() {
  const world = await memoryWorld();

  await world.put(FILE, TWICE);
  const { storage, project } = await world.open();
  const place = { adapter: storage, project };
  const loaded = ok(await loadContracts(place, SCHEMA_X.id, { shouldAskMark: true }));

  if (loaded.kind !== 'ours') {
    return expect.fail(`the file is ${loaded.kind}`);
  }

  expect(loaded).toEqual({ kind: 'ours', doc: KNOWN, mark: null });
  const base: ContractsBase = { ...loaded, file: FILE, mark: null };

  return {
    world,
    save: (doc: ContractsFile, more: Partial<ContractsToSave> = {}) =>
      saveContracts(place, { schemaId: SCHEMA_X.id, doc, base, ...more }, at),
    copies: async () => {
      const names = (await world.names()).filter((name) => name.endsWith('.bak.json'));

      return Promise.all(names.map((name) => world.get(`schemas/${name}`)));
    },
  };
}

type Read = Awaited<ReturnType<typeof openRead>>;

async function forgetEntry({ world }: Read): Promise<void> {
  await world.edit((all) => all.filter((entry) => entry.id !== SCHEMA_X.id));
}

async function forgetDiagram(read: Read): Promise<void> {
  await forgetEntry(read);
  await read.world.remove(SCHEMA_X.file);
}

const MINE = contractsOf(SCHEMA_X.id, '/mine');

function nothing(): Promise<void> {
  return Promise.resolve();
}

interface Left {
  prepare: (read: Read) => Promise<void>;
  more: Partial<ContractsToSave>;
}

describe('a window with no edits over a key written twice', () => {
  it.each<[string, Left]>([
    ['the sheet alone is written', { prepare: nothing, more: { shouldKeep: true } }],
    ['the content is the same', { prepare: nothing, more: { isUntouched: true } }],
    [
      'the content is the same, the diagram was deleted outside',
      { prepare: forgetDiagram, more: { isUntouched: true } },
    ],
  ])('%s: the file is left twice, the edit after it copies', async (_what, { prepare, more }) => {
    const read = await openRead();

    await prepare(read);
    const first = await read.save(KNOWN, more);
    const second = await read.save(KNOWN, { ...more, base: first.base });

    expect([first, second]).toMatchObject([
      { ok: true, value: { aside: null }, base: { mark: null } },
      { ok: true, value: { aside: null }, base: { mark: null } },
    ]);
    expect({ file: await read.world.get(FILE), copies: await read.copies() }).toEqual({
      file: TWICE,
      copies: [],
    });
    const edited = await read.save(MINE, { base: second.base });

    expect(edited).toMatchObject({ ok: true, value: { hasRepeatedKey: true } });
    expect(await read.copies()).toEqual([TWICE]);
  });

  it.each([
    ['another content', { prepare: nothing, doc: MINE }],
    ['another content, the diagram was deleted outside', { prepare: forgetDiagram, doc: MINE }],
    ['the same content, its line in project.json is gone', { prepare: forgetEntry, doc: KNOWN }],
  ])('%s: copied and written', async (_what, { prepare, doc }) => {
    const read = await openRead();

    await prepare(read);
    const answer = await read.save(doc, { isUntouched: true });

    expect(answer).toMatchObject({ ok: true, value: { hasRepeatedKey: true } });
    expect(await read.copies()).toEqual([TWICE]);
    expect(JSON.parse(await read.world.get(FILE))).toEqual(doc);
  });
});

/** What the reading says of a file with `value` in an unknown field. */
function readingOf(value: string) {
  const result = parseContractsFile(
    `{"formatVersion":1,"schemaId":"sch_x","edges":{},"x-f":${value}}`,
  );

  return { isRead: result.ok, hasRepeatedKey: result.ok && result.hasRepeatedKey === true };
}

const DEPTH = 20_000;
const WIDTH = 100_000;
const KEYS = Array.from({ length: WIDTH }, (_, i) => `"k${i}":${i}`).join(',');
const ITEMS = '{"k":1},'.repeat(WIDTH);

function nested(open: string, close: string): (inside: string) => string {
  return (inside) => `${open.repeat(DEPTH)}{${inside}}${close.repeat(DEPTH)}`;
}

describe('the depth and the width of the file', () => {
  it.each<[string, (inside: string) => string]>([
    ['20 000 objects one in another', nested('{"a":', '}')],
    ['20 000 lists one in another', nested('[', ']')],
    ['an object of 100 000 keys', (inside) => `{${KEYS},${inside}}`],
    ['a list of 100 000 objects', (inside) => `[${ITEMS}{${inside}}]`],
  ])('%s: read, a key twice at the far end is seen', (_what, fileWith) => {
    expect(readingOf(fileWith('"z":1'))).toEqual({ isRead: true, hasRepeatedKey: false });
    expect(readingOf(fileWith('"z":1,"z":1'))).toEqual({ isRead: true, hasRepeatedKey: true });
  });

  /** The best of several: a pause of the machine only adds. */
  function shortestMs(act: () => void): number {
    const all = Array.from({ length: 7 }, () => {
      const startedAt = performance.now();

      act();

      return performance.now() - startedAt;
    });

    return Math.min(...all);
  }

  function deepOf(size: number): unknown {
    let value: unknown = 0;

    for (let i = 0; i < size; i += 1) {
      value = { value };
    }

    return value;
  }

  it.each<[string, (size: number) => unknown]>([
    ['deep', deepOf],
    ['wide', (size) => Object.fromEntries(Array.from({ length: size }, (_, i) => [`k${i}`, {}]))],
    ['long', (size) => Array.from({ length: size }, () => ({}))],
  ])('a %s file eight times as large is not sixty-four times as slow', (_what, make) => {
    const [small, large] = [50_000, 400_000].map(make);

    const growth =
      shortestMs(() => hasMorePairsThanKeys(0, large)) /
      shortestMs(() => hasMorePairsThanKeys(0, small));

    expect(growth).toBeLessThan(32);
  });
});

describe('a file of an older version', () => {
  const older = (pairs: string) =>
    `{"formatVersion":0,"schemaId":"sch_x",${pairs}"edges":{"e_1":[]}}`;
  const table = {
    adds: (raw: object) => ({ ...raw, 'x-new': { one: 1, two: 2 } }),
    drops: () => ({ schemaId: 'sch_x', edges: {} }),
  };

  it.each(['adds', 'drops'] as const)(
    'the migration %s keys: the file is judged as it was written',
    (kind) => {
      const read = (text: string) =>
        parseContractsFile(text, { 0: (raw) => table[kind](raw as object) as never });

      expect(read(older('"x":{"y":1},'))).not.toHaveProperty('hasRepeatedKey');
      expect(read(older('"x":1,"x":{"y":1},'))).toMatchObject({ ok: true, hasRepeatedKey: true });
    },
  );
});
