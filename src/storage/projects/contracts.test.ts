import { describe, expect, it } from 'vitest';
import { emptySchema } from '../../model';
import type { ContractsFile, SchemaFile } from '../../model';
import { MemoryStorage } from '../adapters/memory/memory-storage';
import type { StorageAdapter } from '../adapter';
import { serializeContracts, serializeSchema } from '../serialization';
import { unwrap } from '../testing/results';
import { ScriptedStorage } from '../testing/scripted-storage';
import { asideName, isAsideTailKey, pathKey } from './contracts-sweep';
import {
  contractsFileOf,
  isReservedContractsName,
  loadContracts,
  saveContracts,
  setAsideContracts,
} from './contracts';
import { createProject, createSchema, loadSchema, openProject, saveSchema } from './projects';
import type { Project, ProjectResult } from './types';

const ROOT = '/projects';
const DIR = '/projects/chat-app';
const SCHEMAS = `${DIR}/schemas`;
const T0 = '2026-01-01T00:00:00.000Z';
const T1 = '2026-12-18T10:20:30.456Z';
const STAMP = '20261218T102030Z';
const at = (iso: string): { now: () => Date } => ({ now: () => new Date(iso) });

const scripted = (): ScriptedStorage<MemoryStorage> => new ScriptedStorage(new MemoryStorage());

interface Fixture {
  storage: ScriptedStorage<MemoryStorage>;
  project: Project;
  schema: SchemaFile;
  /** Path of the contracts file of `schema`. */
  cPath: string;
}

/** A project with one schema "Orders" (file `schemas/orders.json`). */
async function setup(): Promise<Fixture> {
  const storage = scripted();
  const created = unwrap(await createProject(storage, ROOT, 'Chat App', at(T0)));
  const { project, schema } = unwrap(await createSchema(storage, created, 'Orders', at(T0)));
  expect(project.manifest.schemas[0]!.file).toBe('schemas/orders.json');
  storage.log.length = 0;
  return { storage, project, schema, cPath: `${SCHEMAS}/orders.contracts.json` };
}

const docOf = (schemaId: string, edges: Record<string, unknown[]> = {}): ContractsFile => ({
  formatVersion: 1,
  schemaId,
  edges: { e_1: [{ id: 'c_1', form: 'http', method: 'GET', path: '/a' }], ...edges },
});

const textOf = (doc: ContractsFile): string => serializeContracts(doc);

const put = (storage: StorageAdapter, path: string, text: string): Promise<void> =>
  storage.writeText(path, text);

/** The check of a write against the entries on disk reads `project.json` (SSD-678); the rest of the log is what a test looks at. */
const withoutManifestRead = (storage: ScriptedStorage): ScriptedStorage['log'] =>
  storage.log.filter((c) => !(c.op === 'readText' && c.path === `${DIR}/project.json`));

const names = async (storage: StorageAdapter, dir = SCHEMAS): Promise<string[]> =>
  (await storage.list(dir)).map((entry) => entry.name);

const withSchemas = (project: Project, schemas: Project['manifest']['schemas']): Project => ({
  ...project,
  manifest: { ...project.manifest, schemas },
});

function errorOf(result: ProjectResult<unknown>) {
  if (result.ok) throw new Error(`expected an error, got ${JSON.stringify(result.value)}`);
  return result.error;
}

/** Operations that touched a path of the contracts files (any file of `schemas/` named like one). */
const touchedContracts = (storage: ScriptedStorage): string[] =>
  storage.log.filter((call) => /\.contracts[.\w-]*\.json$/i.test(call.path)).map((c) => c.op);

describe('contractsFileOf', () => {
  it.each([
    ['schemas/a.json', 'schemas/a.contracts.json'],
    ['schemas/a.b.json', 'schemas/a.b.contracts.json'],
    ['schemas/a', 'schemas/a.contracts.json'],
    ['schemas/a.JSON', 'schemas/a.JSON.contracts.json'],
    ['schemas/a.contracts.json', 'schemas/a.contracts.contracts.json'],
    ['schemas/.json', 'schemas/.contracts.json'],
  ])('%s -> %s', (file, expected) => {
    expect(contractsFileOf(file)).toBe(expected);
  });
});

describe('isReservedContractsName', () => {
  it.each([
    'a.contracts.json',
    '.contracts.json',
    'a.b.contracts.json',
    'a.contracts.20261218T102030Z.bak.json',
    'a.contracts.20261218T102030Z-2.bak.json',
    'a.contracts.20261218T102030Z-13.bak.json',
    'a.contracts.20261218t102030z.bak.json',
    'a.contracts.contracts.20261218T102030Z.bak.json',
    'A.CONTRACTS.20261218T102030Z-2.BAK.JSON',
    'a.contracts.20261218T102030Z.Bak.Json',
  ])('%s is reserved', (name) => {
    expect(isReservedContractsName(name)).toBe(true);
  });

  it.each([
    'a.json',
    'a.contracts',
    'a.contracts.json.bak',
    'a.contracts.bak.json',
    'a.contracts.2026121T102030Z.bak.json',
    'a.contracts.20261218T102030.bak.json',
    'a.contracts.20261218T102030Z-.bak.json',
    'a.contracts.20261218t102030.BAK.JSON',
    'a.contracts.20261218T102030Z-.BAK.JSON',
    'a.contracts.20261218T102030Z-2-3.bak.json',
    'a.contracts.20261218T102030Z-0.bak.json',
    'a.contracts.20261218T102030Z-01.bak.json',
    'a.contracts.20261218T102030Z-1.bak.json',
    'a.contracts.20261218T102030Z-02.bak.json',
    'a.contracts.20261218T102030Z--2.bak.json',
    'contracts.json',
    '.a.contracts.json.k3j9.tmp',
  ])('%s is not reserved', (name) => {
    expect(isReservedContractsName(name)).toBe(false);
  });
});

describe('the one rule of the copy name (contracts-sweep)', () => {
  it('asideName writes <stem>.<stamp>[-n].bak.json: no number for the first, -n from 2', () => {
    expect(asideName('a.contracts', STAMP, 1)).toBe(`a.contracts.${STAMP}.bak.json`);
    expect(asideName('a.contracts', STAMP, 2)).toBe(`a.contracts.${STAMP}-2.bak.json`);
    expect(asideName('a.contracts', STAMP, 13)).toBe(`a.contracts.${STAMP}-13.bak.json`);
  });

  it.each([1, 2, 3, 10, 123])('a name asideName makes (n = %i) is a copy, in any case', (n) => {
    const name = asideName('a.contracts', STAMP, n);
    expect(isAsideTailKey(pathKey(name).slice('a.contracts.'.length))).toBe(true);
    expect(isReservedContractsName(name)).toBe(true);
    expect(isReservedContractsName(name.toUpperCase())).toBe(true);
    expect(isReservedContractsName(name.toLowerCase())).toBe(true);
  });

  it.each([
    '',
    '.bak.json',
    '20261218T102030Z.bak',
    '2026121T102030Z.bak.json',
    'x20261218t102030z.bak.json',
  ])('isAsideTailKey rejects %j', (tail) => {
    expect(isAsideTailKey(tail)).toBe(false);
  });
});

describe('loadContracts', () => {
  it('ours: the file of the schema with its own id', async () => {
    const { storage, project, schema, cPath } = await setup();
    const doc = docOf(schema.id);
    await put(storage, cPath, textOf(doc));
    expect(unwrap(await loadContracts(storage, project, schema.id))).toEqual({ kind: 'ours', doc });
  });

  it('absent: no file; nothing is written', async () => {
    const { storage, project, schema } = await setup();
    expect(unwrap(await loadContracts(storage, project, schema.id))).toEqual({ kind: 'absent' });
    expect(storage.log.filter((c) => c.op !== 'readText' && c.op !== 'exists')).toEqual([]);
  });

  it('absent: the schemas folder itself is missing', async () => {
    const { storage, project, schema } = await setup();
    await storage.remove(SCHEMAS);
    expect(unwrap(await loadContracts(storage, project, schema.id))).toEqual({ kind: 'absent' });
  });

  it('leftover: the file of a schema that is not in the project (С-12)', async () => {
    const { storage, project, schema, cPath } = await setup();
    await put(storage, cPath, textOf(docOf('sch_gone')));
    expect(unwrap(await loadContracts(storage, project, schema.id))).toEqual({
      kind: 'leftover',
      ownerId: 'sch_gone',
    });
  });

  it('foreign: the file of another live schema of the project (С-13)', async () => {
    const { storage, project, schema, cPath } = await setup();
    const second = unwrap(await createSchema(storage, project, 'Billing', at(T0)));
    await put(storage, cPath, textOf(docOf(second.schema.id)));
    expect(unwrap(await loadContracts(storage, second.project, schema.id))).toEqual({
      kind: 'foreign',
      ownerId: second.schema.id,
    });
  });

  describe('corrupt (С-08): the error carries the path and the file stays as it is', () => {
    const cases: [string, string][] = [
      ['not JSON', '{не json'],
      ['an empty file', ''],
      ['the wrong shape', '{"formatVersion":1,"schemaId":"x"}'],
      ['a root that is not an object', '[1,2]'],
      ['the reserved key', '{"formatVersion":1,"schemaId":"x","edges":{"__proto__":[]}}'],
      ['contracts that are not a list', '{"formatVersion":1,"schemaId":"x","edges":{"e":{}}}'],
      [
        'a file of another kind: a schema',
        serializeSchema(emptySchema({ id: 'sch_x', name: 'N', kind: 'architecture' })),
      ],
      [
        'a file of another kind: project.json',
        '{"formatVersion":1,"id":"prj_1","name":"P","schemas":[]}',
      ],
    ];
    it.each(cases)('%s', async (_name, text) => {
      const { storage, project, schema, cPath } = await setup();
      await put(storage, cPath, text);
      storage.log.length = 0;
      const error = errorOf(await loadContracts(storage, project, schema.id));
      expect(error.code).toBe('corrupt');
      expect(error.path).toBe(cPath);
      expect(error.formatErrors?.length).toBeGreaterThan(0);
      expect(await storage.readText(cPath)).toBe(text);
      expect(storage.log.filter((c) => c.op === 'writeText' || c.op === 'remove')).toEqual([]);
    });
  });

  it('newer_version: a file of version 2 is reported and left alone (С-09)', async () => {
    const { storage, project, schema, cPath } = await setup();
    const text = '{"formatVersion":2,"schemaId":"x","edges":{},"somethingNew":true}';
    await put(storage, cPath, text);
    const error = errorOf(await loadContracts(storage, project, schema.id));
    expect(error).toMatchObject({ code: 'newer_version', path: cPath });
    expect(await storage.readText(cPath)).toBe(text);
  });

  it('io: a read that fails, and a folder where the file should be', async () => {
    const { storage, project, schema, cPath } = await setup();
    await put(storage, cPath, textOf(docOf(schema.id)));
    storage.failOn('readText', cPath);
    expect(errorOf(await loadContracts(storage, project, schema.id))).toMatchObject({
      code: 'io',
      path: cPath,
      storageCode: 'io',
    });
    await storage.remove(cPath);
    await storage.mkdir(cPath);
    expect(errorOf(await loadContracts(storage, project, schema.id))).toMatchObject({
      code: 'io',
      path: cPath,
    });
  });

  it('schema_not_found and unsafe_path come from the schema entry, as for loadSchema', async () => {
    const { storage, project } = await setup();
    expect(errorOf(await loadContracts(storage, project, 'sch_nope')).code).toBe(
      'schema_not_found',
    );
    const bad = withSchemas(project, [{ id: 'sch_bad', file: '../x.json', name: 'Bad' }]);
    expect(errorOf(await loadContracts(storage, bad, 'sch_bad')).code).toBe('unsafe_path');
  });

  describe('contracts_path_conflict (С-20): no read and no write', () => {
    it.each(['schemas/orders.contracts.json', 'schemas/Orders.Contracts.JSON'])(
      'another schema has the file %s',
      async (otherFile) => {
        const { storage, project, schema, cPath } = await setup();
        const crowded = withSchemas(project, [
          ...project.manifest.schemas,
          { id: 'sch_other', file: otherFile, name: 'Other' },
        ]);
        await put(storage, cPath, textOf(docOf('sch_other')));
        storage.log.length = 0;
        const error = errorOf(await loadContracts(storage, crowded, schema.id));
        expect(error).toMatchObject({
          code: 'contracts_path_conflict',
          path: cPath,
          ownerName: 'Other',
          ownerId: 'sch_other',
        });
        expect(storage.log).toEqual([]);
      },
    );

    it('two schemas with one name: ownerId is the id of the one that holds the file', async () => {
      const { storage, project, schema } = await setup();
      const crowded = withSchemas(project, [
        ...project.manifest.schemas,
        { id: 'sch_twin1', file: 'schemas/t1.json', name: 'Twin' },
        { id: 'sch_twin2', file: 'schemas/orders.contracts.json', name: 'Twin' },
      ]);
      expect(errorOf(await loadContracts(storage, crowded, schema.id))).toMatchObject({
        code: 'contracts_path_conflict',
        ownerName: 'Twin',
        ownerId: 'sch_twin2',
      });
    });

    it('another schema has the file named with the other Unicode form (NFD against NFC)', async () => {
      const { storage, project } = await setup();
      const crowded = withSchemas(project, [
        { id: 'sch_a', file: 'schemas/caf\u00e9.json', name: 'A' },
        { id: 'sch_b', file: 'schemas/cafe\u0301.contracts.json', name: 'B' },
      ]);
      storage.log.length = 0;
      expect(errorOf(await loadContracts(storage, crowded, 'sch_a'))).toMatchObject({
        code: 'contracts_path_conflict',
        ownerName: 'B',
      });
      expect(storage.log).toEqual([]);
    });

    it.each([
      ['stra\u00dfe', 'strasse'],
      ['strasse', 'stra\u00dfe'],
      ['\u017fx', 'sx'],
      ['sx', '\u017fx'],
      ['stra\u1e9ee', 'stra\u00dfe'],
      ['stra\u00dfe', 'stra\u1e9ee'],
      ['stra\u1e9ee', 'strasse'],
      ['strasse', 'stra\u1e9ee'],
      ['\u0390', '\u03aa\u0301'],
      ['\u03aa\u0301', '\u0390'],
      ['stra\u1e9e\u0301e', 'stra\u00df\u0301e'],
      ['stra\u00df\u0301e', 'stra\u1e9e\u0301e'],
    ])(
      'another schema has the file named with the APFS fold: %s against %s',
      async (own, other) => {
        const { storage, project } = await setup();
        const crowded = withSchemas(project, [
          { id: 'sch_a', file: `schemas/${own}.json`, name: 'A' },
          { id: 'sch_b', file: `schemas/${other}.contracts.json`, name: 'B' },
        ]);
        storage.log.length = 0;
        expect(errorOf(await loadContracts(storage, crowded, 'sch_a'))).toMatchObject({
          code: 'contracts_path_conflict',
          ownerName: 'B',
        });
        expect(storage.log).toEqual([]);
      },
    );

    it('the three functions refuse the same way, before the first storage call', async () => {
      const { storage, project, schema, cPath } = await setup();
      const crowded = withSchemas(project, [
        ...project.manifest.schemas,
        { id: 'sch_other', file: 'schemas/orders.contracts.json', name: 'Other' },
      ]);
      const before = await storage.readText(`${DIR}/project.json`);
      storage.log.length = 0;
      for (const result of [
        await loadContracts(storage, crowded, schema.id),
        await saveContracts(storage, crowded, schema.id, docOf(schema.id), { kind: 'absent' }),
        await saveContracts(storage, crowded, schema.id, docOf(schema.id), { kind: 'ours' }),
        await setAsideContracts(storage, crowded, schema.id),
      ]) {
        expect(errorOf(result)).toMatchObject({
          code: 'contracts_path_conflict',
          ownerName: 'Other',
        });
      }
      expect(storage.log).toEqual([]);
      expect(await storage.exists(cPath)).toBe(false);
      expect(await storage.readText(`${DIR}/project.json`)).toBe(before);
    });
  });

  describe('contracts_path_conflict, two entries with one contracts file (SSD-509): both refused', () => {
    it.each([
      ['schemas/a.json', 'schemas/a', 'a.contracts.json'],
      ['schemas/straße.json', 'schemas/strasse.json', 'strasse.contracts.json'],
    ])('entries %s and %s', async (fileA, fileB, cName) => {
      const { storage, project } = await setup();
      const crowded = withSchemas(project, [
        { id: 'sch_a', file: fileA, name: 'A' },
        { id: 'sch_b', file: fileB, name: 'B' },
      ]);
      // the two files are one on the disk of the folder, whichever way the names are written
      expect(pathKey(contractsFileOf(fileA))).toBe(pathKey(contractsFileOf(fileB)));
      const path = `${SCHEMAS}/${cName}`;
      const bytes = textOf(docOf('sch_a'));
      await put(storage, path, bytes);
      const manifest = await storage.readText(`${DIR}/project.json`);
      storage.log.length = 0;

      for (const [own, other, ownName, ownFile] of [
        ['sch_a', 'sch_b', 'B', fileB],
        ['sch_b', 'sch_a', 'A', fileA],
      ] as const) {
        const refused = [
          await loadContracts(storage, crowded, own),
          await saveContracts(storage, crowded, own, docOf(own), { kind: 'ours' }),
          await saveContracts(storage, crowded, own, docOf(own), { kind: 'absent' }),
          await setAsideContracts(storage, crowded, own),
        ];
        for (const result of refused) {
          expect(errorOf(result)).toMatchObject({
            code: 'contracts_path_conflict',
            ownerName: ownName,
            ownerId: other,
            clash: 'contracts',
            ownerFile: ownFile,
          });
        }
      }
      expect(storage.log).toEqual([]);
      expect(await storage.readText(path)).toBe(bytes);
      expect((await names(storage)).filter((n) => n.includes('contracts'))).toEqual([cName]);
      expect(await storage.readText(`${DIR}/project.json`)).toBe(manifest);
    });

    it('the refusal does not depend on the order of the entries', async () => {
      const { storage, project } = await setup();
      const entries = [
        { id: 'sch_a', file: 'schemas/a.json', name: 'A' },
        { id: 'sch_b', file: 'schemas/a', name: 'B' },
      ];
      for (const order of [entries, [...entries].reverse()]) {
        const crowded = withSchemas(project, order);
        expect(errorOf(await loadContracts(storage, crowded, 'sch_a'))).toMatchObject({
          ownerId: 'sch_b',
        });
        expect(errorOf(await loadContracts(storage, crowded, 'sch_b'))).toMatchObject({
          ownerId: 'sch_a',
        });
      }
    });

    it('the clash with the schema file of another entry has no `clash` field', async () => {
      const { storage, project, schema } = await setup();
      const crowded = withSchemas(project, [
        ...project.manifest.schemas,
        { id: 'sch_other', file: 'schemas/orders.contracts.json', name: 'Other' },
      ]);
      const error = errorOf(await loadContracts(storage, crowded, schema.id));
      expect(error.ownerId).toBe('sch_other');
      expect(error).not.toHaveProperty('clash');
      expect(error).not.toHaveProperty('ownerFile');
    });

    it('an entry without a pair reads and writes as before', async () => {
      const { storage, project } = await setup();
      const crowded = withSchemas(project, [
        { id: 'sch_a', file: 'schemas/a.json', name: 'A' },
        { id: 'sch_b', file: 'schemas/b.json', name: 'B' },
      ]);
      const path = `${SCHEMAS}/a.contracts.json`;
      await put(storage, path, textOf(docOf('sch_a')));
      expect(unwrap(await loadContracts(storage, crowded, 'sch_a')).kind).toBe('ours');
      expect(unwrap(await loadContracts(storage, crowded, 'sch_b')).kind).toBe('absent');
      const doc = docOf('sch_a', { e_2: [] });
      unwrap(await saveContracts(storage, crowded, 'sch_a', doc, { kind: 'ours' }));
      expect(await storage.readText(path)).toBe(textOf(doc));
    });
  });

  it('waits for the writes of the project started before it (С-16)', async () => {
    const { storage, project, schema, cPath } = await setup();
    await put(storage, cPath, textOf(docOf(schema.id)));
    const held = storage.hold('writeText', cPath);
    const next = docOf(schema.id, { e_2: [{ id: 'c_2', form: 'generic', operation: 'op' }] });
    const saving = saveContracts(storage, project, schema.id, next, { kind: 'ours' });
    await held.reached;
    // the read must start after the write has ended: both are seen at the inner storage, in the order they reach it
    const inner = storage.inner;
    const innerWrite = inner.writeText.bind(inner);
    const innerRead = inner.readText.bind(inner);
    let writeDone = false;
    let writeDoneAtRead: boolean | null = null;
    inner.writeText = async (path, text) => {
      await innerWrite(path, text);
      if (path === cPath) writeDone = true;
    };
    inner.readText = (path) => {
      if (path === cPath) writeDoneAtRead = writeDone;
      return innerRead(path);
    };
    storage.log.length = 0;
    const loading = loadContracts(storage, project, schema.id);
    held.release();
    unwrap(await saving);
    expect(unwrap(await loading)).toEqual({ kind: 'ours', doc: next });
    expect(writeDoneAtRead).toBe(true);
    expect(storage.log.filter((c) => c.op === 'readText' && c.path === cPath)).toHaveLength(1);
  });
});

describe('saveContracts', () => {
  it('base ours: writes the file and the two updatedAt, no copy, the schema file untouched', async () => {
    const { storage, project, schema, cPath } = await setup();
    const schemaBefore = await storage.readText(`${SCHEMAS}/orders.json`);
    const doc = docOf(schema.id);
    const saved = unwrap(
      await saveContracts(storage, project, schema.id, doc, { kind: 'ours' }, at(T1)),
    );
    expect(saved.aside).toBeNull();
    expect(await storage.readText(cPath)).toBe(textOf(doc));
    expect(saved.project.manifest.updatedAt).toBe(T1);
    expect(saved.project.manifest.schemas[0]).toMatchObject({
      id: schema.id,
      name: 'Orders',
      updatedAt: T1,
    });
    // an id of no schema: at the open below only the name keeps the file (past the log of the writes)
    await put(storage.inner, cPath, textOf(docOf('sch_gone')));
    expect(unwrap(await openProject(storage, DIR))).toEqual(saved.project);
    expect(await names(storage)).toEqual(['orders.contracts.json', 'orders.json']);
    expect(await storage.readText(`${SCHEMAS}/orders.json`)).toBe(schemaBefore);
    expect(storage.log.filter((c) => c.op === 'writeText').map((c) => c.path)).toEqual([
      cPath,
      `${DIR}/project.json`,
    ]);
  });

  it('a second save with the base ours that the caller keeps never copies', async () => {
    const { storage, project, schema, cPath } = await setup();
    const first = unwrap(
      await saveContracts(
        storage,
        project,
        schema.id,
        docOf(schema.id),
        { kind: 'absent' },
        at(T1),
      ),
    );
    expect(first.aside).toBeNull();
    const next = docOf(schema.id, { e_2: [{ id: 'c_2', form: 'generic', operation: 'op' }] });
    const second = unwrap(
      await saveContracts(storage, first.project, schema.id, next, { kind: 'ours' }, at(T1)),
    );
    expect(second.aside).toBeNull();
    expect(await names(storage)).toEqual(['orders.contracts.json', 'orders.json']);
    expect(await storage.readText(cPath)).toBe(textOf(next));
  });

  it('base absent and still no file: writes without a copy', async () => {
    const { storage, project, schema, cPath } = await setup();
    const saved = unwrap(
      await saveContracts(
        storage,
        project,
        schema.id,
        docOf(schema.id),
        { kind: 'absent' },
        at(T1),
      ),
    );
    expect(saved.aside).toBeNull();
    expect(await names(storage)).toEqual(['orders.contracts.json', 'orders.json']);
    expect(await storage.exists(cPath)).toBe(true);
  });

  it('base absent, the file appeared: it goes to a copy first, then ours is written (С-21)', async () => {
    const { storage, project, schema, cPath } = await setup();
    const appeared = 'text from git pull\n';
    await put(storage, cPath, appeared);
    storage.log.length = 0;
    const doc = docOf(schema.id);
    const saved = unwrap(
      await saveContracts(storage, project, schema.id, doc, { kind: 'absent' }, at(T1)),
    );
    const copy = `${SCHEMAS}/orders.contracts.${STAMP}.bak.json`;
    expect(saved.aside).toBe(copy);
    expect(await storage.readText(copy)).toBe(appeared);
    expect(await storage.readText(cPath)).toBe(textOf(doc));
    expect(isReservedContractsName('orders.contracts.20261218T102030Z.bak.json')).toBe(true);
    const writes = storage.log.filter((c) => c.op.startsWith('write')).map((c) => c.path);
    expect(writes).toEqual([copy, cPath, `${DIR}/project.json`]);
    expect(storage.log.find((c) => c.path === copy)?.op).toBe('writeBytes');
  });

  it.each([
    ['not JSON', '{не json'],
    ['the file of another live schema', '{"formatVersion":1,"schemaId":"sch_other","edges":{}}'],
    ['a plain empty file', ''],
  ])(
    'base absent, the file that appeared is %s: kept byte for byte in the copy, never lost',
    async (_n, text) => {
      const { storage, project, schema, cPath } = await setup();
      await put(storage, cPath, text);
      const saved = unwrap(
        await saveContracts(
          storage,
          project,
          schema.id,
          docOf(schema.id),
          { kind: 'absent' },
          at(T1),
        ),
      );
      expect(saved.aside).not.toBeNull();
      expect(await storage.readText(saved.aside!)).toBe(text);
    },
  );

  it('base leftover: the same remnant is replaced without a copy (FR-94)', async () => {
    const { storage, project, schema, cPath } = await setup();
    await put(storage, cPath, textOf(docOf('sch_gone')));
    const saved = unwrap(
      await saveContracts(
        storage,
        project,
        schema.id,
        docOf(schema.id),
        { kind: 'leftover', ownerId: 'sch_gone' },
        at(T1),
      ),
    );
    expect(saved.aside).toBeNull();
    expect(await names(storage)).toEqual(['orders.contracts.json', 'orders.json']);
  });

  it.each([
    ['another remnant', textOf(docOf('sch_other_gone'))],
    ['a file of our own schema', textOf(docOf('SELF'))],
    ['damaged text', '{не json'],
  ])('base leftover, the owner changed to %s: copied first (С-21)', async (_n, text) => {
    const { storage, project, schema, cPath } = await setup();
    const now = text.replace('SELF', schema.id);
    await put(storage, cPath, now);
    const saved = unwrap(
      await saveContracts(
        storage,
        project,
        schema.id,
        docOf(schema.id),
        { kind: 'leftover', ownerId: 'sch_gone' },
        at(T1),
      ),
    );
    expect(saved.aside).toBe(`${SCHEMAS}/orders.contracts.${STAMP}.bak.json`);
    expect(await storage.readText(saved.aside!)).toBe(now);
  });

  it('base leftover and the file is gone by now: nothing to keep, written without a copy', async () => {
    const { storage, project, schema } = await setup();
    const saved = unwrap(
      await saveContracts(
        storage,
        project,
        schema.id,
        docOf(schema.id),
        { kind: 'leftover', ownerId: 'sch_gone' },
        at(T1),
      ),
    );
    expect(saved.aside).toBeNull();
  });

  it.each([
    ['absent', { kind: 'absent' }],
    ['leftover', { kind: 'leftover', ownerId: 'sch_gone' }],
  ] as const)(
    'base %s, a file of a NEWER version appeared: refused, no copy, no write (С-09 over С-21)',
    async (_n, base) => {
      const { storage, project, schema, cPath } = await setup();
      const newer = '{"formatVersion":2,"schemaId":"sch_gone","edges":{}}';
      await put(storage, cPath, newer);
      const manifest = await storage.readText(`${DIR}/project.json`);
      storage.log.length = 0;
      const error = errorOf(
        await saveContracts(storage, project, schema.id, docOf(schema.id), base, at(T1)),
      );
      expect(error).toMatchObject({ code: 'newer_version', path: cPath });
      expect(withoutManifestRead(storage).filter((c) => c.op !== 'readBytes')).toEqual([]);
      expect(await storage.readText(cPath)).toBe(newer);
      expect(await names(storage)).toEqual(['orders.contracts.json', 'orders.json']);
      expect(await storage.readText(`${DIR}/project.json`)).toBe(manifest);
    },
  );

  it('base ours: a file of a newer version is not looked at, the write goes through (no read)', async () => {
    const { storage, project, schema, cPath } = await setup();
    await put(storage, cPath, '{"formatVersion":2,"schemaId":"x","edges":{}}');
    storage.log.length = 0;
    unwrap(
      await saveContracts(storage, project, schema.id, docOf(schema.id), { kind: 'ours' }, at(T1)),
    );
    expect(storage.log.filter((c) => c.op === 'readText' && c.path === cPath)).toEqual([]);
  });

  it.each([
    ['ours', { kind: 'ours' }],
    ['absent', { kind: 'absent' }],
    ['leftover', { kind: 'leftover', ownerId: 'sch_gone' }],
  ] as const)(
    'base %s, the document is of another schema: refused before any read or write (schema_mismatch)',
    async (_n, base) => {
      const { storage, project, schema, cPath } = await setup();
      const before = textOf(docOf(schema.id));
      await put(storage, cPath, before);
      const manifest = await storage.readText(`${DIR}/project.json`);
      storage.log.length = 0;
      const error = errorOf(
        await saveContracts(storage, project, schema.id, docOf('sch_gone'), base, at(T1)),
      );
      expect(error).toMatchObject({ code: 'schema_mismatch', path: cPath, schemaId: 'sch_gone' });
      expect(storage.log).toEqual([]);
      expect(await storage.readText(cPath)).toBe(before);
      expect(await storage.readText(`${DIR}/project.json`)).toBe(manifest);
    },
  );

  it('a failed copy: the file is not written, the error is returned, nothing else changes (С-21)', async () => {
    const { storage, project, schema, cPath } = await setup();
    const appeared = 'appeared\n';
    await put(storage, cPath, appeared);
    const manifest = await storage.readText(`${DIR}/project.json`);
    storage.failOn('writeBytes', (path) => path.endsWith('.bak.json'));
    const error = errorOf(
      await saveContracts(
        storage,
        project,
        schema.id,
        docOf(schema.id),
        { kind: 'absent' },
        at(T1),
      ),
    );
    expect(error.code).toBe('io');
    expect(await storage.readText(cPath)).toBe(appeared);
    expect(await names(storage)).toEqual(['orders.contracts.json', 'orders.json']);
    expect(await storage.readText(`${DIR}/project.json`)).toBe(manifest);
  });

  it('a failed write of the file: the error is returned, the old text stands', async () => {
    const { storage, project, schema, cPath } = await setup();
    const old = textOf(docOf(schema.id));
    await put(storage, cPath, old);
    const manifest = await storage.readText(`${DIR}/project.json`);
    storage.failOn('writeText', cPath);
    const error = errorOf(
      await saveContracts(
        storage,
        project,
        schema.id,
        docOf(schema.id, { e_2: [] }),
        { kind: 'ours' },
        at(T1),
      ),
    );
    expect(error).toMatchObject({ code: 'io', path: cPath });
    expect(await storage.readText(cPath)).toBe(old);
    expect(await storage.readText(`${DIR}/project.json`)).toBe(manifest);
  });

  it('a failed read of the disk with a base other than ours: error, nothing written', async () => {
    const { storage, project, schema, cPath } = await setup();
    await put(storage, cPath, 'x');
    storage.failOn('readBytes', cPath);
    expect(
      errorOf(
        await saveContracts(storage, project, schema.id, docOf(schema.id), { kind: 'absent' }),
      ).code,
    ).toBe('io');
    expect(await storage.readText(cPath)).toBe('x');
    expect(await names(storage)).toEqual(['orders.contracts.json', 'orders.json']);
  });

  it('when project.json fails after the file was written, the file stands and the error is returned', async () => {
    const { storage, project, schema, cPath } = await setup();
    storage.failOn('writeText', `${DIR}/project.json`);
    const doc = docOf(schema.id);
    const error = errorOf(
      await saveContracts(storage, project, schema.id, doc, { kind: 'ours' }, at(T1)),
    );
    expect(error.code).toBe('io');
    expect(await storage.readText(cPath)).toBe(textOf(doc));
  });

  it('only the stamp failed, the file appeared meanwhile: written is true and the copy is told (R1-2, С-21)', async () => {
    const { storage, project, schema, cPath } = await setup();
    const appeared = textOf(docOf(schema.id, { e_9: [] }));
    await put(storage, cPath, appeared);
    storage.failOn('writeText', `${DIR}/project.json`);
    const doc = docOf(schema.id);
    const failure = await saveContracts(
      storage,
      project,
      schema.id,
      doc,
      { kind: 'absent' },
      at(T1),
    );
    expect(failure).toMatchObject({
      ok: false,
      error: { code: 'io', path: `${DIR}/project.json` },
      written: true,
      aside: `${SCHEMAS}/orders.contracts.${STAMP}.bak.json`,
    });
    expect(await storage.readText(cPath)).toBe(textOf(doc));
    expect(await storage.readText(`${SCHEMAS}/orders.contracts.${STAMP}.bak.json`)).toBe(appeared);
  });

  it('only the stamp failed, the base is ours: written is true and there is no copy (R1-2)', async () => {
    const { storage, project, schema } = await setup();
    storage.failOn('writeText', `${DIR}/project.json`);
    const failure = await saveContracts(
      storage,
      project,
      schema.id,
      docOf(schema.id),
      { kind: 'ours' },
      at(T1),
    );
    expect(failure).toMatchObject({ ok: false, written: true, aside: null });
  });

  it('a failure before the file was written is not written: no copy, or the copy that lies already (R1-2)', async () => {
    const { storage, project, schema, cPath } = await setup();
    const doc = docOf(schema.id);
    // the file itself fails with the base ours
    storage.failOn('writeText', cPath);
    expect(
      await saveContracts(storage, project, schema.id, doc, { kind: 'ours' }, at(T1)),
    ).toMatchObject({ ok: false, written: false, aside: null });
    // the copy fails: nothing was written
    await put(storage, cPath, 'old');
    storage.failOn('writeBytes', (path) => path.endsWith('.bak.json'));
    expect(
      await saveContracts(storage, project, schema.id, doc, { kind: 'absent' }, at(T1)),
    ).toMatchObject({ ok: false, written: false, aside: null });
    expect(await storage.readText(cPath)).toBe('old');
  });

  it('the copy was made and the file itself failed: written is false, the copy is named (R1-2)', async () => {
    const { storage, project, schema, cPath } = await setup();
    await put(storage, cPath, 'old');
    storage.failOn('writeText', cPath);
    const failure = await saveContracts(
      storage,
      project,
      schema.id,
      docOf(schema.id),
      { kind: 'absent' },
      at(T1),
    );
    expect(failure).toMatchObject({
      ok: false,
      written: false,
      aside: `${SCHEMAS}/orders.contracts.${STAMP}.bak.json`,
    });
    expect(await storage.readText(cPath)).toBe('old');
  });

  describe('the repeat after a failed file reuses the copy that lies already (SSD-597)', () => {
    const T2 = '2026-12-18T10:20:45.000Z';
    const copies = async (storage: StorageAdapter) =>
      (await names(storage)).filter((name) => name.endsWith('.bak.json'));

    it('failed file, failed file, success: one copy, the same path in every result', async () => {
      const { storage, project, schema, cPath } = await setup();
      const doc = docOf(schema.id);
      await put(storage, cPath, 'old');
      const copy = `${SCHEMAS}/orders.contracts.${STAMP}.bak.json`;
      storage.failOn('writeText', cPath);
      const first = await saveContracts(
        storage,
        project,
        schema.id,
        doc,
        { kind: 'absent' },
        at(T1),
      );
      expect(first).toMatchObject({ ok: false, written: false, aside: copy });
      // later by the clock: another copy would get another name
      storage.failOn('writeText', cPath);
      const second = await saveContracts(
        storage,
        project,
        schema.id,
        doc,
        { kind: 'absent' },
        { now: () => new Date(T2), reuseAside: copy },
      );
      expect(second).toMatchObject({ ok: false, written: false, aside: copy });
      const third = await saveContracts(
        storage,
        project,
        schema.id,
        doc,
        { kind: 'absent' },
        { now: () => new Date(T2), reuseAside: copy },
      );
      expect(third).toMatchObject({ ok: true, value: { aside: copy } });
      expect(await copies(storage)).toEqual([`orders.contracts.${STAMP}.bak.json`]);
      expect(await storage.readText(copy)).toBe('old');
      expect(await storage.readText(cPath)).toBe(textOf(doc));
    });

    it('the file changed between the attempts: a copy of its own, the old one stays', async () => {
      const { storage, project, schema, cPath } = await setup();
      const doc = docOf(schema.id);
      await put(storage, cPath, 'old');
      const first = `${SCHEMAS}/orders.contracts.${STAMP}.bak.json`;
      storage.failOn('writeText', cPath);
      await saveContracts(storage, project, schema.id, doc, { kind: 'absent' }, at(T1));
      // the same length, so a comparison of lengths alone would call it the same file
      await put(storage, cPath, 'olt');
      const saved = await saveContracts(
        storage,
        project,
        schema.id,
        doc,
        { kind: 'absent' },
        { now: () => new Date(T2), reuseAside: first },
      );
      const second = `${SCHEMAS}/orders.contracts.20261218T102045Z.bak.json`;
      expect(saved).toMatchObject({ ok: true, value: { aside: second } });
      expect(await storage.readText(first)).toBe('old');
      expect(await storage.readText(second)).toBe('olt');
      expect(await copies(storage)).toHaveLength(2);
    });

    it('the copy is gone or cannot be read: a new copy, as before', async () => {
      const { storage, project, schema, cPath } = await setup();
      await put(storage, cPath, 'old');
      const gone = `${SCHEMAS}/orders.contracts.20200101T000000Z.bak.json`;
      const saved = await saveContracts(
        storage,
        project,
        schema.id,
        docOf(schema.id),
        { kind: 'absent' },
        { ...at(T1), reuseAside: gone },
      );
      expect(saved).toMatchObject({
        ok: true,
        value: { aside: `${SCHEMAS}/orders.contracts.${STAMP}.bak.json` },
      });
      expect(await copies(storage)).toEqual([`orders.contracts.${STAMP}.bak.json`]);
    });

    it('a reuseAside without a copy to make (base ours) changes nothing', async () => {
      const { storage, project, schema, cPath } = await setup();
      await put(storage, cPath, 'old');
      const kept = `${SCHEMAS}/orders.contracts.${STAMP}.bak.json`;
      await storage.writeBytes(kept, new TextEncoder().encode('old'));
      const saved = await saveContracts(
        storage,
        project,
        schema.id,
        docOf(schema.id),
        { kind: 'ours' },
        { ...at(T1), reuseAside: kept },
      );
      expect(saved).toMatchObject({ ok: true, value: { aside: null } });
      expect(await copies(storage)).toEqual([`orders.contracts.${STAMP}.bak.json`]);
    });
  });

  it('a success carries no written flag and the copy, as before (R1-2)', async () => {
    const { storage, project, schema, cPath } = await setup();
    await put(storage, cPath, 'old');
    const saved = await saveContracts(
      storage,
      project,
      schema.id,
      docOf(schema.id),
      { kind: 'absent' },
      at(T1),
    );
    expect(saved).toMatchObject({
      ok: true,
      value: { aside: `${SCHEMAS}/orders.contracts.${STAMP}.bak.json` },
    });
    expect(saved).not.toHaveProperty('written');
  });

  it('saving the sheet does not write the contracts file, saving the contracts does not write the sheet', async () => {
    const { storage, project, schema, cPath } = await setup();
    const doc = docOf(schema.id);
    const saved = unwrap(
      await saveContracts(storage, project, schema.id, doc, { kind: 'ours' }, at(T1)),
    );
    const contractsBytes = await storage.readText(cPath);
    storage.log.length = 0;

    const sheet = unwrap(await loadSchema(storage, saved.project, schema.id));
    unwrap(await saveSchema(storage, saved.project, { ...sheet, name: 'Renamed' }, at(T1)));
    expect(touchedContracts(storage)).toEqual([]);
    expect(await storage.readText(cPath)).toBe(contractsBytes);

    storage.log.length = 0;
    unwrap(await saveContracts(storage, saved.project, schema.id, doc, { kind: 'ours' }, at(T1)));
    expect(storage.log.filter((c) => c.op === 'writeText').map((c) => c.path)).not.toContain(
      `${SCHEMAS}/orders.json`,
    );
  });

  it('copy names: the first clash gives exactly -2, not -3', async () => {
    const { storage, project, schema, cPath } = await setup();
    const base = `${SCHEMAS}/orders.contracts.${STAMP}`;
    await put(storage, `${base}.bak.json`, 'first');
    await put(storage, cPath, 'appeared');
    const saved = unwrap(
      await saveContracts(
        storage,
        project,
        schema.id,
        docOf(schema.id),
        { kind: 'absent' },
        at(T1),
      ),
    );
    expect(saved.aside).toBe(`${base}-2.bak.json`);
    expect(await storage.readText(`${base}-2.bak.json`)).toBe('appeared');
  });

  it('copy names: -2, -3 on a clash, without case', async () => {
    const { storage, project, schema, cPath } = await setup();
    const base = `orders.contracts.${STAMP}`;
    await put(storage, `${SCHEMAS}/${base}.bak.json`, 'first');
    await put(storage, `${SCHEMAS}/ORDERS.CONTRACTS.${STAMP}-2.BAK.JSON`, 'second');
    await put(storage, cPath, 'appeared');
    const saved = unwrap(
      await saveContracts(
        storage,
        project,
        schema.id,
        docOf(schema.id),
        { kind: 'absent' },
        at(T1),
      ),
    );
    expect(saved.aside).toBe(`${SCHEMAS}/${base}-3.bak.json`);
    expect(await storage.readText(`${SCHEMAS}/${base}.bak.json`)).toBe('first');
  });

  it('the copy lies next to a schema in a subfolder of schemas/', async () => {
    const { storage, project, schema } = await setup();
    await storage.mkdir(`${SCHEMAS}/sub`);
    const deep = withSchemas(project, [
      { id: schema.id, file: 'schemas/sub/orders.json', name: 'Orders' },
    ]);
    await put(storage, `${SCHEMAS}/sub/orders.contracts.json`, 'appeared');
    const saved = unwrap(
      await saveContracts(storage, deep, schema.id, docOf(schema.id), { kind: 'absent' }, at(T1)),
    );
    expect(saved.aside).toBe(`${SCHEMAS}/sub/orders.contracts.${STAMP}.bak.json`);
  });
});

describe('setAsideContracts', () => {
  it('copies the present file next to it, then writes an empty one', async () => {
    const { storage, project, schema, cPath } = await setup();
    const damaged = '{не json';
    await put(storage, cPath, damaged);
    storage.log.length = 0;
    const result = unwrap(await setAsideContracts(storage, project, schema.id, at(T1)));
    const copy = `${SCHEMAS}/orders.contracts.${STAMP}.bak.json`;
    expect(result.aside).toBe(copy);
    expect(result.doc).toEqual({ formatVersion: 1, schemaId: schema.id, edges: {} });
    expect(await storage.readText(copy)).toBe(damaged);
    expect(await storage.readText(cPath)).toBe(textOf(result.doc));
    expect(result.project.manifest.updatedAt).toBe(T1);
    expect(storage.log.filter((c) => c.op.startsWith('write')).map((c) => c.path)).toEqual([
      copy,
      cPath,
      `${DIR}/project.json`,
    ]);
    expect(unwrap(await loadContracts(storage, result.project, schema.id))).toEqual({
      kind: 'ours',
      doc: result.doc,
    });
  });

  it('with no file there is no copy, the empty file is written', async () => {
    const { storage, project, schema } = await setup();
    const result = unwrap(await setAsideContracts(storage, project, schema.id, at(T1)));
    expect(result.aside).toBeNull();
    expect(await names(storage)).toEqual(['orders.contracts.json', 'orders.json']);
  });

  it('the file of another live schema is copied and replaced by our empty one (С-13)', async () => {
    const { storage, project, schema, cPath } = await setup();
    const foreign = textOf(docOf('sch_other'));
    const crowded = withSchemas(project, [
      ...project.manifest.schemas,
      { id: 'sch_other', file: 'schemas/other.json', name: 'Other' },
    ]);
    await put(storage, cPath, foreign);
    const result = unwrap(await setAsideContracts(storage, crowded, schema.id, at(T1)));
    expect(await storage.readText(result.aside!)).toBe(foreign);
    expect(await storage.readText(cPath)).toBe(textOf(result.doc));
  });

  it('the first clash of a name gives exactly -2, not -3', async () => {
    const { storage, project, schema, cPath } = await setup();
    const base = `${SCHEMAS}/orders.contracts.${STAMP}`;
    await put(storage, `${base}.bak.json`, 'one');
    await put(storage, cPath, 'two');
    const result = unwrap(await setAsideContracts(storage, project, schema.id, at(T1)));
    expect(result.aside).toBe(`${base}-2.bak.json`);
    expect(await storage.readText(`${base}-2.bak.json`)).toBe('two');
  });

  it('the name does not clash with an existing copy: -2, -3', async () => {
    const { storage, project, schema, cPath } = await setup();
    const base = `${SCHEMAS}/orders.contracts.${STAMP}`;
    await put(storage, `${base}.bak.json`, 'one');
    await put(storage, `${base}-2.bak.json`, 'two');
    await put(storage, cPath, 'three');
    const result = unwrap(await setAsideContracts(storage, project, schema.id, at(T1)));
    expect(result.aside).toBe(`${base}-3.bak.json`);
    expect(await storage.readText(`${base}.bak.json`)).toBe('one');
    expect(await storage.readText(`${base}-2.bak.json`)).toBe('two');
    expect(await storage.readText(result.aside!)).toBe('three');
  });

  it('a failed copy changes nothing on disk (С-08)', async () => {
    const { storage, project, schema, cPath } = await setup();
    await put(storage, cPath, '{не json');
    const manifest = await storage.readText(`${DIR}/project.json`);
    storage.failOn('writeBytes', (path) => path.endsWith('.bak.json'));
    expect(errorOf(await setAsideContracts(storage, project, schema.id, at(T1))).code).toBe('io');
    expect(await storage.readText(cPath)).toBe('{не json');
    expect(await names(storage)).toEqual(['orders.contracts.json', 'orders.json']);
    expect(await storage.readText(`${DIR}/project.json`)).toBe(manifest);
  });

  it('a file of a newer version is refused: no copy, no empty file (С-09)', async () => {
    const { storage, project, schema, cPath } = await setup();
    const newer = '{"formatVersion":2,"schemaId":"x","edges":{}}';
    await put(storage, cPath, newer);
    const error = errorOf(await setAsideContracts(storage, project, schema.id, at(T1)));
    expect(error).toMatchObject({ code: 'newer_version', path: cPath });
    expect(await storage.readText(cPath)).toBe(newer);
    expect(await names(storage)).toEqual(['orders.contracts.json', 'orders.json']);
  });

  it('when the empty file cannot be written the copy is already there and the old text stands', async () => {
    const { storage, project, schema, cPath } = await setup();
    await put(storage, cPath, 'old');
    storage.failOn('writeText', cPath);
    expect(errorOf(await setAsideContracts(storage, project, schema.id, at(T1))).code).toBe('io');
    expect(await storage.readText(cPath)).toBe('old');
    expect(await names(storage)).toContain(`orders.contracts.${STAMP}.bak.json`);
  });

  it('only the stamp failed: written is true, the empty file and the copy lie there (R1-2)', async () => {
    const { storage, project, schema, cPath } = await setup();
    await put(storage, cPath, '{не json');
    storage.failOn('writeText', `${DIR}/project.json`);
    const failure = await setAsideContracts(storage, project, schema.id, at(T1));
    expect(failure).toMatchObject({
      ok: false,
      error: { code: 'io', path: `${DIR}/project.json` },
      written: true,
      aside: `${SCHEMAS}/orders.contracts.${STAMP}.bak.json`,
    });
    expect(await storage.readText(`${SCHEMAS}/orders.contracts.${STAMP}.bak.json`)).toBe(
      '{не json',
    );
    expect(JSON.parse(await storage.readText(cPath))).toMatchObject({
      schemaId: schema.id,
      edges: {},
    });
  });

  it('only the stamp failed and there was no file: written is true, no copy (R1-2)', async () => {
    const { storage, project, schema } = await setup();
    storage.failOn('writeText', `${DIR}/project.json`);
    expect(await setAsideContracts(storage, project, schema.id, at(T1))).toMatchObject({
      ok: false,
      written: true,
      aside: null,
    });
  });

  describe('the repeat after a failed empty file reuses the copy that lies already (SSD-597)', () => {
    const T2 = '2026-12-18T10:20:45.000Z';
    const copies = async (storage: StorageAdapter) =>
      (await names(storage)).filter((name) => name.endsWith('.bak.json'));

    it('failed file, failed file, success: one copy, the empty file written at last', async () => {
      const { storage, project, schema, cPath } = await setup();
      await put(storage, cPath, 'broken');
      const copy = `${SCHEMAS}/orders.contracts.${STAMP}.bak.json`;
      storage.failOn('writeText', cPath);
      expect(await setAsideContracts(storage, project, schema.id, at(T1))).toMatchObject({
        ok: false,
        written: false,
        aside: copy,
      });
      storage.failOn('writeText', cPath);
      const again = { now: () => new Date(T2), reuseAside: copy };
      expect(await setAsideContracts(storage, project, schema.id, again)).toMatchObject({
        ok: false,
        written: false,
        aside: copy,
      });
      const done = await setAsideContracts(storage, project, schema.id, again);
      expect(done).toMatchObject({ ok: true, value: { aside: copy } });
      expect(await copies(storage)).toEqual([`orders.contracts.${STAMP}.bak.json`]);
      expect(await storage.readText(copy)).toBe('broken');
    });

    it('the file changed between the attempts: a copy of its own, the old one stays', async () => {
      const { storage, project, schema, cPath } = await setup();
      await put(storage, cPath, 'broken');
      const first = `${SCHEMAS}/orders.contracts.${STAMP}.bak.json`;
      storage.failOn('writeText', cPath);
      await setAsideContracts(storage, project, schema.id, at(T1));
      await put(storage, cPath, 'brokeN');
      const done = await setAsideContracts(storage, project, schema.id, {
        now: () => new Date(T2),
        reuseAside: first,
      });
      const second = `${SCHEMAS}/orders.contracts.20261218T102045Z.bak.json`;
      expect(done).toMatchObject({ ok: true, value: { aside: second } });
      expect(await storage.readText(first)).toBe('broken');
      expect(await storage.readText(second)).toBe('brokeN');
    });
  });

  it('a failure before the empty file is not written; after a copy it names the copy (R1-2)', async () => {
    const { storage, project, schema, cPath } = await setup();
    await put(storage, cPath, 'old');
    storage.failOn('writeBytes', (path) => path.endsWith('.bak.json'));
    expect(await setAsideContracts(storage, project, schema.id, at(T1))).toMatchObject({
      ok: false,
      written: false,
      aside: null,
    });
    const second = await setup();
    await put(second.storage, second.cPath, 'old');
    second.storage.failOn('writeText', second.cPath);
    expect(
      await setAsideContracts(second.storage, second.project, second.schema.id, at(T1)),
    ).toMatchObject({
      ok: false,
      written: false,
      aside: `${SCHEMAS}/orders.contracts.${STAMP}.bak.json`,
    });
  });
});

// R1-1: a copy is the bytes that lay on disk, not a re-encoded text
describe('a copy of a file that is not clean UTF-8 is byte for byte (R1-1)', () => {
  const utf8 = (text: string): number[] => [...new TextEncoder().encode(text)];
  const cases: [string, number[]][] = [
    ['UTF-8', utf8('{"a":"Привіт"}')],
    ['UTF-8 with a BOM, broken JSON', [0xef, 0xbb, 0xbf, ...utf8('{ broken')]],
    [
      'cp1251 JSON',
      [0x7b, 0x22, 0x61, 0x22, 0x3a, 0x22, 0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2, 0x22, 0x7d],
    ],
    [
      'binary with invalid UTF-8 and NUL',
      [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xff, 0x00],
    ],
  ];
  const copyOf = async (storage: StorageAdapter): Promise<string> => {
    const copies = (await names(storage)).filter((name) => name.endsWith('.bak.json'));
    expect(copies).toHaveLength(1);
    return `${SCHEMAS}/${copies[0]}`;
  };

  it.each(cases)('"Start over": %s', async (_name, bytes) => {
    const { storage, project, schema, cPath } = await setup();
    await storage.writeBytes(cPath, new Uint8Array(bytes));
    const result = unwrap(await setAsideContracts(storage, project, schema.id, at(T1)));
    expect([...(await storage.readBytes(await copyOf(storage)))]).toEqual(bytes);
    expect(await storage.readText(cPath)).toBe(textOf(result.doc));
  });

  it.each(cases)(
    'a file that appeared under a base other than ours (С-21): %s',
    async (_name, bytes) => {
      const { storage, project, schema, cPath } = await setup();
      await storage.writeBytes(cPath, new Uint8Array(bytes));
      const doc = docOf(schema.id);
      unwrap(await saveContracts(storage, project, schema.id, doc, { kind: 'absent' }, at(T1)));
      expect([...(await storage.readBytes(await copyOf(storage)))]).toEqual(bytes);
      expect(await storage.readText(cPath)).toBe(textOf(doc));
    },
  );

  it('a valid file with a BOM is copied with the BOM', async () => {
    const { storage, project, schema, cPath } = await setup();
    const bytes = [0xef, 0xbb, 0xbf, ...utf8(textOf(docOf(schema.id)))];
    await storage.writeBytes(cPath, new Uint8Array(bytes));
    unwrap(await setAsideContracts(storage, project, schema.id, at(T1)));
    expect([...(await storage.readBytes(await copyOf(storage)))]).toEqual(bytes);
  });

  it.each(cases)('a failed copy leaves the original bytes untouched: %s', async (_name, bytes) => {
    const { storage, project, schema, cPath } = await setup();
    await storage.writeBytes(cPath, new Uint8Array(bytes));
    storage.failOn('writeBytes', (path) => path.endsWith('.bak.json'), 2);
    expect(errorOf(await setAsideContracts(storage, project, schema.id, at(T1))).code).toBe('io');
    expect(
      errorOf(
        await saveContracts(storage, project, schema.id, docOf(schema.id), { kind: 'absent' }),
      ).code,
    ).toBe('io');
    expect([...(await storage.readBytes(cPath))]).toEqual(bytes);
    expect(await names(storage)).toEqual(['orders.contracts.json', 'orders.json']);
  });
});

// SSD-602: reuseAside is a copy of THIS schema's contracts file, not any path that holds the same bytes
describe('reuseAside is accepted only for a copy of the contracts file of this schema (SSD-602)', () => {
  const bytesOf = (text: string): Uint8Array => new TextEncoder().encode(text);
  const own = `${SCHEMAS}/orders.contracts.${STAMP}.bak.json`;
  const fresh = `${SCHEMAS}/orders.contracts.20261218T102045Z.bak.json`;
  const T2 = '2026-12-18T10:20:45.000Z';
  const later = (reuseAside: string) => ({ now: () => new Date(T2), reuseAside });

  const mkdirs = async (storage: StorageAdapter, dir: string): Promise<void> => {
    if (dir !== SCHEMAS) await storage.mkdir(dir);
  };

  /** The project with a broken C ('old') and a file at `reuse` that holds the very same bytes. */
  async function withLookalike(reuse: string) {
    const fixture = await setup();
    await put(fixture.storage, fixture.cPath, 'old');
    await mkdirs(fixture.storage, reuse.slice(0, reuse.lastIndexOf('/')));
    await fixture.storage.writeBytes(reuse, bytesOf('old'));
    fixture.storage.log.length = 0;
    return fixture;
  }

  const refused: Array<[string, string]> = [
    [
      'a folder other than the one of the file (the project folder)',
      `${DIR}/orders.contracts.${STAMP}.bak.json`,
    ],
    ['a folder below the one of the file', `${SCHEMAS}/sub/orders.contracts.${STAMP}.bak.json`],
    ['the copy of another schema of the project', `${SCHEMAS}/billing.contracts.${STAMP}.bak.json`],
    [
      'the copy of a file whose stem only starts like ours',
      `${SCHEMAS}/orders-old.contracts.${STAMP}.bak.json`,
    ],
    ['a name that is not a copy name (notes.json)', `${SCHEMAS}/notes.json`],
    ['a copy name without the stamp', `${SCHEMAS}/orders.contracts.bak.json`],
    ['something in front of the stamp', `${SCHEMAS}/orders.contracts.x${STAMP}.bak.json`],
    ['a stamp of the wrong shape', `${SCHEMAS}/orders.contracts.2026-12-18.bak.json`],
    [
      'a copy name with something after the extension',
      `${SCHEMAS}/orders.contracts.${STAMP}.bak.json.txt`,
    ],
    ['a clash number that is not a number', `${SCHEMAS}/orders.contracts.${STAMP}-x.bak.json`],
    ['two clash numbers (-2-3)', `${SCHEMAS}/orders.contracts.${STAMP}-2-3.bak.json`],
    ['clash number 0', `${SCHEMAS}/orders.contracts.${STAMP}-0.bak.json`],
    ['a clash number with a leading zero', `${SCHEMAS}/orders.contracts.${STAMP}-01.bak.json`],
    [
      'clash number 1 (freeAsidePath never makes it)',
      `${SCHEMAS}/orders.contracts.${STAMP}-1.bak.json`,
    ],
  ];

  describe.each(refused)('saveContracts: %s', (_title, reuse) => {
    it('is not read and not written: a copy of its own', async () => {
      const { storage, project, schema } = await withLookalike(reuse);
      const saved = await saveContracts(
        storage,
        project,
        schema.id,
        docOf(schema.id),
        { kind: 'absent' },
        later(reuse),
      );
      expect(saved).toMatchObject({ ok: true, value: { aside: fresh } });
      expect(await storage.readText(fresh)).toBe('old');
      expect(storage.log.filter((call) => call.path === reuse)).toEqual([]);
      expect(await storage.readText(reuse)).toBe('old');
    });
  });

  describe.each(refused)('setAsideContracts: %s', (_title, reuse) => {
    it('is not read and not written: a copy of its own', async () => {
      const { storage, project, schema } = await withLookalike(reuse);
      const done = await setAsideContracts(storage, project, schema.id, later(reuse));
      expect(done).toMatchObject({ ok: true, value: { aside: fresh } });
      expect(await storage.readText(fresh)).toBe('old');
      expect(storage.log.filter((call) => call.path === reuse)).toEqual([]);
    });
  });

  it('a lookalike in the project folder after a real failure: the failed copy of C is not mistaken for it', async () => {
    const { storage, project, schema, cPath } = await setup();
    await put(storage, cPath, 'old');
    storage.failOn('writeText', cPath);
    const failed = await saveContracts(
      storage,
      project,
      schema.id,
      docOf(schema.id),
      { kind: 'absent' },
      at(T1),
    );
    expect(failed).toMatchObject({ ok: false, written: false, aside: own });
    const saved = await saveContracts(
      storage,
      project,
      schema.id,
      docOf(schema.id),
      { kind: 'absent' },
      later(own),
    );
    expect(saved).toMatchObject({ ok: true, value: { aside: own } });
    expect(await names(storage)).toContain(`orders.contracts.${STAMP}.bak.json`);
    expect(
      (await names(storage)).filter((name) => name.toLowerCase().endsWith('.bak.json')),
    ).toHaveLength(1);
  });

  it.each([
    ['upper case', `${SCHEMAS}/ORDERS.CONTRACTS.${STAMP}.BAK.JSON`],
    ['a clash number', `${SCHEMAS}/orders.contracts.${STAMP}-2.bak.json`],
    ['the stamp in lower case', `${SCHEMAS}/orders.contracts.${STAMP.toLowerCase()}.bak.json`],
  ])('a copy of this file is accepted: %s', async (_title, reuse) => {
    const { storage, project, schema } = await withLookalike(reuse);
    const saved = await saveContracts(
      storage,
      project,
      schema.id,
      docOf(schema.id),
      { kind: 'absent' },
      later(reuse),
    );
    expect(saved).toMatchObject({ ok: true, value: { aside: reuse } });
    expect(
      (await names(storage)).filter((name) => name.toLowerCase().endsWith('.bak.json')),
    ).toHaveLength(1);
  });

  it('setAsideContracts accepts the copy of this file as before', async () => {
    const { storage, project, schema } = await withLookalike(own);
    const done = await setAsideContracts(storage, project, schema.id, later(own));
    expect(done).toMatchObject({ ok: true, value: { aside: own } });
    expect(
      (await names(storage)).filter((name) => name.toLowerCase().endsWith('.bak.json')),
    ).toEqual([`orders.contracts.${STAMP}.bak.json`]);
  });

  it('a schema in a nested folder: its copy next to its file is accepted, the one in schemas/ is not', async () => {
    const { storage, project, schema } = await setup();
    const nested = withSchemas(project, [
      { ...project.manifest.schemas[0]!, file: 'schemas/sub/orders.json' },
    ]);
    const nestedC = `${SCHEMAS}/sub/orders.contracts.json`;
    const nestedCopy = `${SCHEMAS}/sub/orders.contracts.${STAMP}.bak.json`;
    await storage.mkdir(`${SCHEMAS}/sub`);
    await put(storage, nestedC, 'old');
    await storage.writeBytes(nestedCopy, bytesOf('old'));
    await storage.writeBytes(own, bytesOf('old'));
    const wrong = await saveContracts(
      storage,
      nested,
      schema.id,
      docOf(schema.id),
      { kind: 'absent' },
      later(own),
    );
    expect(wrong).toMatchObject({
      ok: true,
      value: { aside: `${SCHEMAS}/sub/orders.contracts.20261218T102045Z.bak.json` },
    });
    await put(storage, nestedC, 'old');
    const right = await saveContracts(
      storage,
      nested,
      schema.id,
      docOf(schema.id),
      { kind: 'absent' },
      later(nestedCopy),
    );
    expect(right).toMatchObject({ ok: true, value: { aside: nestedCopy } });
  });
});

describe('a write of C counts the entries another writer added to project.json (SSD-678)', () => {
  const MANIFEST = `${DIR}/project.json`;

  /** The entry `entry` appears in `project.json` on disk, while `project` in memory does not know it. */
  async function addOnDisk(
    storage: StorageAdapter,
    entry: { id: string; file: string; name: string },
  ): Promise<string> {
    const manifest = JSON.parse(await storage.readText(MANIFEST)) as { schemas: unknown[] };
    manifest.schemas.push(entry);
    await storage.writeText(MANIFEST, JSON.stringify(manifest));
    return storage.readText(MANIFEST);
  }

  const attempts = {
    'saveContracts, base ours': (f: Fixture) =>
      saveContracts(f.storage, f.project, f.schema.id, docOf(f.schema.id, { e_2: [] }), {
        kind: 'ours',
      }),
    'saveContracts, base absent': (f: Fixture) =>
      saveContracts(f.storage, f.project, f.schema.id, docOf(f.schema.id), { kind: 'absent' }),
    setAsideContracts: (f: Fixture) => setAsideContracts(f.storage, f.project, f.schema.id),
  };

  describe.each([
    ['schemas/orders.contracts.json', undefined],
    ['schemas/Orders.Contracts.JSON', undefined],
    ['schemas/orders', 'contracts'],
  ] as const)('the added entry has the file %s', (file, clash) => {
    it.each(Object.entries(attempts))(
      '%s: refused at the first call, the files stay as they are',
      async (_name, run) => {
        const fixture = await setup();
        const { storage, cPath } = fixture;
        const cBytes = textOf(docOf(fixture.schema.id));
        await put(storage, cPath, cBytes);
        const manifestBefore = await addOnDisk(storage, { id: 'sch_ext', file, name: 'Ext' });
        const memoryBefore = JSON.stringify(fixture.project);
        storage.log.length = 0;

        const result = await run(fixture);

        const error = errorOf(result as ProjectResult<unknown> & { ok: false });
        expect(error).toMatchObject({
          code: 'contracts_path_conflict',
          path: cPath,
          ownerName: 'Ext',
          ownerId: 'sch_ext',
        });
        if (clash === undefined) {
          expect(error).not.toHaveProperty('clash');
          expect(error).not.toHaveProperty('ownerFile');
        } else {
          expect(error).toHaveProperty('clash', clash);
          expect(error).toHaveProperty('ownerFile', file);
        }
        expect(result).toMatchObject({ ok: false, written: false, aside: null });
        expect(withoutManifestRead(storage)).toEqual([]);
        expect(await storage.readText(cPath)).toBe(cBytes);
        expect(await storage.readText(MANIFEST)).toBe(manifestBefore);
        expect(await names(storage)).toEqual(['orders.contracts.json', 'orders.json']);
        expect(JSON.stringify(fixture.project)).toBe(memoryBefore);
      },
    );
  });

  it('control: an added entry of another path does not stop the write, and the stamp brings it in', async () => {
    const fixture = await setup();
    const { storage, project, schema, cPath } = fixture;
    await addOnDisk(storage, { id: 'sch_ext', file: 'schemas/ext.json', name: 'Ext' });
    const doc = docOf(schema.id, { e_2: [] });
    const saved = unwrap(await saveContracts(storage, project, schema.id, doc, { kind: 'absent' }));
    expect(await storage.readText(cPath)).toBe(textOf(doc));
    expect(saved.project.manifest.schemas.map((s) => s.id)).toEqual([schema.id, 'sch_ext']);
  });

  it('control: no outside change, the write passes as before', async () => {
    const { storage, project, schema, cPath } = await setup();
    const doc = docOf(schema.id);
    unwrap(await saveContracts(storage, project, schema.id, doc, { kind: 'absent' }));
    expect(await storage.readText(cPath)).toBe(textOf(doc));
  });

  it.each(['{не json', '', '{"formatVersion":1,"id":"prj_1","name":"P"}'])(
    'a project.json on disk that cannot be read as a manifest (%j): the write is refused before C, nothing is written (SSD-710)',
    async (garbage) => {
      const { storage, project, schema, cPath } = await setup();
      await storage.writeText(MANIFEST, garbage);
      const saved = await saveContracts(storage, project, schema.id, docOf(schema.id), {
        kind: 'absent',
      });
      expect(saved).toEqual({
        ok: false,
        error: { code: 'manifest_unreadable', reason: 'corrupt', path: MANIFEST },
        written: false,
        aside: null,
      });
      expect(await storage.exists(cPath)).toBe(false);
      expect(await storage.readText(MANIFEST)).toBe(garbage);
    },
  );

  it('a project.json that fails to read: the write is refused before C, nothing is written (SSD-710)', async () => {
    const { storage, project, schema, cPath } = await setup();
    storage.failOn('readText', MANIFEST);
    const saved = await saveContracts(storage, project, schema.id, docOf(schema.id), {
      kind: 'absent',
    });
    expect(saved).toEqual({
      ok: false,
      error: { code: 'manifest_unreadable', reason: 'io', path: MANIFEST },
      written: false,
      aside: null,
    });
    expect(await storage.exists(cPath)).toBe(false);
  });
});

describe('the first write over a remnant asks again whose it is (SSD-778)', () => {
  const MANIFEST = `${DIR}/project.json`;
  const COPY = `${SCHEMAS}/orders.contracts.${STAMP}.bak.json`;
  const GONE = { id: 'sch_gone', file: 'schemas/gone-2.json', name: 'Gone' };
  const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);

  /** `setup` with the remnant `bytes` under the contracts name of "Orders", read as such; the log starts after that. */
  async function withRemnant(bytes = utf8(textOf(docOf(GONE.id)))) {
    const fixture = await setup();
    const { storage, project, schema, cPath } = fixture;
    await storage.writeBytes(cPath, bytes);
    const base = unwrap(await loadContracts(storage, project, schema.id));
    if (base.kind !== 'leftover') throw new Error(`expected a leftover, got ${base.kind}`);
    storage.log.length = 0;
    const save = (options: Parameters<typeof saveContracts>[5] = at(T1), known = project) =>
      saveContracts(storage, known, schema.id, docOf(schema.id), base, options);
    return { ...fixture, bytes, save };
  }

  /** Rewrites the entries of `project.json` past the log, as `git pull` does; the project in memory does not know. */
  async function editManifest(
    storage: ScriptedStorage<MemoryStorage>,
    edit: (schemas: unknown[]) => unknown[],
  ): Promise<void> {
    const manifest = JSON.parse(await storage.inner.readText(MANIFEST)) as { schemas: unknown[] };
    manifest.schemas = edit(manifest.schemas);
    await storage.inner.writeText(MANIFEST, JSON.stringify(manifest));
  }

  const copies = async (storage: ScriptedStorage<MemoryStorage>): Promise<string[]> =>
    (await names(storage.inner)).filter((name) => name.endsWith('.bak.json'));

  /** Every file of the project with its bytes. */
  async function snapshot(storage: ScriptedStorage<MemoryStorage>) {
    const files = [MANIFEST, ...(await names(storage.inner)).map((name) => `${SCHEMAS}/${name}`)];
    return Promise.all(
      files.map(async (path) => [path, [...(await storage.inner.readBytes(path))]] as const),
    );
  }

  it.each(['first', 'last'])(
    'the owner is back in project.json (%s entry): its contracts go to a copy, then ours are written',
    async (place) => {
      const { storage, schema, cPath, bytes, save } = await withRemnant();
      await editManifest(storage, (all) => (place === 'first' ? [GONE, ...all] : [...all, GONE]));
      const saved = unwrap(await save());
      expect(saved.aside).toBe(COPY);
      expect(await copies(storage)).toHaveLength(1);
      expect(await storage.readBytes(COPY)).toEqual(bytes);
      expect(await storage.readText(cPath)).toBe(textOf(docOf(schema.id)));
      const ids = unwrap(await openProject(storage, DIR)).manifest.schemas.map((s) => s.id);
      expect([...ids].sort()).toEqual([schema.id, GONE.id].sort());
    },
  );

  it('the owner is back in the project in memory only: copied too', async () => {
    const { storage, project, bytes, save } = await withRemnant();
    const known = withSchemas(project, [...project.manifest.schemas, GONE]);
    expect(unwrap(await save(at(T1), known)).aside).toBe(COPY);
    expect(await storage.readBytes(COPY)).toEqual(bytes);
  });

  it.each([
    ['nothing', []],
    ['an unrelated schema', [{ ...GONE, id: 'sch_c' }]],
    ['an id in another case', [{ ...GONE, id: 'SCH_GONE' }]],
    ['an id with a trailing space', [{ ...GONE, id: 'sch_gone ' }]],
  ])('the owner is not back, %s was added: no copy, not one call more', async (_n, added) => {
    const { storage, schema, cPath, save } = await withRemnant();
    await editManifest(storage, (all) => [...all, ...added]);
    expect(unwrap(await save()).aside).toBeNull();
    expect(storage.log).toEqual([
      { op: 'readText', path: MANIFEST },
      { op: 'readBytes', path: cPath },
      { op: 'writeText', path: cPath },
      { op: 'readText', path: MANIFEST },
      { op: 'writeText', path: MANIFEST },
    ]);
    expect(await copies(storage)).toEqual([]);
    expect(await storage.readText(cPath)).toBe(textOf(docOf(schema.id)));
  });

  it('the owner is back: one listing of the folder and one write of the copy more, nothing else', async () => {
    const { storage, cPath, save } = await withRemnant();
    await editManifest(storage, (all) => [...all, GONE]);
    unwrap(await save());
    expect(storage.log).toEqual([
      { op: 'readText', path: MANIFEST },
      { op: 'readBytes', path: cPath },
      { op: 'list', path: SCHEMAS },
      { op: 'writeBytes', path: COPY },
      { op: 'writeText', path: cPath },
      { op: 'readText', path: MANIFEST },
      { op: 'writeText', path: MANIFEST },
    ]);
  });

  it('project.json is gone: the owner cannot be checked, the remnant is copied', async () => {
    const { storage, schema, cPath, bytes, save } = await withRemnant();
    await storage.inner.remove(MANIFEST);
    expect(unwrap(await save()).aside).toBe(COPY);
    expect(await storage.readBytes(COPY)).toEqual(bytes);
    expect(await storage.readText(cPath)).toBe(textOf(docOf(schema.id)));
  });

  it.each([
    ['bytes that are not UTF-8', [0xff]],
    ['the character U+FFFD itself', [0xef, 0xbf, 0xbd]],
  ])('the schemaId of the remnant holds %s: the owner is unknown, copied', async (_n, bad) => {
    const [head, tail] = textOf(docOf('sch_?')).split('?') as [string, string];
    const { storage, bytes, save } = await withRemnant(
      new Uint8Array([...utf8(head), ...bad, ...utf8(tail)]),
    );
    expect(unwrap(await save()).aside).toBe(COPY);
    expect(await storage.readBytes(COPY)).toEqual(bytes);
  });

  it.each([
    ['the write of the copy', 'writeBytes'],
    ['the listing for its name', 'list'],
  ] as const)('the owner is back and %s fails: io, every file as it was', async (_n, op) => {
    const { storage, save } = await withRemnant();
    await editManifest(storage, (all) => [...all, GONE]);
    const before = await snapshot(storage);
    storage.failOn(op);
    expect(await save()).toMatchObject({
      ok: false,
      error: { code: 'io' },
      written: false,
      aside: null,
    });
    expect(await snapshot(storage)).toEqual(before);
  });

  it.each([
    ['is still there: the copy is reused and told', false, COPY],
    ['is gone again: no copy is needed, the first one stays', true, null],
  ])('the repeat after a failed file, the owner %s', async (_n, goneAgain, aside) => {
    const { storage, schema, cPath, bytes, save } = await withRemnant();
    await editManifest(storage, (all) => [...all, GONE]);
    storage.failOn('writeText', cPath);
    expect(await save()).toMatchObject({ ok: false, written: false, aside: COPY });
    expect(await storage.readBytes(cPath)).toEqual(bytes);
    if (goneAgain) await editManifest(storage, (all) => all.slice(0, -1));
    const later = { ...at('2026-12-18T10:20:45.000Z'), reuseAside: COPY };
    expect(unwrap(await save(later)).aside).toBe(aside);
    expect(await copies(storage)).toHaveLength(1);
    expect(await storage.readBytes(COPY)).toEqual(bytes);
    expect(await storage.readText(cPath)).toBe(textOf(docOf(schema.id)));
  });

  it.each([
    ['its old file, both entries in project.json', 'manifest_unreadable', false],
    ['its old file, only its entry in project.json', 'contracts_path_conflict', true],
  ])('the owner is back with %s: refused before the copy (%s)', async (_n, code, alone) => {
    const { storage, save } = await withRemnant();
    const back = { ...GONE, file: 'schemas/orders.json' };
    await editManifest(storage, (all) => (alone ? [back] : [...all, back]));
    const before = await snapshot(storage);
    expect(await save()).toMatchObject({
      ok: false,
      error: { code },
      written: false,
      aside: null,
    });
    expect(await snapshot(storage)).toEqual(before);
  });

  it('the owner is back and the file became one of a newer version: newer_version, no copy', async () => {
    const { storage, cPath, save } = await withRemnant();
    await editManifest(storage, (all) => [...all, GONE]);
    await put(storage.inner, cPath, `{"formatVersion":2,"schemaId":"${GONE.id}","edges":{}}`);
    const before = await snapshot(storage);
    expect(await save()).toMatchObject({
      ok: false,
      error: { code: 'newer_version' },
      written: false,
      aside: null,
    });
    expect(await snapshot(storage)).toEqual(before);
  });
});
