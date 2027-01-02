// Files whose owner cannot be told, files that are kept, and a schema with nothing to write.
import { describe, expect, it } from 'vitest';
import {
  type Content,
  SCHEMA_A,
  SCHEMA_B,
  contractsOf,
  sheetOf,
} from '@tests/storage/contracts/delete-schema-owner/documents';
import type { World } from '@tests/storage/contracts/delete-schema-owner/world';
import {
  FOREIGN,
  NO_COPY,
  OPENED,
  type SheetWindow,
  changedSheet,
  copiesIn,
  oneCopyOf,
  openSheet,
  outcomeOf,
  raw,
  rawOf,
} from './support';

const WITH_MARKERS = `<<<<<<< HEAD\n${OPENED}=======\n${FOREIGN}>>>>>>> main\n`;
const DAMAGED = changedSheet((doc) => Object.assign(doc, { nodes: 'broken' }));
const NEWER = changedSheet((doc) => Object.assign(doc, { formatVersion: 9 }));

const NAMELESS: [string, Content][] = [
  ['git conflict markers', WITH_MARKERS],
  ['bytes that are no UTF-8', new Uint8Array([0xff, 0xfe, 0x80])],
  ['no bytes', new Uint8Array()],
  ['neither id nor schemaId', '{"formatVersion":1}'],
];

describe('a file that does not tell whose it is', () => {
  it.each<[string, Content]>([...NAMELESS, ['this schema, damaged', DAMAGED]])(
    'with %s is copied by a save of an edit',
    async (_name, lying) => {
      const { world, window } = await openSheet();

      await world.put('a.json', lying);
      await window.editAndSave();

      expect(await outcomeOf(window)).toEqual(oneCopyOf(lying));
    },
  );

  it.each(NAMELESS)('with %s is copied by a save of what is missing', async (_name, lying) => {
    const { world, window } = await openSheet();

    await world.put('a.json', lying);
    await window.saveMissing();

    expect(await outcomeOf(window)).toEqual(oneCopyOf(lying));
  });

  it('is left alone when the schema has no entry: the sheet takes the next name', async () => {
    const { world, window } = await openSheet();

    await world.put('a.json', WITH_MARKERS);
    await world.writeEntries([SCHEMA_B]);
    await window.editAndSave();

    expect(await outcomeOf(window, 'a-2.json')).toEqual(NO_COPY);
    expect(await rawOf(world)).toBe(raw(WITH_MARKERS));
  });
});

const ACTS: [string, (window: SheetWindow) => Promise<unknown>][] = [
  ['an edit', (window) => window.editAndSave()],
  ['what is missing', (window) => window.saveMissing()],
];
const KEPT: [string, string, string][] = [
  ['another schema', sheetOf('sch_b'), 'schema_mismatch'],
  ['its own contracts', contractsOf('sch_a'), 'schema_mismatch'],
  ['the contracts of another schema', contractsOf('sch_b'), 'schema_mismatch'],
  ['a newer version', NEWER, 'newer_version'],
];

describe('a file that is never written over', () => {
  const rows = ACTS.flatMap(([act, save]) =>
    KEPT.map(([what, lying, code]) => ({ act, save, what, lying, code })),
  );

  for (const { act, save, what, lying, code } of rows) {
    it(`${what} stays and gets no copy from a save of ${act}`, async () => {
      const { world, window } = await openSheet();

      await world.put('a.json', lying);
      const names = await world.names();
      const before = window.known;
      const answer = await save(window);

      expect(answer).toMatchObject({
        ok: false,
        error: { code, path: world.path('a.json'), foreignAt: 'schema' },
      });
      expect(await world.names()).toEqual(names);
      expect(await rawOf(world)).toBe(raw(lying));
      expect({ known: window.known, named: window.named }).toEqual({ known: before, named: [] });
    });
  }

  it.each([
    ['another schema', sheetOf('sch_b'), 'schema_mismatch'],
    ['contracts', contractsOf('sch_a'), 'corrupt'],
    ['a newer version', NEWER, 'newer_version'],
    ['git conflict markers', WITH_MARKERS, 'corrupt'],
    ['this schema, damaged', DAMAGED, 'corrupt'],
  ])('a rename over %s is refused', async (_name, lying, code) => {
    const { world, window } = await openSheet();

    await world.put('a.json', lying);
    const renamed = await window.rename('Stock');

    expect(renamed).toMatchObject({ ok: false, error: { code } });
    expect(await rawOf(world)).toBe(raw(lying));
    expect(await copiesIn(world)).toEqual({});
  });

  it('a file that is not read is not written over by a save of what is missing', async () => {
    const { world, window } = await openSheet();

    await world.put('a.json', FOREIGN);
    world.storage.failOn('readBytes', { match: world.path('a.json') });
    const answer = await window.saveMissing();

    expect(answer).toMatchObject({ ok: false, error: { code: 'io', path: world.path('a.json') } });
    expect(await rawOf(world)).toBe(raw(FOREIGN));
  });

  it.each(ACTS)('with no file there a save of %s copies nothing', async (_name, save) => {
    const { world, window } = await openSheet();

    await world.storage.inner.remove(world.path('a.json'));
    await save(window);

    expect(await outcomeOf(window)).toEqual(NO_COPY);
  });
});

describe('with nothing to write the file is left and does not become known', () => {
  it.each<[string, (world: World) => Promise<void>]>([
    ['the entry is there', async () => {}],
    ['the entry is gone', (world) => world.writeEntries([SCHEMA_B])],
    ['project.json is gone', (world) => world.storage.inner.remove(world.manifest)],
  ])('%s', async (_name, arrange) => {
    const { world, window } = await openSheet();

    await world.put('a.json', FOREIGN);
    await arrange(world);
    const left = await window.saveMissing();

    expect(left).toMatchObject({ ok: true, isSheetKept: true });
    expect(await rawOf(world)).toBe(raw(FOREIGN));
    expect(await copiesIn(world)).toEqual({});
    await window.editAndSave();

    expect(await outcomeOf(window)).toEqual(oneCopyOf(FOREIGN));
    expect((await world.entries()).map(([id]) => id)).toContain(SCHEMA_A[0]);
  });
});
