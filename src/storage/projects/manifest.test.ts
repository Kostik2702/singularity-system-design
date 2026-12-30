// The root of project.json is that of the disk; only updatedAt and the schema list are the operation's.
import { describe, expect, it } from 'vitest';
import type { ProjectFile } from '@/common/types/model/schema/project-file';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { fileByOwnId } from './contracts-sweep';
import { mergeDiskEntries, writeManifest } from './manifest';

const PATH = '/p/project.json';
const entry = { id: 'sch_a', file: 'schemas/a.json', name: 'A' };

function root(more: object): ProjectFile {
  return {
    formatVersion: 1,
    id: 'prj_1',
    name: 'Chat',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    schemas: [entry],
    ...more,
  };
}

const NOW = '2026-02-02T00:00:00.000Z';
const mine = root({ updatedAt: NOW, team: 'old', gone: 1 });
const theirs = root({
  name: 'Chat 2',
  createdAt: '2025-05-05T00:00:00.000Z',
  updatedAt: '2030-01-01T00:00:00.000Z',
  team: 'new',
  added: 'yes',
});
const expected = { ...theirs, updatedAt: NOW };

async function write(onDisk: ProjectFile | null) {
  const storage = new MemoryStorage();

  await storage.mkdir('/p');

  if (onDisk !== null) {
    await storage.writeText(PATH, JSON.stringify(onDisk));
  }

  const result = await writeManifest({ adapter: storage, dir: '/p' }, mine);

  if (!result.ok) {
    throw new Error(result.error.code);
  }

  return { file: JSON.parse(await storage.readText(PATH)), kept: result.value.manifest };
}

describe('the root of project.json', () => {
  it('mergeDiskEntries takes it from the disk, with updatedAt of the operation', () => {
    expect(mergeDiskEntries(mine, theirs)).toStrictEqual(expected);
  });

  it('writeManifest writes it and returns it: nothing of the old root comes back', async () => {
    const { file, kept } = await write(theirs);

    expect(file).toStrictEqual(expected);
    expect(kept).toStrictEqual(expected);
  });

  it('a missing project.json is written from the manifest of the caller', async () => {
    const { file, kept } = await write(null);

    expect(file).toStrictEqual(mine);
    expect(kept).toStrictEqual(mine);
  });

  it.each(['prj_2', 'PRJ_1'])('the root of the project %s is not taken', async (id) => {
    const other = { ...theirs, id };

    expect(mergeDiskEntries(mine, other)).toStrictEqual(mine);
    // The file of another project is not written over at all.
    const storage = new MemoryStorage();

    await storage.mkdir('/p');
    const text = JSON.stringify(other);

    await storage.writeText(PATH, text);
    expect(await writeManifest({ adapter: storage, dir: '/p' }, mine)).toStrictEqual({
      ok: false,
      error: { code: 'project_mismatch', path: PATH },
    });
    expect(await storage.readText(PATH)).toBe(text);
    expect((await storage.list('/p')).map((entry) => entry.name)).toEqual(['project.json']);
  });
});

interface NameOptions {
  isListFailing?: boolean;
}

describe('SSD-877: the name of an entry whose file is taken, when the folder cannot be listed', () => {
  const LONG = 'a'.repeat(60);
  const id = 'sch_4y7vj81i';

  /** `mine` are gone from project.json, which has `theirs`; the files of `mine` are theirs by now. */
  async function namesOf(
    mine: ProjectFile['schemas'],
    theirs: ProjectFile['schemas'],
    { isListFailing: listFails = true }: NameOptions = {},
  ): Promise<string[]> {
    const storage = new ScriptedStorage(new MemoryStorage());

    await storage.mkdir('/p/schemas/sub');
    await storage.writeText(PATH, JSON.stringify(root({ schemas: theirs })));

    for (const other of theirs) {
      await storage.writeText(`/p/${other.file}`, JSON.stringify({ id: other.id }));
    }

    if (listFails) {
      storage.failOn('list', { match: () => true, times: Infinity });
    }

    const result = await writeManifest({ adapter: storage, dir: '/p' }, root({ schemas: mine }));

    if (!result.ok) {
      throw new Error(result.error.code);
    }

    return result.value.manifest.schemas
      .filter((listedEntry) => mine.some((own) => own.id === listedEntry.id))
      .map((listedEntry) => listedEntry.file);
  }

  const at = (file: string, own: string) => ({ id: own, file, name: 'X' });
  const held = (file: string) => [at(file, 'sch_y')];
  const also = (file: string, taken: string) => [at(file, 'sch_y'), at(taken, 'sch_q')];

  it.each([
    ['its own id', { file: 'schemas/x.json', own: 'sch_x', expected: 'schemas/x-sch-x.json' }],
    [
      'a long base gives way',
      {
        file: `schemas/${LONG}.json`,
        own: id,
        expected: `schemas/${'a'.repeat(47)}-sch-4y7vj81i.json`,
      },
    ],
    [
      'an id that is not latin',
      { file: 'schemas/sub/x.json', own: 'Б/../ЖЖ', expected: 'schemas/x-b-zhzh.json' },
    ],
  ])('%s', async (_, { file, own, expected }) => {
    expect(await namesOf([at(file, own)], held(file))).toEqual([expected]);
  });

  it('a name another entry holds is passed over, in any case', async () => {
    const taken = also('schemas/x.json', 'schemas/X-SCH-X.json');

    expect(await namesOf([at('schemas/x.json', 'sch_x')], taken)).toEqual([
      'schemas/x-sch-x-2.json',
    ]);
  });

  it('the number of a taken name leaves the id whole', async () => {
    const file = `schemas/${LONG}.json`;
    const taken = also(file, `schemas/${'a'.repeat(47)}-sch-4y7vj81i.json`);

    expect(await namesOf([at(file, id)], taken)).toEqual([
      `schemas/${'a'.repeat(45)}-sch-4y7vj81i-2.json`,
    ]);
  });

  it('two entries of one record get two names', async () => {
    const mine = [at('schemas/x.json', 'sch_a'), at('schemas/x.json', 'sch_b')];

    expect(await namesOf(mine, held('schemas/x.json'))).toEqual([
      'schemas/x-sch-a.json',
      'schemas/x-sch-b.json',
    ]);
  });

  it('a folder that is listed gives the next number, as before', async () => {
    const mine = [at('schemas/x.json', 'sch_x')];

    expect(await namesOf(mine, held('schemas/x.json'), { isListFailing: false })).toEqual([
      'schemas/x-2.json',
    ]);
  });
});

interface MergeOptions {
  isReadFailing?: boolean;
}

describe('SSD-877: an entry gone from project.json whose file is named by its own id', () => {
  const BY_ID = 'schemas/x-sch-x.json';
  const MARKERS = '<<<<<<< HEAD';
  const OWN = JSON.stringify({ id: 'sch_x' });

  /** X is gone from project.json and has `file`, under which lies `text`. */
  async function mergedOf(
    file: string,
    text: string,
    { isReadFailing: readFails = false }: MergeOptions = {},
  ) {
    const storage = new ScriptedStorage(new MemoryStorage());

    await storage.mkdir('/p/schemas');
    await storage.writeText(PATH, JSON.stringify(root({ schemas: [] })));
    await storage.writeText(`/p/${file}`, text);

    if (readFails) {
      storage.failOn('readBytes', { match: `/p/${file}`, times: Infinity });
    }

    const mine = root({ schemas: [{ id: 'sch_x', file, name: 'X' }] });

    const result = await writeManifest({ adapter: storage, dir: '/p' }, mine);

    if (!result.ok) {
      throw new Error(result.error.code);
    }

    const onDisk = JSON.parse(await storage.inner.readText(PATH)) as ProjectFile;

    return {
      written: onDisk.schemas.map((listedEntry) => listedEntry.file),
      kept: result.value.manifest.schemas.map((listedEntry) => listedEntry.file),
    };
  }

  it.each([BY_ID, 'schemas/x-sch-x-2.json'])(
    '%s that does not say whose it is: not brought back, the next name',
    async (file) => {
      const { written, kept } = await mergedOf(file, MARKERS);

      expect(written).toEqual([]);
      expect(kept).toHaveLength(1);
      expect(kept[0]).not.toBe(file);
    },
  );

  it.each(['schemas/-.json', 'schemas/.json'])(
    '%s: the empty stem of the name is replaced, and merge marks under it are not taken',
    async (previous) => {
      const file = fileByOwnId({ id: 'sch_x', file: previous }, []);

      expect(file).toBe('schemas/schema-sch-x.json');
      expect((await mergedOf(file, MARKERS)).written).toEqual([]);
    },
  );

  it('the file cannot be read: not written, the name stays', async () => {
    expect(await mergedOf(BY_ID, OWN, { isReadFailing: true })).toEqual({
      written: [],
      kept: [BY_ID],
    });
  });

  it('its own file: the entry is brought back', async () => {
    expect(await mergedOf(BY_ID, OWN)).toEqual({ written: [BY_ID], kept: [BY_ID] });
  });

  it.each([
    ['does not say whose it is', MARKERS, false],
    ['cannot be read', OWN, true],
  ])('an ordinary name that %s: brought back, as before', async (_, text, readFails) => {
    const file = 'schemas/x.json';

    expect(await mergedOf(file, text, { isReadFailing: readFails })).toEqual({
      written: [file],
      kept: [file],
    });
  });
});
