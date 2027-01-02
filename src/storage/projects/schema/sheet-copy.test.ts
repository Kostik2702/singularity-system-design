import { describe, expect, it } from 'vitest';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { KnownSheet } from '@/common/types/storage/projects/schema/sheet';
import { loadSchema, renameSchema, saveSchema } from '@/storage/projects/index';
import { serializeSchema } from '@/storage/serialization';
import { unwrap } from '@/storage/testing/results';
import { THIRD_DAY, clockAt } from '@/storage/testing/clock';
import type { SheetRoom } from './testing/sheet-room';
import {
  COPY,
  MANIFEST,
  SCHEMAS,
  SHEET,
  copiesIn,
  edited,
  foreignText,
  openedSheet,
  save,
} from './testing/sheet-room';

describe('a sheet changed outside the app', () => {
  it('is copied byte for byte before the sheet of the window is written over it', async () => {
    const room = await openedSheet();
    const foreign = foreignText(room);

    await room.storage.writeText(SHEET, foreign);

    const result = await save(room);

    const written = serializeSchema(edited(room));
    const files = {
      copy: await room.storage.readBytes(COPY),
      sheet: await room.storage.readText(SHEET),
      copies: await copiesIn(room),
    };

    expect(files).toEqual({
      copy: new TextEncoder().encode(foreign),
      sheet: written,
      copies: ['alpha.20261218T102030Z.bak.json'],
    });
    expect(result).toMatchObject({
      ok: true,
      sheet: { known: { confirmed: written, attempted: null }, copy: { path: COPY } },
    });
  });
});

function jsonOf(room: SheetRoom, patch: object = {}): string {
  return JSON.stringify({ ...room.schema, ...patch });
}

describe('the same content written another way', () => {
  it.each<[string, (room: SheetRoom) => string]>([
    ['with CRLF', ({ text }) => text.replace(/\n/g, '\r\n')],
    ['with a BOM', ({ text }) => `\uFEFF${text}`],
    ['in one line', ({ text }) => JSON.stringify(JSON.parse(text))],
    [
      'with the keys the other way round',
      ({ text }) =>
        JSON.stringify(JSON.parse(text), (_key, value: unknown) =>
          typeof value === 'object' && value !== null && !Array.isArray(value)
            ? Object.fromEntries(Object.entries(value).reverse())
            : value,
        ),
    ],
    [
      'with layout of nothing',
      (room) =>
        jsonOf(room, {
          layout: {
            nodes: { ...room.schema.layout.nodes, n_gone: { x: 1, y: 2 } },
            edges: { e_gone: { waypoints: [] } },
          },
        }),
    ],
    ['just as the window writes it', (room) => serializeSchema(edited(room))],
  ])('%s is not copied', async (_name, lyingOf) => {
    const room = await openedSheet();
    const lying = lyingOf(room);

    await room.storage.writeText(SHEET, lying);
    const result = await save(room);

    expect({ ok: result.ok, copies: await copiesIn(room) }).toEqual({ ok: true, copies: [] });
  });

  it.each([-1, '2'])('with a contractCount of %j is not copied', async (contractCount) => {
    const room = await openedSheet();
    const edge = { id: 'e_1', from: { node: 'n_ui' }, to: { node: 'n_api' }, type: 'rest' };
    const schema = { ...room.schema, edges: [edge] } as unknown as SchemaFile;
    const known = { confirmed: serializeSchema(schema), attempted: null };
    const lying = JSON.stringify({ ...schema, edges: [{ ...edge, contractCount }] });

    await room.storage.writeText(SHEET, lying);
    const result = await save(room, known, schema);

    expect({ ok: result.ok, copies: await copiesIn(room) }).toEqual({ ok: true, copies: [] });
  });
});

describe('a real difference is copied', () => {
  it.each<[string, (room: SheetRoom) => string]>([
    ['an unknown field', (room) => jsonOf(room, { 'x-team': 'core' })],
    ['two nodes swapped', (room) => jsonOf(room, { nodes: [...room.schema.nodes].reverse() })],
    ['another name', (room) => jsonOf(room, { name: 'Renamed' })],
    ['nothing inside', (room) => jsonOf(room, { nodes: [], layout: { nodes: {}, edges: {} } })],
    ['a key twice', (room) => jsonOf(room).replace('"nodes"', '"nodes":[],"nodes"')],
    ['the version before last', (room) => serializeSchema(edited(room, 7))],
  ])('%s', async (_name, lyingOf) => {
    const room = await openedSheet();
    const lying = lyingOf(room);

    await room.storage.writeText(SHEET, lying);
    const result = await save(room);

    expect({ ok: result.ok, copy: await room.storage.readText(COPY) }).toEqual({
      ok: true,
      copy: lying,
    });
    expect(await copiesIn(room)).toHaveLength(1);
  });

  it('the name the window writes is no difference', async () => {
    const room = await openedSheet();

    await room.storage.writeText(SHEET, jsonOf(room, { name: 'Big' }));
    const result = await save(room, room.known, { ...edited(room), name: 'Big' });

    expect({ ok: result.ok, copies: await copiesIn(room) }).toEqual({ ok: true, copies: [] });
  });

  it('a text with a key twice is not known, though what is read from it is', async () => {
    const room = await openedSheet();
    const repeated = room.text.replace('{', '{"name":"lost",');

    await room.storage.writeText(SHEET, repeated);
    const result = await save(room, { confirmed: room.text, attempted: null });

    expect(result.sheet?.copy).toEqual({ path: COPY, hasRepeatedKey: true });
  });

  it('without `known` nothing is compared and the answer has no `sheet`', async () => {
    const room = await openedSheet();

    await room.storage.writeText(SHEET, foreignText(room));
    const result = await saveSchema(
      { adapter: room.storage, project: room.project },
      edited(room),
      clockAt(THIRD_DAY),
    );

    expect(result).not.toHaveProperty('sheet');
    expect(await copiesIn(room)).toEqual([]);
  });
});

describe('a file that does not tell whose it is', () => {
  const contents: [string, Uint8Array][] = [
    ['with git markers', new TextEncoder().encode('<<<<<<< HEAD\n{}\n=======\n')],
    ['of bytes that are no text', new Uint8Array([0xff, 0xfe, 0x80])],
    ['of no bytes', new Uint8Array()],
    ['with no id', new TextEncoder().encode('{"formatVersion":1}')],
  ];

  it.each(contents)('%s is copied, in a save of what is missing too', async (_name, bytes) => {
    const room = await openedSheet();

    await room.storage.writeBytes(SHEET, bytes);
    const result = await saveSchema({ adapter: room.storage, project: room.project }, room.schema, {
      ...clockAt(THIRD_DAY),
      shouldWriteOnlyMissing: true,
      known: room.known,
    });
    const copies = await copiesIn(room);

    expect(await room.storage.readBytes(`${SCHEMAS}/${copies[0] ?? ''}`)).toEqual(bytes);
    expect({ ok: result.ok, count: copies.length }).toEqual({ ok: true, count: 1 });
  });

  it('a damaged file of this schema is copied by a write and left by a save of what is missing', async () => {
    const room = await openedSheet();
    const damaged = jsonOf(room, { nodes: 'broken' });

    await room.storage.writeText(SHEET, damaged);
    const kept = await saveSchema({ adapter: room.storage, project: room.project }, room.schema, {
      shouldWriteOnlyMissing: true,
      known: room.known,
    });

    expect(kept).toMatchObject({ ok: true, isSheetKept: true, sheet: { known: room.known } });
    expect(await copiesIn(room)).toEqual([]);
    const written = await save(room);

    expect(written.sheet?.copy).toEqual({ path: COPY });
    expect(await room.storage.readText(COPY)).toBe(damaged);
  });
});

describe('what is not written over', () => {
  it.each<[string, (room: SheetRoom) => string, string]>([
    ['another schema', (room) => jsonOf(room, { id: 'sch_other' }), 'schema_mismatch'],
    ['a contracts file', () => '{"formatVersion":1,"schemaId":"sch_1"}', 'schema_mismatch'],
    ['a newer version', (room) => jsonOf(room, { formatVersion: 9 }), 'newer_version'],
  ])('%s gets no copy and keeps its bytes', async (_name, lyingOf, code) => {
    const room = await openedSheet();
    const lying = lyingOf(room);

    await room.storage.writeText(SHEET, lying);
    const result = await save(room);

    expect(result).toMatchObject({ ok: false, error: { code }, sheet: { known: room.known } });
    expect(await room.storage.readText(SHEET)).toBe(lying);
    expect(await copiesIn(room)).toEqual([]);
  });

  it('no file at all: the sheet is written without a copy', async () => {
    const room = await openedSheet();

    await room.storage.remove(SHEET);
    const result = await save(room);

    expect(result.sheet).toEqual({
      known: { confirmed: serializeSchema(edited(room)), attempted: null },
    });
    expect(await copiesIn(room)).toEqual([]);
  });
});

/** A foreign file under the sheet, and one call of the storage that fails while it does. */
async function refusedSave(op: 'readBytes' | 'writeBytes' | 'list', match: string) {
  const room = await openedSheet();

  await room.storage.writeText(SHEET, foreignText(room));
  room.storage.failOn(op, { match });
  const result = await save(room);

  return { room, result };
}

describe('the comparison or the copy fails', () => {
  it.each([
    { name: 'the sheet is not read', op: 'readBytes', match: SHEET, path: SHEET },
    { name: 'the folder is not listed', op: 'list', match: SCHEMAS, path: SCHEMAS },
    { name: 'the copy is not written', op: 'writeBytes', match: COPY, path: COPY },
  ] as const)('$name: the sheet stays, the next save copies once', async ({ op, match, path }) => {
    const { room, result } = await refusedSave(op, match);

    expect(result).toMatchObject({
      ok: false,
      error: { code: 'io', path },
      sheet: { known: room.known },
    });
    expect(await room.storage.inner.readBytes(SHEET)).toEqual(
      new TextEncoder().encode(foreignText(room)),
    );
    const again = await save(room, result.sheet?.known);

    expect(again.sheet?.copy).toEqual({ path: COPY });
    expect(await copiesIn(room)).toHaveLength(1);
  });

  it('the second read fails after the copy: the copy waits for the sheet', async () => {
    const room = await openedSheet();

    await room.storage.writeText(SHEET, foreignText(room));
    const held = room.storage.hold('writeBytes');
    const saving = save(room);

    await held.reached;
    room.storage.failOn('readBytes', { match: SHEET });
    held.release();
    const result = await saving;

    expect(result).toMatchObject({ ok: false, error: { code: 'io', path: SHEET } });
    expect(result.sheet).toEqual({ known: { ...room.known, aside: { path: COPY } } });
    const again = await save(room, result.sheet?.known);

    expect(again.sheet?.copy).toEqual({ path: COPY });
    expect(await copiesIn(room)).toHaveLength(1);
  });
});

/** A foreign file, and a write of the sheet that is refused after the copy. */
async function refusedAfterCopy(isAfterInner = false) {
  const room = await openedSheet();

  await room.storage.writeText(SHEET, foreignText(room));
  room.storage.failOn('writeText', { match: SHEET, isAfterInner });
  const refused = await save(room);

  room.storage.log.length = 0;

  return { room, refused, sent: serializeSchema(edited(room)) };
}

function callsOf({ storage }: SheetRoom): string[] {
  return storage.log.map(({ op, path }) => `${op} ${path.replace('/projects/chat-app/', '')}`);
}

const PLAIN_SAVE = [
  'readText project.json',
  'readBytes schemas/alpha.json',
  'writeText schemas/alpha.json',
  'readText project.json',
  'writeText project.json',
];

describe('a refusal after the copy', () => {
  it('names no copy, keeps it for later and takes the text sent for an attempt', async () => {
    const { room, refused, sent } = await refusedAfterCopy();

    expect(refused.ok).toBe(false);
    expect(refused.sheet).toEqual({
      known: { confirmed: room.text, attempted: sent, aside: { path: COPY } },
    });
  });

  it('is repeated with one read of the ready copy instead of a list and a write', async () => {
    const { room, refused } = await refusedAfterCopy();

    const again = await save(room, refused.sheet?.known);

    expect(again.sheet?.copy).toEqual({ path: COPY });
    expect(callsOf(room)).toEqual([
      ...PLAIN_SAVE.slice(0, 2),
      `readBytes schemas/${COPY.slice(SCHEMAS.length + 1)}`,
      'readBytes schemas/alpha.json',
      ...PLAIN_SAVE.slice(2),
    ]);
  });

  it('makes the copy anew when it was erased meanwhile', async () => {
    const { room, refused } = await refusedAfterCopy();

    await room.storage.remove(COPY);
    const again = await save(room, refused.sheet?.known);

    expect(again.sheet?.copy).toEqual({ path: COPY });
    expect(await copiesIn(room)).toHaveLength(1);
  });

  it('takes its own write that landed and answered with an error for its own', async () => {
    const { room, refused } = await refusedAfterCopy(true);

    const again = await save(room, refused.sheet?.known, edited(room, 200));

    expect(again.sheet?.copy).toEqual({ path: COPY });
    expect(await copiesIn(room)).toHaveLength(1);
  });

  it('names the copy when only project.json is refused', async () => {
    const room = await openedSheet();

    await room.storage.writeText(SHEET, foreignText(room));
    room.storage.failOn('writeText', { match: MANIFEST });
    const result = await save(room);

    expect(result).toMatchObject({ ok: false, error: { isSchemaWritten: true } });
    expect(result.sheet).toEqual({
      known: { confirmed: serializeSchema(edited(room)), attempted: null },
      copy: { path: COPY },
    });
  });
});

describe('the calls of the storage', () => {
  it('are the same five for a file the window knows', async () => {
    const room = await openedSheet();

    await room.storage.writeText(SHEET, room.text.replace(/\n/g, '\r\n'));
    room.storage.log.length = 0;
    await save(room);

    expect(callsOf(room)).toEqual(PLAIN_SAVE);
  });

  it('add a list, a copy and one more read for a foreign file', async () => {
    const room = await openedSheet();

    await room.storage.writeText(SHEET, foreignText(room));
    room.storage.log.length = 0;
    await save(room);

    expect(callsOf(room)).toEqual([
      ...PLAIN_SAVE.slice(0, 2),
      'list schemas',
      `writeBytes schemas/${COPY.slice(SCHEMAS.length + 1)}`,
      'readBytes schemas/alpha.json',
      ...PLAIN_SAVE.slice(2),
    ]);
  });
});

/** The save over F, with `change` done to the sheet while the copy of F is being written. */
async function changedWhileCopied(change: (room: SheetRoom) => Promise<void>) {
  const room = await openedSheet();

  await room.storage.writeText(SHEET, foreignText(room));
  const held = room.storage.hold('writeBytes');
  const saving = save(room);

  await held.reached;
  await change(room);
  held.release();

  return { room, result: await saving };
}

describe('the sheet changes while it is copied', () => {
  it('a second foreign version is copied too and named', async () => {
    const { room, result } = await changedWhileCopied((at) =>
      at.storage.inner.writeText(SHEET, foreignText(at, 900)),
    );

    expect(await copiesIn(room)).toHaveLength(2);
    expect(result.sheet?.copy?.path).toBe(COPY.replace('.bak', '-2.bak'));
  });

  it.each<[string, (room: SheetRoom) => Promise<void>]>([
    ['the same bytes again', (room) => room.storage.inner.writeText(SHEET, foreignText(room))],
    ['the known text', (room) => room.storage.inner.writeText(SHEET, room.text)],
    ['no file', (room) => room.storage.inner.remove(SHEET)],
  ])('%s: one copy, and the sheet is written', async (_name, change) => {
    const { room, result } = await changedWhileCopied(change);

    expect({ ok: result.ok, count: (await copiesIn(room)).length }).toEqual({ ok: true, count: 1 });
  });

  it.each([
    ['another schema', { id: 'sch_other' }, 'schema_mismatch'],
    ['a newer version', { formatVersion: 9 }, 'newer_version'],
  ])('%s is left and the write refused', async (_name, patch, code) => {
    const { room, result } = await changedWhileCopied((at) =>
      at.storage.inner.writeText(SHEET, jsonOf(at, patch)),
    );

    expect(result).toMatchObject({ ok: false, error: { code, foreignAt: 'schema' } });
    expect(await room.storage.readText(SHEET)).toBe(jsonOf(room, patch));
  });
});

describe('the name of the copy', () => {
  it.each([
    ['x.json', [], 'x.20261218T102030Z.bak.json'],
    ['X.JSON', [], 'X.20261218T102030Z.bak.json'],
    ['x', [], 'x.20261218T102030Z.bak.json'],
    ['sub/x.json', [], 'sub/x.20261218T102030Z.bak.json'],
    ['x.json', ['X.20261218T102030Z.BAK.JSON'], 'x.20261218T102030Z-2.bak.json'],
  ])('of %s beside %j is %s', async (file, taken, copy) => {
    const room = await openedSheet();
    const manifest = await room.storage.readText(MANIFEST);
    const moved = manifest.replace('schemas/alpha.json', `schemas/${file}`);

    await room.storage.mkdir(`${SCHEMAS}/sub`);
    await room.storage.writeText(MANIFEST, moved);
    await room.storage.writeText(`${SCHEMAS}/${file}`, foreignText(room));

    for (const name of taken) {
      await room.storage.writeText(`${SCHEMAS}/${name}`, 'theirs');
    }

    const result = await save(room);

    expect(result.sheet?.copy?.path).toBe(`${SCHEMAS}/${copy}`);
  });
});

/** The manifest with the entry of the schema changed, and other entries when given. */
async function relisted(room: SheetRoom, change: (schemas: object[]) => object[]) {
  const manifest = JSON.parse(await room.storage.inner.readText(MANIFEST)) as { schemas: object[] };

  await room.storage.inner.writeText(
    MANIFEST,
    JSON.stringify({ ...manifest, schemas: change(manifest.schemas) }),
  );
}

const OTHER_ENTRY = { id: 'sch_other', file: 'schemas/alpha.json', name: 'Other' };

describe('every place a sheet goes to', () => {
  it.each<[string, (room: SheetRoom) => Promise<void>, string]>([
    [
      'the file project.json names now',
      async (room) => {
        await room.storage.remove(SHEET);
        await relisted(room, ([entry]) => [{ ...entry, file: 'schemas/moved.json' }]);
      },
      'moved',
    ],
    ['the previous name with no entry', (room) => relisted(room, () => []), 'alpha'],
    [
      'the next name, the previous one taken',
      async (room) => {
        await room.storage.writeText(SHEET, jsonOf(room, { id: 'sch_other' }));
        await relisted(room, () => [OTHER_ENTRY]);
      },
      'alpha-2',
    ],
    ['no project.json', (room) => room.storage.remove(MANIFEST), 'alpha'],
  ])('%s', async (_name, arrange, stem) => {
    const room = await openedSheet();

    await arrange(room);
    await room.storage.writeText(`${SCHEMAS}/${stem}.json`, foreignText(room));
    const result = await save(room);

    expect(result.sheet?.copy?.path).toBe(`${SCHEMAS}/${stem}.20261218T102030Z.bak.json`);
    expect(await room.storage.readText(`${SCHEMAS}/${stem}.json`)).toBe(
      serializeSchema(edited(room)),
    );
  });
});

/** The save, with `change` done between its first read of project.json and its second. */
async function changedBetweenReads(
  room: SheetRoom,
  change: () => Promise<void>,
  start = () => save(room),
) {
  const held = room.storage.hold('writeText', (path) => path === SHEET);
  const saving = start();

  await held.reached;
  await change();
  held.release();

  return saving;
}

describe('one call that writes the sheet twice', () => {
  it('copies what lies under the next name when the path is taken mid-write', async () => {
    const room = await openedSheet();

    const result = await changedBetweenReads(room, async () => {
      await room.storage.inner.writeText(`${SCHEMAS}/alpha-2.json`, foreignText(room));
      await relisted(room, ([entry]) => [{ ...entry, id: 'sch_other' }, entry as object]);
      await relisted(room, ([taker]) => [{ ...taker, file: 'schemas/alpha.json' }]);
    });

    expect(result.sheet?.copy?.path).toBe(`${SCHEMAS}/alpha-2.20261218T102030Z.bak.json`);
  });

  it('copies nothing when the file was moved with the known text', async () => {
    const room = await openedSheet();

    const result = await changedBetweenReads(room, async () => {
      await room.storage.inner.writeText(`${SCHEMAS}/moved.json`, room.text);
      await relisted(room, ([entry]) => [{ ...entry, file: 'schemas/moved.json' }]);
    });

    expect({ ok: result.ok, sheet: result.sheet }).toEqual({
      ok: true,
      sheet: { known: { confirmed: serializeSchema(edited(room)), attempted: null } },
    });
  });

  it('keeps the confirmed text when the second run only leaves the moved file', async () => {
    const room = await openedSheet();

    await room.storage.remove(SHEET);
    const saveMissing = () =>
      saveSchema({ adapter: room.storage, project: room.project }, edited(room), {
        ...clockAt(THIRD_DAY),
        shouldWriteOnlyMissing: true,
        known: room.known,
      });

    const result = await changedBetweenReads(
      room,
      async () => {
        await room.storage.inner.writeText(`${SCHEMAS}/moved.json`, room.text);
        await relisted(room, ([entry]) => [{ ...entry, file: 'schemas/moved.json' }]);
      },
      saveMissing,
    );
    const next = await save(room, result.sheet?.known);

    expect({ ok: result.ok, sheet: result.sheet }).toEqual({
      ok: true,
      sheet: { known: { confirmed: room.text, attempted: serializeSchema(edited(room)) } },
    });
    expect({ ok: next.ok, copies: await copiesIn(room) }).toEqual({ ok: true, copies: [] });
  });

  it('keeps the confirmed text when the second run is refused', async () => {
    const room = await openedSheet();

    const result = await changedBetweenReads(room, async () => {
      await room.storage.inner.writeText(`${SCHEMAS}/moved.json`, room.text);
      await relisted(room, ([entry]) => [{ ...entry, file: 'schemas/moved.json' }]);
      room.storage.failOn('readBytes', { match: `${SCHEMAS}/moved.json` });
    });

    expect(result).toMatchObject({ ok: false, error: { hasSchemaMoved: true } });
    expect(result.sheet).toEqual({
      known: { confirmed: room.text, attempted: serializeSchema(edited(room)) },
    });
  });
});

describe('what the window knows of a sheet it has read', () => {
  async function loadedRepeat() {
    const room = await openedSheet();
    const lying = room.text.replace('{', '{"name":"lost",');

    await room.storage.writeText(SHEET, lying);
    const loaded = await loadSchema(room.storage, room.project, room.schema.id);

    return { room, lying, known: loaded.sheet as KnownSheet };
  }

  it('is its very text', async () => {
    const room = await openedSheet();
    const lying = `\r\n${room.text}`;

    await room.storage.writeText(SHEET, lying);
    const loaded = await loadSchema(room.storage, room.project, room.schema.id);

    expect(loaded.sheet).toEqual({ confirmed: lying, attempted: null });
  });

  it('is what was read from it when a key is written twice: the first save copies', async () => {
    const { room, lying, known } = await loadedRepeat();

    const result = await save(room, known);

    expect(known.confirmed).toBe(room.text);
    expect(result.sheet?.copy).toEqual({ path: COPY, hasRepeatedKey: true });
    expect(await room.storage.readText(COPY)).toBe(lying);
  });

  it('needs no copy once a rename has written the repeat out', async () => {
    const { room, known } = await loadedRepeat();
    const renamed = unwrap(
      await renameSchema(
        { adapter: room.storage, project: room.project },
        { schemaId: room.schema.id, name: 'Beta' },
      ),
    );

    const result = await save({ ...room, project: renamed }, known, {
      ...edited(room),
      name: 'Beta',
    });

    expect({ ok: result.ok, copies: await copiesIn(room) }).toEqual({ ok: true, copies: [] });
  });
});

describe('a text the call saw on the disk', () => {
  it('is kept as confirmed when the write is refused, so no third save copies it', async () => {
    const { room, refused, sent } = await refusedAfterCopy(true);

    room.storage.failOn('writeText', { match: SHEET });
    const second = await save(room, refused.sheet?.known, edited(room, 200));
    const third = await save(room, second.sheet?.known, edited(room, 300));

    expect(second.sheet?.known).toEqual({
      confirmed: sent,
      attempted: serializeSchema(edited(room, 200)),
      aside: { path: COPY },
    });
    expect(third.ok).toBe(true);
    expect(await copiesIn(room)).toHaveLength(1);
  });
});

/** The path goes to another schema mid-write; `arrange` scripts what then fails. */
async function retakenAndRefused(arrange: (room: SheetRoom) => Promise<void> | void) {
  const room = await openedSheet();
  const result = await changedBetweenReads(room, async () => {
    await relisted(room, ([entry]) => [{ ...entry, id: 'sch_other' }, entry as object]);
    await relisted(room, ([taker]) => [{ ...taker, file: 'schemas/alpha.json' }]);
    await arrange(room);
  });

  return { room, result, sent: serializeSchema(edited(room)) };
}

describe('the path is taken mid-write and the next one is not written', () => {
  it.each<[string, (room: SheetRoom) => Promise<void> | void]>([
    ['the folder is not listed', (room) => room.storage.failOn('list', { match: SCHEMAS })],
    [
      'the copy under the next name is not written',
      async (room) => {
        await room.storage.inner.writeText(`${SCHEMAS}/alpha-2.json`, foreignText(room));
        room.storage.failOn('writeBytes', { match: SCHEMAS });
      },
    ],
  ])('%s: the confirmed text stays, the text sent is an attempt', async (_name, arrange) => {
    const { room, result, sent } = await retakenAndRefused(arrange);

    expect(result).toMatchObject({ ok: false, error: { isSchemaWritten: true } });
    expect(result.sheet).toEqual({ known: { confirmed: room.text, attempted: sent } });
  });
});
