// @vitest-environment node
// SSD-756 (проверка SSD-717) на настоящем диске: renameSchema при нечитаемом project.json не пишет ничего.
// Ожидания — по критериям тикета; состояние диска наблюдается через fs (байты, inode, mtime файлов и папок), не
// через адаптер. mtime папки ловит и временный файл, созданный и убранный во время операции.
import fs from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Project } from '@/common/types/storage/project';
import {
  createProject,
  createSchema,
  loadSchema,
  openProject,
  renameSchema,
} from '@/storage/projects';
import { unwrap } from '@/storage/testing/results';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { CLOCK_1, CLOCK_2, ISO_2, createDiskBackend, json, type Backend } from './support';

const MUTATIONS = ['writeText', 'writeBytes', 'mkdir', 'remove', 'removeEmptyDir'];
const LONG_AGO = new Date('2020-01-01T00:00:00.000Z');

let backend: Backend;
let storage: ScriptedStorage;
let project: Project;
let idA: string;
let idB: string;
let manifest: string;
let fileA: string;
let fileB: string;
/** Байты, с которыми стартует каждый тест. Форматирование не такое, как пишет продукт: пересериализация видна. */
let goodManifest: string;
let textA: string;
let textB: string;

function handMade(value: unknown): string {
  return `${JSON.stringify(value, null, 7)}\r\n\r\n`;
}

beforeEach(async () => {
  backend = await createDiskBackend();
  const inner = backend.adapter;
  const made = unwrap(await createProject(inner, { root: backend.root, name: 'Chat' }, CLOCK_1));
  const first = unwrap(await createSchema({ adapter: inner, project: made }, 'Alpha', CLOCK_1));
  const second = unwrap(
    await createSchema({ adapter: inner, project: first.project }, 'Beta', CLOCK_1),
  );

  idA = first.schema.id;
  idB = second.schema.id;
  manifest = path.join(made.dir, 'project.json');
  fileA = path.join(made.dir, 'schemas/alpha.json');
  fileB = path.join(made.dir, 'schemas/beta.json');

  textA = handMade({ ...json(await fs.readFile(fileA, 'utf8')), xSchema: { keep: [1, 'два'] } });
  textB = handMade(json(await fs.readFile(fileB, 'utf8')));
  const raw = json(await fs.readFile(manifest, 'utf8'));
  const entries = raw['schemas'] as Record<string, unknown>[];

  goodManifest = handMade({
    ...raw,
    xProject: { keep: true },
    schemas: entries.map((entry) => (entry['id'] === idA ? { ...entry, xEntry: 'keep' } : entry)),
  });
  await fs.writeFile(fileA, textA);
  await fs.writeFile(fileB, textB);
  await fs.writeFile(manifest, goodManifest);

  project = unwrap(await openProject(inner, made.dir));
  storage = new ScriptedStorage(inner);
});

afterEach(async () => {
  // права могли остаться снятыми, если тест упал раньше починки
  await fs.chmod(manifest, 0o755).catch(() => undefined);
  await backend.cleanup();
});

interface Mark {
  ino: bigint;
  mtimeNs: bigint;
  bytes: string;
}

/** Каждый файл и папка проекта: inode, mtime, байты (у папки — список имён, у нечитаемого файла — код отказа). */
async function marks(): Promise<Record<string, Mark>> {
  const out: Record<string, Mark> = {};
  const walk = async (at: string): Promise<void> => {
    const { ino, mtimeNs, ...stat } = await fs.lstat(at, { bigint: true }).then((stats) => ({
      ino: stats.ino,
      mtimeNs: stats.mtimeNs,
      dir: stats.isDirectory(),
    }));

    if (stat.dir) {
      const names = (await fs.readdir(at)).sort();

      out[path.relative(project.dir, at) || '.'] = { ino, mtimeNs, bytes: names.join('|') };

      for (const name of names) {
        await walk(path.join(at, name));
      }

      return;
    }

    const bytes = await fs.readFile(at, 'latin1').catch((error: { code: string }) => error.code);

    out[path.relative(project.dir, at)] = { ino, mtimeNs, bytes };
  };

  await walk(project.dir);

  return out;
}

/** Старит всё дерево: запись в тот же тик часов тоже видна по mtime. */
async function age(): Promise<void> {
  for (const name of Object.keys(await marks())) {
    await fs.utimes(path.join(project.dir, name), LONG_AGO, LONG_AGO);
  }
}

function mutations() {
  return storage.log.filter(({ op }) => MUTATIONS.includes(op));
}

function rename(id: string, name: string, clock = CLOCK_2) {
  return renameSchema({ adapter: storage, project }, { schemaId: id, name }, clock);
}

async function entriesOnDisk() {
  return json(await fs.readFile(manifest, 'utf8'))['schemas'] as Record<string, unknown>[];
}

async function nameInFile(file: string) {
  return json(await fs.readFile(file, 'utf8'))['name'];
}

type Reason = 'corrupt' | 'newer_version' | 'io';
const BREAKAGES: { name: string; reason: Reason; apply: () => Promise<void> }[] = [
  { name: 'garbage', reason: 'corrupt', apply: () => fs.writeFile(manifest, '{bad') },
  { name: 'an empty file', reason: 'corrupt', apply: () => fs.writeFile(manifest, '') },
  {
    name: 'a truncated file',
    reason: 'corrupt',
    apply: () => fs.writeFile(manifest, goodManifest.slice(0, goodManifest.length / 2)),
  },
  { name: 'JSON of another shape', reason: 'corrupt', apply: () => fs.writeFile(manifest, '[]') },
  {
    name: 'a newer format',
    reason: 'newer_version',
    apply: () =>
      fs.writeFile(manifest, JSON.stringify({ ...json(goodManifest), formatVersion: 99 })),
  },
  {
    name: 'no permission to read',
    reason: 'io',
    apply: async () => {
      await fs.chmod(manifest, 0o000);
      // контроль: под root права не действуют, и случай ничего бы не проверял
      await expect(fs.readFile(manifest)).rejects.toMatchObject({ code: 'EACCES' });
    },
  },
  {
    name: 'a folder in place of the file',
    reason: 'io',
    apply: async () => {
      await fs.rm(manifest);
      await fs.mkdir(manifest);
      await fs.writeFile(path.join(manifest, 'theirs.txt'), 'theirs');
    },
  },
];

async function repair(): Promise<void> {
  await fs.chmod(manifest, 0o755);
  await fs.rm(manifest, { recursive: true });
  await fs.writeFile(manifest, goodManifest);
}

describe.each(BREAKAGES)('renameSchema, project.json is $name', ({ reason, apply }) => {
  it('refuses with manifest_unreadable and leaves the disk as it was, down to mtime and inode', async () => {
    await apply();
    await age();
    const before = await marks();

    const result = await rename(idA, 'Renamed');

    expect(result).toEqual({
      ok: false,
      error: { code: 'manifest_unreadable', reason, path: manifest },
    });
    expect(mutations()).toEqual([]);
    expect(await marks()).toEqual(before);
    expect(await fs.readFile(fileA, 'utf8')).toBe(textA);
  });

  it('the same rename goes through once project.json is repaired', async () => {
    await apply();
    const refused = rename(idA, 'Renamed');

    expect((await refused).ok).toBe(false);
    await repair();

    unwrap(await rename(idA, 'Renamed'));

    expect(await nameInFile(fileA)).toBe('Renamed');
    expect((await entriesOnDisk()).map((entry) => [entry['id'], entry['name']])).toEqual([
      [idA, 'Renamed'],
      [idB, 'Beta'],
    ]);
    const reopened = unwrap(await openProject(storage, project.dir));

    expect(unwrap(await loadSchema(storage, reopened, idA)).name).toBe('Renamed');
  });

  it('breaks after the check, before the write: the schema file is put back byte for byte', async () => {
    const parked = storage.hold('writeText', fileA);
    const renaming = rename(idA, 'Renamed');

    await parked.reached;
    await apply();
    const broken = (await marks())['project.json'];

    parked.release();

    expect(await renaming).toEqual({
      ok: false,
      error: { code: 'manifest_unreadable', reason, path: manifest },
    });
    expect(mutations().map((call) => call.path)).toEqual([fileA, fileA]);
    expect(await fs.readFile(fileA, 'utf8')).toBe(textA);
    const after = await marks();

    expect(after['project.json']).toEqual(broken);
    expect(after['schemas']?.bytes).toBe('alpha.json|beta.json');
  });

  it('breaks after the check and the rollback fails too: the original error, no exception', async () => {
    const parked = storage.hold('writeText', fileA);
    const renaming = rename(idA, 'Renamed');

    await parked.reached;
    await apply();
    storage.failOn('writeBytes', { match: fileA }); // откат пишет байты, а не текст (SSD-762)
    parked.release();

    await expect(renaming).resolves.toEqual({
      ok: false,
      error: { code: 'manifest_unreadable', reason, path: manifest },
    });
    // откат действительно пробовали, а файл остался целым документом
    expect(mutations().map((call) => call.path)).toEqual([fileA, fileA]);
    expect(await nameInFile(fileA)).toBe('Renamed');

    await repair();
    unwrap(await rename(idA, 'Again'));
    expect(await nameInFile(fileA)).toBe('Again');
  });
});

describe('renameSchema, project.json is readable or absent', () => {
  it('changes both names and nothing else; the write is visible to the marks (control)', async () => {
    await age();
    const before = await marks();

    const renamed = unwrap(await rename(idA, 'Renamed'));

    expect(mutations().map((call) => call.path)).toEqual([fileA, manifest]);
    const after = await marks();

    for (const file of ['schemas/alpha.json', 'project.json']) {
      expect(after[file]?.ino).not.toBe(before[file]?.ino);
      expect(after[file]?.mtimeNs).not.toBe(before[file]?.mtimeNs);
    }

    expect(after['schemas']?.mtimeNs).not.toBe(before['schemas']?.mtimeNs);
    expect(after['schemas/beta.json']).toEqual(before['schemas/beta.json']);
    expect(Object.keys(after)).toEqual(Object.keys(before));

    expect(json(await fs.readFile(fileA, 'utf8'))).toEqual({ ...json(textA), name: 'Renamed' });
    const good = json(goodManifest);
    const [entryA, entryB] = good['schemas'] as Record<string, unknown>[];
    const expected = {
      ...good,
      updatedAt: ISO_2,
      schemas: [{ ...entryA, name: 'Renamed', updatedAt: ISO_2 }, entryB],
    };

    expect(expected).toMatchObject({ xProject: { keep: true }, schemas: [{ xEntry: 'keep' }, {}] });
    expect(json(await fs.readFile(manifest, 'utf8'))).toEqual(expected);
    expect(renamed.manifest).toEqual(expected);
  });

  it.each([
    ['before the call', false],
    ['between the check and the write', true],
  ])('an entry another writer added %s stays in project.json', async (_when, late) => {
    const theirs = { id: 'sch_theirs', file: 'schemas/theirs.json', name: 'Theirs', xForeign: 1 };
    const good = json(goodManifest);
    const withTheirs = handMade({
      ...good,
      schemas: [...(good['schemas'] as unknown[]), theirs],
    });
    const parked = storage.hold('writeText', fileA);

    if (!late) {
      await fs.writeFile(manifest, withTheirs);
    }

    const renaming = rename(idA, 'Renamed');

    await parked.reached;

    if (late) {
      await fs.writeFile(manifest, withTheirs);
    }

    parked.release();

    unwrap(await renaming);

    const entries = await entriesOnDisk();

    expect(entries.map((entry) => entry['name'])).toEqual(['Renamed', 'Beta', 'Theirs']);
    expect(entries[2]).toEqual(theirs);
  });

  it('a missing project.json is not a refusal: it is written again with the new name', async () => {
    await fs.rm(manifest);

    unwrap(await rename(idA, 'Renamed'));

    expect(await nameInFile(fileA)).toBe('Renamed');
    expect((await entriesOnDisk()).map((entry) => entry['name'])).toEqual(['Renamed', 'Beta']);
    expect(json(await fs.readFile(manifest, 'utf8'))['xProject']).toEqual({ keep: true });
  });

  it('a failed write of project.json: io, both files byte for byte', async () => {
    storage.failOn('writeText', { match: manifest });

    const result = await rename(idA, 'Renamed');

    expect(result).toMatchObject({ ok: false, error: { code: 'io', path: manifest } });
    expect(await fs.readFile(fileA, 'utf8')).toBe(textA);
    expect(await fs.readFile(manifest, 'utf8')).toBe(goodManifest);
  });

  it('two renames in a row: the second starts after the first is done and wins in both files', async () => {
    const parked = storage.hold('writeText', fileA);
    const first = rename(idA, 'One');
    const second = rename(idA, 'Two');

    await parked.reached;
    const calls = storage.log.length;

    await new Promise((resolve) => setImmediate(resolve));
    expect(storage.log.length).toBe(calls);
    parked.release();

    unwrap(await first);
    unwrap(await second);

    expect(mutations().map((call) => call.path)).toEqual([fileA, manifest, fileA, manifest]);
    expect(await nameInFile(fileA)).toBe('Two');
    expect((await entriesOnDisk()).map((entry) => entry['name'])).toEqual(['Two', 'Beta']);
  });
});

describe('renameSchema: the errors of the schema come before the one of project.json', () => {
  const CASES: {
    name: string;
    prepare?: () => Promise<void>;
    id?: string;
    to?: string;
    code: string;
  }[] = [
    { name: 'an empty name', to: '   ', code: 'invalid_name' },
    { name: 'an unknown id', id: 'sch_nobody', code: 'schema_not_found' },
    { name: 'an id that is a prototype key', id: 'constructor', code: 'schema_not_found' },
    { name: 'no schema file', prepare: () => fs.rm(fileA), code: 'not_found' },
    {
      name: 'a broken schema file',
      prepare: () => fs.writeFile(fileA, '{broken'),
      code: 'corrupt',
    },
    {
      name: 'a schema file of a newer format',
      prepare: () => fs.writeFile(fileA, JSON.stringify({ ...json(textA), formatVersion: 99 })),
      code: 'newer_version',
    },
  ];

  it.each(CASES)('$name', async ({ prepare, id, to, code }) => {
    await prepare?.();
    await fs.writeFile(manifest, '{bad');
    await age();
    const before = await marks();

    const result = await rename(id ?? idA, to ?? 'Renamed');

    expect(result).toMatchObject({ ok: false, error: { code } });
    expect(mutations()).toEqual([]);
    expect(await marks()).toEqual(before);
  });
});
