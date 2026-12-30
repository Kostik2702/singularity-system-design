import { describe, expect, it } from 'vitest';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { unwrap } from '@/storage/testing/results';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import {
  createProject,
  createSchema,
  listProjects,
  openProject,
  renameSchema,
  saveSchema,
} from '@/storage/projects/projects';

// Entries of `project.json` that name one schema file are repaired by the id inside that file.

const ROOT = '/projects';
const DIR = '/projects/shop';
const MANIFEST = `${DIR}/project.json`;
const SHARED = `${DIR}/schemas/x.json`;
const BIG = '12345678901234567890';

function entry(id: string, name: string, file = 'schemas/x.json') {
  return { id, name, file };
}

const SCHEMA_X = entry('sch_x', 'Orders');
const SHEET_PATH_Z = entry('sch_z', 'Delivery', 'schemas/z.json');
const SCHEMA_Y = entry('sch_y', 'Payment');

function sheet(id: unknown) {
  return JSON.stringify({
    formatVersion: 1,
    id,
    name: 'Old',
    kind: 'architecture',
    nodes: [],
    edges: [],
    layout: { nodes: {}, edges: {} },
  });
}

function manifestText(schemas: object[], root: object = {}) {
  return JSON.stringify({
    formatVersion: 1,
    id: 'prj_1',
    name: 'Shop',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...root,
    schemas,
  });
}

/** A project with `schemas` in `project.json` and `inside` as the id of the shared file; the log starts after. */
async function setup(
  schemas: object[] = [SCHEMA_X, SHEET_PATH_Z, SCHEMA_Y],
  inside: unknown = 'sch_y',
) {
  const storage = new ScriptedStorage(new MemoryStorage());

  await storage.mkdir(`${DIR}/schemas`);
  await storage.writeText(MANIFEST, manifestText(schemas));
  await storage.writeText(SHARED, sheet(inside));
  await storage.writeText(`${DIR}/schemas/z.json`, sheet('sch_z'));
  storage.log.length = 0;

  return storage;
}

function names(schemas: { name: string }[]) {
  return schemas.map((schema) => schema.name);
}

function schemaReads(storage: ScriptedStorage) {
  return storage.log.filter((call) => call.op === 'readBytes').map((call) => call.path);
}

describe('a project whose entries share a schema file (SSD-796)', () => {
  it.each([
    ['sch_y', { left: ['Delivery', 'Payment'], kept: 'Payment', removed: ['Orders'] }],
    ['sch_x', { left: ['Orders', 'Delivery'], kept: 'Orders', removed: ['Payment'] }],
  ])(
    'keeps the entry of %s in its place and tells the others',
    async (id, { left, kept, removed }) => {
      const storage = await setup([SCHEMA_X, SHEET_PATH_Z, SCHEMA_Y], id);
      const opened = await openProject(storage, DIR);

      expect(names(unwrap(opened).manifest.schemas)).toEqual(left);
      expect(opened).toMatchObject({ shared: [{ file: 'schemas/x.json', kept, removed }] });
      expect(await storage.readText(MANIFEST)).toBe(
        manifestText([SCHEMA_X, SHEET_PATH_Z, SCHEMA_Y]),
      );
      expect(storage.log.filter((call) => call.op.startsWith('write'))).toEqual([]);
    },
  );

  it('two shared files and three entries on one: an owner per file, names in the order of project.json', async () => {
    const storage = await setup(
      [
        entry('sch_a', 'A', 'schemas/a.json'),
        SCHEMA_X,
        entry('sch_b', 'B', 'schemas/a.json'),
        SCHEMA_Y,
        entry('sch_w', 'Orders'),
      ],
      'sch_y',
    );

    await storage.writeText(`${DIR}/schemas/a.json`, sheet('sch_b'));
    storage.log.length = 0;
    const opened = await openProject(storage, DIR);

    expect(names(unwrap(opened).manifest.schemas)).toEqual(['B', 'Payment']);
    expect(opened).toMatchObject({
      shared: [
        { file: 'schemas/a.json', kept: 'B', removed: ['A'] },
        { file: 'schemas/x.json', kept: 'Payment', removed: ['Orders', 'Orders'] },
      ],
    });
    expect(schemaReads(storage)).toEqual([`${DIR}/schemas/a.json`, SHARED]);
  });

  it('a healthy project reads no schema file and tells nothing', async () => {
    const storage = await setup([SHEET_PATH_Z, SCHEMA_Y]);
    const opened = await openProject(storage, DIR);

    expect(opened).not.toHaveProperty('shared');
    expect(schemaReads(storage)).toEqual([]);
    expect(storage.log).toHaveLength(3);
  });

  it('the list shows it as any project, with one read of the shared file', async () => {
    const storage = await setup();
    const [listed] = unwrap(await listProjects(storage, ROOT));

    expect(listed).not.toHaveProperty('error');
    expect(listed).toMatchObject({ manifest: { schemas: [SHEET_PATH_Z, SCHEMA_Y] } });
    expect(storage.log).toHaveLength(4);
    expect(schemaReads(storage)).toEqual([SHARED]);
  });

  it.each([
    ['not JSON', '{'],
    ['without an id', '{}'],
    ['with a number for an id', sheet(123)],
    ['of a schema that is not of the project', sheet('sch_q')],
    ['of a schema with a file of its own', sheet('sch_z')],
    ['with a reserved word for an id', sheet('constructor')],
    ['gone', null],
  ])('is corrupt as before when the shared file is %s', async (_, text) => {
    const storage = await setup();

    if (text === null) {
      await storage.remove(SHARED);
    } else {
      await storage.writeText(SHARED, text);
    }

    const opened = await openProject(storage, DIR);

    expect(opened).toMatchObject({
      ok: false,
      error: { code: 'corrupt', path: MANIFEST, formatErrors: [{ code: 'duplicate_file' }] },
    });
    expect(await storage.readText(MANIFEST)).toBe(manifestText([SCHEMA_X, SHEET_PATH_Z, SCHEMA_Y]));
  });

  it('a shared file that cannot be read is io, not damage, and the next try reads anew', async () => {
    const storage = await setup();

    storage.failOn('readBytes', { match: SHARED });
    expect(await openProject(storage, DIR)).toMatchObject({
      ok: false,
      error: { code: 'io', path: SHARED },
    });
    expect((await openProject(storage, DIR)).ok).toBe(true);
    const project = unwrap(await openProject(storage, DIR));

    storage.failOn('readBytes', { match: SHARED });
    expect(await createSchema({ adapter: storage, project }, 'New')).toMatchObject({
      ok: false,
      error: { code: 'manifest_unreadable', reason: 'io', path: MANIFEST },
    });
  });

  it.each([
    ['an id twice', [SCHEMA_X, SHEET_PATH_Z, SCHEMA_Y, SCHEMA_Y], 'corrupt'],
    ['a reserved id', [SCHEMA_X, SCHEMA_Y, entry('constructor', 'C', 'schemas/c.json')], 'corrupt'],
    [
      'a path out of schemas/',
      [
        { ...SCHEMA_X, file: 'schemas/../x.json' },
        { ...SCHEMA_Y, file: 'schemas/../x.json' },
      ],
      'corrupt',
    ],
  ])('%s: refused with no schema file read', async (_, schemas, code) => {
    const storage = await setup(schemas);

    expect(await openProject(storage, DIR)).toMatchObject({ ok: false, error: { code } });
    expect(schemaReads(storage)).toEqual([]);
  });

  it('the project id is checked first: another project is told and none of its files is read', async () => {
    const storage = await setup();
    const project = unwrap(await openProject(storage, DIR));

    await storage.writeText(MANIFEST, manifestText([SCHEMA_X, SCHEMA_Y], { id: 'prj_2' }));
    await storage.remove(SHARED);
    storage.log.length = 0;
    expect(await createSchema({ adapter: storage, project }, 'New')).toMatchObject({
      ok: false,
      error: { code: 'project_mismatch' },
    });
    expect(schemaReads(storage)).toEqual([]);
  });

  it('the first write repairs project.json: unknown fields and long numbers as they were', async () => {
    const storage = await setup([]);
    const text = `{"formatVersion":1,"id":"prj_1","name":"Shop","createdAt":"2026-01-01T00:00:00.000Z","updatedAt":"2026-01-01T00:00:00.000Z","n":${BIG}1,"schemas":[{"id":"sch_x","file":"schemas/x.json","name":"Orders","n":${BIG}2},{"id":"sch_z","file":"schemas/z.json","name":"Delivery","n":${BIG}3},{"id":"sch_y","file":"schemas/x.json","name":"Payment","n":${BIG}4}]}`;

    await storage.writeText(MANIFEST, text);
    const project = unwrap(await openProject(storage, DIR));

    unwrap(
      await renameSchema({ adapter: storage, project }, { schemaId: 'sch_z', name: 'Shipping' }),
    );
    const written = await storage.readText(MANIFEST);

    expect(written).not.toContain('sch_x');
    expect(written.match(/1234567890123456789\d\d/g)).toEqual([`${BIG}3`, `${BIG}4`, `${BIG}1`]);
    expect(await openProject(storage, DIR)).not.toHaveProperty('shared');
  });

  it.each([
    ['rename', 7],
    ['save', 7],
    ['create', 9],
  ])(
    '%s of a broken project: %i calls, two of them reads of the shared file',
    async (op, total) => {
      const storage = await setup();
      const project = unwrap(await openProject(storage, DIR));
      const schema = { formatVersion: 1, id: 'sch_y', name: 'Payment', kind: 'architecture' };

      storage.log.length = 0;

      if (op === 'rename') {
        unwrap(
          await renameSchema({ adapter: storage, project }, { schemaId: 'sch_y', name: 'Pay' }),
        );
      } else if (op === 'create') {
        unwrap(await createSchema({ adapter: storage, project }, 'New'));
      } else {
        unwrap(
          await saveSchema({ adapter: storage, project }, {
            ...schema,
            nodes: [],
            edges: [],
            layout: { nodes: {}, edges: {} },
          } as never),
        );
      }

      expect(storage.log).toHaveLength(total);
    },
  );

  it('a new project is not affected', async () => {
    const storage = new MemoryStorage();
    const created = unwrap(await createProject(storage, { root: ROOT, name: 'Shop' }));

    expect(await openProject(storage, created.dir)).not.toHaveProperty('shared');
  });
});
