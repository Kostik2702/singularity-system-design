import { describe, expect, it } from 'vitest';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import type { Project, ProjectResult } from '@/common/types/storage/projects/project';
import { emptySchema } from '@/model';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { StorageError } from '@/storage/errors';
import { serializeContracts, serializeSchema } from '@/storage/serialization';
import { unwrap } from '@/storage/testing/results';
import { ScriptedStorage, createScriptedStorage } from '@/storage/testing/scripted-storage';
import { FIRST_DAY, LATER_DAY, clockAt } from '@/storage/testing/clock';
import { WHEN, type When } from '@/storage/testing/write-moments';
import {
  createProject,
  createSchema,
  loadSchema,
  openProject,
  saveSchema,
} from '@/storage/projects/projects';
import { asideName, isAsideTailKey, pathKey } from './sweep';
import {
  contractsFileOf,
  isReservedContractsName,
  loadContracts,
  saveContracts,
  setAsideContracts,
} from './contracts';

const ROOT = '/projects';
const DIR = '/projects/chat-app';
const SCHEMAS = `${DIR}/schemas`;
const STAMP = '20261218T102030Z';
const RETRY_TIME = '2026-12-18T10:20:45.000Z';

interface Fixture {
  storage: ScriptedStorage<MemoryStorage>;
  project: Project;
  schema: SchemaFile;
  contractsPath: string;
}

/** A project with one schema "Orders" (file `schemas/orders.json`). */
async function setup(): Promise<Fixture> {
  const storage = createScriptedStorage();
  const created = unwrap(
    await createProject(storage, { root: ROOT, name: 'Chat App' }, clockAt(FIRST_DAY)),
  );
  const { project, schema } = unwrap(
    await createSchema({ adapter: storage, project: created }, 'Orders', clockAt(FIRST_DAY)),
  );

  expect(project.manifest.schemas[0]!.file).toBe('schemas/orders.json');
  storage.log.length = 0;

  return { storage, project, schema, contractsPath: `${SCHEMAS}/orders.contracts.json` };
}

function docOf(schemaId: string, edges: Record<string, unknown[]> = {}): ContractsFile {
  return {
    formatVersion: 1,
    schemaId,
    edges: { e_1: [{ id: 'c_1', form: 'http', method: 'GET', path: '/a' }], ...edges },
  };
}

function textOf(doc: ContractsFile): string {
  return serializeContracts(doc);
}

function put(storage: StorageAdapter, path: string, text: string): Promise<void> {
  return storage.writeText(path, text);
}

/**
 * A write is checked against the entries on disk, so it reads `project.json`; the rest of the log is what a test looks
 * at.
 */
function withoutManifestRead(storage: ScriptedStorage): ScriptedStorage['log'] {
  return storage.log.filter(
    (call) => !(call.op === 'readText' && call.path === `${DIR}/project.json`),
  );
}

async function names(storage: StorageAdapter, dir = SCHEMAS): Promise<string[]> {
  return (await storage.list(dir)).map((entry) => entry.name);
}

function withSchemas(project: Project, schemas: Project['manifest']['schemas']): Project {
  return {
    ...project,
    manifest: { ...project.manifest, schemas },
  };
}

/** `project.json` says what the project in memory says: an entry only in memory is one deleted elsewhere. */
async function onDiskToo(storage: StorageAdapter, project: Project): Promise<void> {
  return storage.writeText(`${DIR}/project.json`, JSON.stringify(project.manifest));
}

function errorOf(result: ProjectResult<unknown>) {
  if (result.ok) {
    throw new Error(`expected an error, got ${JSON.stringify(result.value)}`);
  }

  return result.error;
}

/** Operations that touched a path of the contracts files (any file of `schemas/` named like one). */
function touchedContracts(storage: ScriptedStorage): string[] {
  return storage.log
    .filter((call) => /\.contracts[.\w-]*\.json$/i.test(call.path))
    .map((call) => call.op);
}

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

describe('the one rule of the copy name (contracts/sweep)', () => {
  it('asideName writes <stem>.<stamp>[-n].bak.json: no number for the first, -n from 2', () => {
    expect(asideName('a.contracts', STAMP, 1)).toBe(`a.contracts.${STAMP}.bak.json`);
    expect(asideName('a.contracts', STAMP, 2)).toBe(`a.contracts.${STAMP}-2.bak.json`);
    expect(asideName('a.contracts', STAMP, 13)).toBe(`a.contracts.${STAMP}-13.bak.json`);
  });

  it.each([1, 2, 3, 10, 123])(
    'a name asideName makes (n = %i) is a copy, in any case',
    (attempt) => {
      const name = asideName('a.contracts', STAMP, attempt);

      expect(isAsideTailKey(pathKey(name).slice('a.contracts.'.length))).toBe(true);
      expect(isReservedContractsName(name)).toBe(true);
      expect(isReservedContractsName(name.toUpperCase())).toBe(true);
      expect(isReservedContractsName(name.toLowerCase())).toBe(true);
    },
  );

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
    const { storage, project, schema, contractsPath } = await setup();
    const doc = docOf(schema.id);

    await put(storage, contractsPath, textOf(doc));
    expect(unwrap(await loadContracts({ adapter: storage, project }, schema.id))).toEqual({
      kind: 'ours',
      doc,
    });
  });

  it('absent: no file; nothing is written', async () => {
    const { storage, project, schema } = await setup();

    expect(unwrap(await loadContracts({ adapter: storage, project }, schema.id))).toEqual({
      kind: 'absent',
    });
    expect(storage.log.filter((call) => call.op !== 'readText' && call.op !== 'exists')).toEqual(
      [],
    );
  });

  it('absent: the schemas folder itself is missing', async () => {
    const { storage, project, schema } = await setup();

    await storage.remove(SCHEMAS);
    expect(unwrap(await loadContracts({ adapter: storage, project }, schema.id))).toEqual({
      kind: 'absent',
    });
  });

  it('leftover: the file of a schema that is not in the project (С-12)', async () => {
    const { storage, project, schema, contractsPath } = await setup();

    await put(storage, contractsPath, textOf(docOf('sch_gone')));
    expect(unwrap(await loadContracts({ adapter: storage, project }, schema.id))).toEqual({
      kind: 'leftover',
      ownerId: 'sch_gone',
    });
  });

  it('foreign: the file of another live schema of the project (С-13)', async () => {
    const { storage, project, schema, contractsPath } = await setup();
    const second = unwrap(
      await createSchema({ adapter: storage, project }, 'Billing', clockAt(FIRST_DAY)),
    );

    await put(storage, contractsPath, textOf(docOf(second.schema.id)));
    expect(
      unwrap(await loadContracts({ adapter: storage, project: second.project }, schema.id)),
    ).toEqual({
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
      const { storage, project, schema, contractsPath } = await setup();

      await put(storage, contractsPath, text);
      storage.log.length = 0;
      const error = errorOf(await loadContracts({ adapter: storage, project }, schema.id));

      expect(error.code).toBe('corrupt');
      expect(error.path).toBe(contractsPath);
      expect(error.formatErrors?.length).toBeGreaterThan(0);
      expect(await storage.readText(contractsPath)).toBe(text);
      expect(storage.log.filter((call) => call.op === 'writeText' || call.op === 'remove')).toEqual(
        [],
      );
    });
  });

  it('newer_version: a file of version 2 is reported and left alone (С-09)', async () => {
    const { storage, project, schema, contractsPath } = await setup();
    const text = '{"formatVersion":2,"schemaId":"x","edges":{},"somethingNew":true}';

    await put(storage, contractsPath, text);
    const error = errorOf(await loadContracts({ adapter: storage, project }, schema.id));

    expect(error).toMatchObject({ code: 'newer_version', path: contractsPath });
    expect(await storage.readText(contractsPath)).toBe(text);
  });

  it('io: a read that fails, and a folder where the file should be', async () => {
    const { storage, project, schema, contractsPath } = await setup();

    await put(storage, contractsPath, textOf(docOf(schema.id)));
    storage.failOn('readText', { match: contractsPath });
    expect(errorOf(await loadContracts({ adapter: storage, project }, schema.id))).toMatchObject({
      code: 'io',
      path: contractsPath,
      storageCode: 'io',
    });
    await storage.remove(contractsPath);
    await storage.mkdir(contractsPath);
    expect(errorOf(await loadContracts({ adapter: storage, project }, schema.id))).toMatchObject({
      code: 'io',
      path: contractsPath,
    });
  });

  it('schema_not_found and unsafe_path come from the schema entry, as for loadSchema', async () => {
    const { storage, project } = await setup();

    expect(errorOf(await loadContracts({ adapter: storage, project }, 'sch_nope')).code).toBe(
      'schema_not_found',
    );
    const bad = withSchemas(project, [{ id: 'sch_bad', file: '../x.json', name: 'Bad' }]);

    expect(errorOf(await loadContracts({ adapter: storage, project: bad }, 'sch_bad')).code).toBe(
      'unsafe_path',
    );
  });

  describe('contracts_path_conflict (С-20): no read and no write', () => {
    it.each(['schemas/orders.contracts.json', 'schemas/Orders.Contracts.JSON'])(
      'another schema has the file %s',
      async (otherFile) => {
        const { storage, project, schema, contractsPath } = await setup();
        const crowded = withSchemas(project, [
          ...project.manifest.schemas,
          { id: 'sch_other', file: otherFile, name: 'Other' },
        ]);

        await put(storage, contractsPath, textOf(docOf('sch_other')));
        storage.log.length = 0;
        const error = errorOf(
          await loadContracts({ adapter: storage, project: crowded }, schema.id),
        );

        expect(error).toMatchObject({
          code: 'contracts_path_conflict',
          path: contractsPath,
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

      expect(
        errorOf(await loadContracts({ adapter: storage, project: crowded }, schema.id)),
      ).toMatchObject({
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
      expect(
        errorOf(await loadContracts({ adapter: storage, project: crowded }, 'sch_a')),
      ).toMatchObject({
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
        expect(
          errorOf(await loadContracts({ adapter: storage, project: crowded }, 'sch_a')),
        ).toMatchObject({
          code: 'contracts_path_conflict',
          ownerName: 'B',
        });
        expect(storage.log).toEqual([]);
      },
    );

    it('the three functions refuse the same way, before the first storage call', async () => {
      const { storage, project, schema, contractsPath } = await setup();
      const crowded = withSchemas(project, [
        ...project.manifest.schemas,
        { id: 'sch_other', file: 'schemas/orders.contracts.json', name: 'Other' },
      ]);
      const before = await storage.readText(`${DIR}/project.json`);

      storage.log.length = 0;

      for (const result of [
        await loadContracts({ adapter: storage, project: crowded }, schema.id),
        await saveContracts(
          { adapter: storage, project: crowded },
          { schemaId: schema.id, doc: docOf(schema.id), base: { kind: 'absent' } },
        ),
        await saveContracts(
          { adapter: storage, project: crowded },
          { schemaId: schema.id, doc: docOf(schema.id), base: { kind: 'ours' } },
        ),
        await setAsideContracts({ adapter: storage, project: crowded }, schema.id),
      ]) {
        expect(errorOf(result)).toMatchObject({
          code: 'contracts_path_conflict',
          ownerName: 'Other',
        });
      }

      expect(storage.log).toEqual([]);
      expect(await storage.exists(contractsPath)).toBe(false);
      expect(await storage.readText(`${DIR}/project.json`)).toBe(before);
    });
  });

  describe('contracts_path_conflict, two entries with one contracts file (SSD-509): both refused', () => {
    it.each([
      ['schemas/a.json', 'schemas/a', 'a.contracts.json'],
      ['schemas/straße.json', 'schemas/strasse.json', 'strasse.contracts.json'],
    ])('entries %s and %s', async (fileA, fileB, contractsName) => {
      const { storage, project } = await setup();
      const crowded = withSchemas(project, [
        { id: 'sch_a', file: fileA, name: 'A' },
        { id: 'sch_b', file: fileB, name: 'B' },
      ]);

      // The two files are one on the disk of the folder, whichever way the names are written
      expect(pathKey(contractsFileOf(fileA))).toBe(pathKey(contractsFileOf(fileB)));
      const path = `${SCHEMAS}/${contractsName}`;
      const bytes = textOf(docOf('sch_a'));

      await put(storage, path, bytes);
      const manifest = await storage.readText(`${DIR}/project.json`);

      storage.log.length = 0;

      for (const [own, other, ownName, ownFile] of [
        ['sch_a', 'sch_b', 'B', fileB],
        ['sch_b', 'sch_a', 'A', fileA],
      ] as const) {
        const place = { adapter: storage, project: crowded };
        const refused = [
          await loadContracts(place, own),
          await saveContracts(place, { schemaId: own, doc: docOf(own), base: { kind: 'ours' } }),
          await saveContracts(place, { schemaId: own, doc: docOf(own), base: { kind: 'absent' } }),
          await setAsideContracts(place, own),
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
      expect((await names(storage)).filter((name) => name.includes('contracts'))).toEqual([
        contractsName,
      ]);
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

        expect(
          errorOf(await loadContracts({ adapter: storage, project: crowded }, 'sch_a')),
        ).toMatchObject({
          ownerId: 'sch_b',
        });
        expect(
          errorOf(await loadContracts({ adapter: storage, project: crowded }, 'sch_b')),
        ).toMatchObject({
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
      const error = errorOf(await loadContracts({ adapter: storage, project: crowded }, schema.id));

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

      await onDiskToo(storage, crowded);
      const path = `${SCHEMAS}/a.contracts.json`;

      await put(storage, path, textOf(docOf('sch_a')));
      expect(
        unwrap(await loadContracts({ adapter: storage, project: crowded }, 'sch_a')).kind,
      ).toBe('ours');
      expect(
        unwrap(await loadContracts({ adapter: storage, project: crowded }, 'sch_b')).kind,
      ).toBe('absent');
      const doc = docOf('sch_a', { e_2: [] });

      unwrap(
        await saveContracts(
          { adapter: storage, project: crowded },
          { schemaId: 'sch_a', doc, base: { kind: 'ours' } },
        ),
      );
      expect(await storage.readText(path)).toBe(textOf(doc));
    });
  });

  it('waits for the writes of the project started before it (С-16)', async () => {
    const { storage, project, schema, contractsPath } = await setup();

    await put(storage, contractsPath, textOf(docOf(schema.id)));
    const held = storage.hold('writeText', contractsPath);
    const next = docOf(schema.id, { e_2: [{ id: 'c_2', form: 'generic', operation: 'op' }] });
    const saving = saveContracts(
      { adapter: storage, project },
      { schemaId: schema.id, doc: next, base: { kind: 'ours' } },
    );

    await held.reached;
    // The read must start after the write has ended: both are seen at the inner storage, in the order they reach it
    const inner = storage.inner;
    const innerWrite = inner.writeText.bind(inner);
    const innerRead = inner.readText.bind(inner);
    let isWriteDone = false;
    let isWriteDoneAtRead: boolean | null = null;

    inner.writeText = async (path, text) => {
      await innerWrite(path, text);

      if (path === contractsPath) {
        isWriteDone = true;
      }
    };

    inner.readText = (path) => {
      if (path === contractsPath) {
        isWriteDoneAtRead = isWriteDone;
      }

      return innerRead(path);
    };

    storage.log.length = 0;
    const loading = loadContracts({ adapter: storage, project }, schema.id);

    held.release();
    unwrap(await saving);
    expect(unwrap(await loading)).toEqual({ kind: 'ours', doc: next });
    expect(isWriteDoneAtRead).toBe(true);
    expect(
      storage.log.filter((call) => call.op === 'readText' && call.path === contractsPath),
    ).toHaveLength(1);
  });
});

describe('saveContracts', () => {
  it('base ours: writes the file and the two updatedAt, no copy, the schema file untouched', async () => {
    const { storage, project, schema, contractsPath } = await setup();
    const schemaBefore = await storage.readText(`${SCHEMAS}/orders.json`);
    const doc = docOf(schema.id);
    const saved = unwrap(
      await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc, base: { kind: 'ours' } },
        clockAt(LATER_DAY),
      ),
    );

    expect(saved.aside).toBeNull();
    expect(await storage.readText(contractsPath)).toBe(textOf(doc));
    expect(saved.project.manifest.updatedAt).toBe(LATER_DAY);
    expect(saved.project.manifest.schemas[0]).toMatchObject({
      id: schema.id,
      name: 'Orders',
      updatedAt: LATER_DAY,
    });
    // An id of no schema: at the open below only the name keeps the file (past the log of the writes)
    await put(storage.inner, contractsPath, textOf(docOf('sch_gone')));
    expect(unwrap(await openProject(storage, DIR))).toEqual(saved.project);
    expect(await names(storage)).toEqual(['orders.contracts.json', 'orders.json']);
    expect(await storage.readText(`${SCHEMAS}/orders.json`)).toBe(schemaBefore);
    expect(storage.log.filter((call) => call.op === 'writeText').map((call) => call.path)).toEqual([
      contractsPath,
      `${DIR}/project.json`,
    ]);
  });

  it('a second save with the base ours that the caller keeps never copies', async () => {
    const { storage, project, schema, contractsPath } = await setup();
    const first = unwrap(
      await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc: docOf(schema.id), base: { kind: 'absent' } },
        clockAt(LATER_DAY),
      ),
    );

    expect(first.aside).toBeNull();
    const next = docOf(schema.id, { e_2: [{ id: 'c_2', form: 'generic', operation: 'op' }] });
    const second = unwrap(
      await saveContracts(
        { adapter: storage, project: first.project },
        { schemaId: schema.id, doc: next, base: { kind: 'ours' } },
        clockAt(LATER_DAY),
      ),
    );

    expect(second.aside).toBeNull();
    expect(await names(storage)).toEqual(['orders.contracts.json', 'orders.json']);
    expect(await storage.readText(contractsPath)).toBe(textOf(next));
  });

  it('base absent and still no file: writes without a copy', async () => {
    const { storage, project, schema, contractsPath } = await setup();
    const saved = unwrap(
      await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc: docOf(schema.id), base: { kind: 'absent' } },
        clockAt(LATER_DAY),
      ),
    );

    expect(saved.aside).toBeNull();
    expect(await names(storage)).toEqual(['orders.contracts.json', 'orders.json']);
    expect(await storage.exists(contractsPath)).toBe(true);
  });

  it('base absent, the file appeared: it goes to a copy first, then ours is written (С-21)', async () => {
    const { storage, project, schema, contractsPath } = await setup();
    const appeared = 'text from git pull\n';

    await put(storage, contractsPath, appeared);
    storage.log.length = 0;
    const doc = docOf(schema.id);
    const saved = unwrap(
      await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc, base: { kind: 'absent' } },
        clockAt(LATER_DAY),
      ),
    );
    const copy = `${SCHEMAS}/orders.contracts.${STAMP}.bak.json`;

    expect(saved.aside).toBe(copy);
    expect(await storage.readText(copy)).toBe(appeared);
    expect(await storage.readText(contractsPath)).toBe(textOf(doc));
    expect(isReservedContractsName('orders.contracts.20261218T102030Z.bak.json')).toBe(true);
    const writes = storage.log
      .filter((call) => call.op.startsWith('write'))
      .map((call) => call.path);

    expect(writes).toEqual([copy, contractsPath, `${DIR}/project.json`]);
    expect(storage.log.find((call) => call.path === copy)?.op).toBe('writeBytes');
  });

  it.each([
    ['not JSON', '{не json'],
    ['the file of another live schema', '{"formatVersion":1,"schemaId":"sch_other","edges":{}}'],
    ['a plain empty file', ''],
  ])(
    'base absent, the file that appeared is %s: kept byte for byte in the copy, never lost',
    async (_, text) => {
      const { storage, project, schema, contractsPath } = await setup();

      await put(storage, contractsPath, text);
      const saved = unwrap(
        await saveContracts(
          { adapter: storage, project },
          { schemaId: schema.id, doc: docOf(schema.id), base: { kind: 'absent' } },
          clockAt(LATER_DAY),
        ),
      );

      expect(saved.aside).not.toBeNull();
      expect(await storage.readText(saved.aside!)).toBe(text);
    },
  );

  it('base leftover: the same remnant goes to a copy before ours is written (SSD-804)', async () => {
    const { storage, project, schema, contractsPath } = await setup();

    await put(storage, contractsPath, textOf(docOf('sch_gone')));
    const saved = unwrap(
      await saveContracts(
        { adapter: storage, project },
        {
          schemaId: schema.id,
          doc: docOf(schema.id),
          base: { kind: 'leftover', ownerId: 'sch_gone' },
        },
        clockAt(LATER_DAY),
      ),
    );

    expect(saved.aside).toBe(`${SCHEMAS}/orders.contracts.${STAMP}.bak.json`);
    expect(await storage.readText(saved.aside!)).toBe(textOf(docOf('sch_gone')));
  });

  it.each([
    ['another remnant', textOf(docOf('sch_other_gone'))],
    ['a file of our own schema', textOf(docOf('SELF'))],
    ['damaged text', '{не json'],
  ])('base leftover, the owner changed to %s: copied first (С-21)', async (_, text) => {
    const { storage, project, schema, contractsPath } = await setup();
    const now = text.replace('SELF', schema.id);

    await put(storage, contractsPath, now);
    const saved = unwrap(
      await saveContracts(
        { adapter: storage, project },
        {
          schemaId: schema.id,
          doc: docOf(schema.id),
          base: { kind: 'leftover', ownerId: 'sch_gone' },
        },
        clockAt(LATER_DAY),
      ),
    );

    expect(saved.aside).toBe(`${SCHEMAS}/orders.contracts.${STAMP}.bak.json`);
    expect(await storage.readText(saved.aside!)).toBe(now);
  });

  it('base leftover and the file is gone by now: nothing to keep, written without a copy', async () => {
    const { storage, project, schema } = await setup();
    const saved = unwrap(
      await saveContracts(
        { adapter: storage, project },
        {
          schemaId: schema.id,
          doc: docOf(schema.id),
          base: { kind: 'leftover', ownerId: 'sch_gone' },
        },
        clockAt(LATER_DAY),
      ),
    );

    expect(saved.aside).toBeNull();
  });

  it.each([
    ['absent', { kind: 'absent' }],
    ['leftover', { kind: 'leftover', ownerId: 'sch_gone' }],
  ] as const)(
    'base %s, a file of a NEWER version appeared: refused, no copy, no write (С-09 over С-21)',
    async (_, base) => {
      const { storage, project, schema, contractsPath } = await setup();
      const newer = '{"formatVersion":2,"schemaId":"sch_gone","edges":{}}';

      await put(storage, contractsPath, newer);
      const manifest = await storage.readText(`${DIR}/project.json`);

      storage.log.length = 0;
      const error = errorOf(
        await saveContracts(
          { adapter: storage, project },
          { schemaId: schema.id, doc: docOf(schema.id), base },
          clockAt(LATER_DAY),
        ),
      );

      expect(error).toMatchObject({ code: 'newer_version', path: contractsPath });
      expect(withoutManifestRead(storage).filter((call) => call.op !== 'readBytes')).toEqual([]);
      expect(await storage.readText(contractsPath)).toBe(newer);
      expect(await names(storage)).toEqual(['orders.contracts.json', 'orders.json']);
      expect(await storage.readText(`${DIR}/project.json`)).toBe(manifest);
    },
  );

  it('base ours: a file of a newer version is not looked at, the write goes through (no read)', async () => {
    const { storage, project, schema, contractsPath } = await setup();

    await put(storage, contractsPath, '{"formatVersion":2,"schemaId":"x","edges":{}}');
    storage.log.length = 0;
    unwrap(
      await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc: docOf(schema.id), base: { kind: 'ours' } },
        clockAt(LATER_DAY),
      ),
    );
    expect(
      storage.log.filter((call) => call.op === 'readText' && call.path === contractsPath),
    ).toEqual([]);
  });

  it.each([
    ['ours', { kind: 'ours' }],
    ['absent', { kind: 'absent' }],
    ['leftover', { kind: 'leftover', ownerId: 'sch_gone' }],
  ] as const)(
    'base %s, the document is of another schema: refused before any read or write (schema_mismatch)',
    async (_, base) => {
      const { storage, project, schema, contractsPath } = await setup();
      const before = textOf(docOf(schema.id));

      await put(storage, contractsPath, before);
      const manifest = await storage.readText(`${DIR}/project.json`);

      storage.log.length = 0;
      const error = errorOf(
        await saveContracts(
          { adapter: storage, project },
          { schemaId: schema.id, doc: docOf('sch_gone'), base },
          clockAt(LATER_DAY),
        ),
      );

      expect(error).toMatchObject({
        code: 'schema_mismatch',
        path: contractsPath,
        schemaId: 'sch_gone',
      });
      expect(storage.log).toEqual([]);
      expect(await storage.readText(contractsPath)).toBe(before);
      expect(await storage.readText(`${DIR}/project.json`)).toBe(manifest);
    },
  );

  it('a failed copy: the file is not written, the error is returned, nothing else changes (С-21)', async () => {
    const { storage, project, schema, contractsPath } = await setup();
    const appeared = 'appeared\n';

    await put(storage, contractsPath, appeared);
    const manifest = await storage.readText(`${DIR}/project.json`);

    storage.failOn('writeBytes', { match: (path) => path.endsWith('.bak.json') });
    const error = errorOf(
      await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc: docOf(schema.id), base: { kind: 'absent' } },
        clockAt(LATER_DAY),
      ),
    );

    expect(error.code).toBe('io');
    expect(await storage.readText(contractsPath)).toBe(appeared);
    expect(await names(storage)).toEqual(['orders.contracts.json', 'orders.json']);
    expect(await storage.readText(`${DIR}/project.json`)).toBe(manifest);
  });

  it('a failed write of the file: the error is returned, the old text stands', async () => {
    const { storage, project, schema, contractsPath } = await setup();
    const old = textOf(docOf(schema.id));

    await put(storage, contractsPath, old);
    const manifest = await storage.readText(`${DIR}/project.json`);

    storage.failOn('writeText', { match: contractsPath });
    const error = errorOf(
      await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc: docOf(schema.id, { e_2: [] }), base: { kind: 'ours' } },
        clockAt(LATER_DAY),
      ),
    );

    expect(error).toMatchObject({ code: 'io', path: contractsPath });
    expect(await storage.readText(contractsPath)).toBe(old);
    expect(await storage.readText(`${DIR}/project.json`)).toBe(manifest);
  });

  it('a failed read of the disk with a base other than ours: error, nothing written', async () => {
    const { storage, project, schema, contractsPath } = await setup();

    await put(storage, contractsPath, 'x');
    storage.failOn('readBytes', { match: contractsPath });
    expect(
      errorOf(
        await saveContracts(
          { adapter: storage, project },
          { schemaId: schema.id, doc: docOf(schema.id), base: { kind: 'absent' } },
        ),
      ).code,
    ).toBe('io');
    expect(await storage.readText(contractsPath)).toBe('x');
    expect(await names(storage)).toEqual(['orders.contracts.json', 'orders.json']);
  });

  it('when project.json fails after the file was written, the file stands and the error is returned', async () => {
    const { storage, project, schema, contractsPath } = await setup();

    storage.failOn('writeText', { match: `${DIR}/project.json` });
    const doc = docOf(schema.id);
    const error = errorOf(
      await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc, base: { kind: 'ours' } },
        clockAt(LATER_DAY),
      ),
    );

    expect(error.code).toBe('io');
    expect(await storage.readText(contractsPath)).toBe(textOf(doc));
  });

  it('only the stamp failed, the file appeared meanwhile: written is true and the copy is told (R1-2, С-21)', async () => {
    const { storage, project, schema, contractsPath } = await setup();
    const appeared = textOf(docOf(schema.id, { e_9: [] }));

    await put(storage, contractsPath, appeared);
    storage.failOn('writeText', { match: `${DIR}/project.json` });
    const doc = docOf(schema.id);
    const failure = await saveContracts(
      { adapter: storage, project },
      { schemaId: schema.id, doc, base: { kind: 'absent' } },
      clockAt(LATER_DAY),
    );

    expect(failure).toMatchObject({
      ok: false,
      error: { code: 'io', path: `${DIR}/project.json` },
      isWritten: true,
      aside: `${SCHEMAS}/orders.contracts.${STAMP}.bak.json`,
    });
    expect(await storage.readText(contractsPath)).toBe(textOf(doc));
    expect(await storage.readText(`${SCHEMAS}/orders.contracts.${STAMP}.bak.json`)).toBe(appeared);
  });

  it('only the stamp failed, the base is ours: written is true and there is no copy (R1-2)', async () => {
    const { storage, project, schema } = await setup();

    storage.failOn('writeText', { match: `${DIR}/project.json` });
    const failure = await saveContracts(
      { adapter: storage, project },
      { schemaId: schema.id, doc: docOf(schema.id), base: { kind: 'ours' } },
      clockAt(LATER_DAY),
    );

    expect(failure).toMatchObject({ ok: false, isWritten: true, aside: null });
  });

  it('a failure before the file was written is not written: no copy, or the copy that lies already (R1-2)', async () => {
    const { storage, project, schema, contractsPath } = await setup();
    const doc = docOf(schema.id);

    // The file itself fails with the base ours
    storage.failOn('writeText', { match: contractsPath });
    expect(
      await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc, base: { kind: 'ours' } },
        clockAt(LATER_DAY),
      ),
    ).toMatchObject({ ok: false, isWritten: false, aside: null });
    // The copy fails: nothing was written
    await put(storage, contractsPath, 'old');
    storage.failOn('writeBytes', { match: (path) => path.endsWith('.bak.json') });
    expect(
      await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc, base: { kind: 'absent' } },
        clockAt(LATER_DAY),
      ),
    ).toMatchObject({ ok: false, isWritten: false, aside: null });
    expect(await storage.readText(contractsPath)).toBe('old');
  });

  it('the copy was made and the file itself failed: written is false, the copy is named (R1-2)', async () => {
    const { storage, project, schema, contractsPath } = await setup();

    await put(storage, contractsPath, 'old');
    storage.failOn('writeText', { match: contractsPath });
    const failure = await saveContracts(
      { adapter: storage, project },
      { schemaId: schema.id, doc: docOf(schema.id), base: { kind: 'absent' } },
      clockAt(LATER_DAY),
    );

    expect(failure).toMatchObject({
      ok: false,
      isWritten: false,
      aside: `${SCHEMAS}/orders.contracts.${STAMP}.bak.json`,
    });
    expect(await storage.readText(contractsPath)).toBe('old');
  });

  describe('the repeat after a failed file reuses the copy that lies already (SSD-597)', () => {
    const copies = async (storage: StorageAdapter) =>
      (await names(storage)).filter((name) => name.endsWith('.bak.json'));

    it('failed file, failed file, success: one copy, the same path in every result', async () => {
      const { storage, project, schema, contractsPath } = await setup();
      const doc = docOf(schema.id);

      await put(storage, contractsPath, 'old');
      const copy = `${SCHEMAS}/orders.contracts.${STAMP}.bak.json`;

      storage.failOn('writeText', { match: contractsPath });
      const first = await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc, base: { kind: 'absent' } },
        clockAt(LATER_DAY),
      );

      expect(first).toMatchObject({ ok: false, isWritten: false, aside: copy });
      // Later by the clock: another copy would get another name
      storage.failOn('writeText', { match: contractsPath });
      const second = await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc, base: { kind: 'absent' } },
        { now: () => new Date(RETRY_TIME), reuseAside: copy },
      );

      expect(second).toMatchObject({ ok: false, isWritten: false, aside: copy });
      const third = await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc, base: { kind: 'absent' } },
        { now: () => new Date(RETRY_TIME), reuseAside: copy },
      );

      expect(third).toMatchObject({ ok: true, value: { aside: copy } });
      expect(await copies(storage)).toEqual([`orders.contracts.${STAMP}.bak.json`]);
      expect(await storage.readText(copy)).toBe('old');
      expect(await storage.readText(contractsPath)).toBe(textOf(doc));
    });

    it('the file changed between the attempts: a copy of its own, the old one stays', async () => {
      const { storage, project, schema, contractsPath } = await setup();
      const doc = docOf(schema.id);

      await put(storage, contractsPath, 'old');
      const first = `${SCHEMAS}/orders.contracts.${STAMP}.bak.json`;

      storage.failOn('writeText', { match: contractsPath });
      await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc, base: { kind: 'absent' } },
        clockAt(LATER_DAY),
      );
      // The same length, so a comparison of lengths alone would call it the same file
      await put(storage, contractsPath, 'olt');
      const saved = await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc, base: { kind: 'absent' } },
        { now: () => new Date(RETRY_TIME), reuseAside: first },
      );
      const second = `${SCHEMAS}/orders.contracts.20261218T102045Z.bak.json`;

      expect(saved).toMatchObject({ ok: true, value: { aside: second } });
      expect(await storage.readText(first)).toBe('old');
      expect(await storage.readText(second)).toBe('olt');
      expect(await copies(storage)).toHaveLength(2);
    });

    it('the copy is gone or cannot be read: a new copy, as before', async () => {
      const { storage, project, schema, contractsPath } = await setup();

      await put(storage, contractsPath, 'old');
      const gone = `${SCHEMAS}/orders.contracts.20200101T000000Z.bak.json`;
      const saved = await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc: docOf(schema.id), base: { kind: 'absent' } },
        { ...clockAt(LATER_DAY), reuseAside: gone },
      );

      expect(saved).toMatchObject({
        ok: true,
        value: { aside: `${SCHEMAS}/orders.contracts.${STAMP}.bak.json` },
      });
      expect(await copies(storage)).toEqual([`orders.contracts.${STAMP}.bak.json`]);
    });

    it('a reuseAside without a copy to make (base ours) changes nothing', async () => {
      const { storage, project, schema, contractsPath } = await setup();

      await put(storage, contractsPath, 'old');
      const kept = `${SCHEMAS}/orders.contracts.${STAMP}.bak.json`;

      await storage.writeBytes(kept, new TextEncoder().encode('old'));
      const saved = await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc: docOf(schema.id), base: { kind: 'ours' } },
        { ...clockAt(LATER_DAY), reuseAside: kept },
      );

      expect(saved).toMatchObject({ ok: true, value: { aside: null } });
      expect(await copies(storage)).toEqual([`orders.contracts.${STAMP}.bak.json`]);
    });
  });

  it('a success carries no written flag and the copy, as before (R1-2)', async () => {
    const { storage, project, schema, contractsPath } = await setup();

    await put(storage, contractsPath, 'old');
    const saved = await saveContracts(
      { adapter: storage, project },
      { schemaId: schema.id, doc: docOf(schema.id), base: { kind: 'absent' } },
      clockAt(LATER_DAY),
    );

    expect(saved).toMatchObject({
      ok: true,
      value: { aside: `${SCHEMAS}/orders.contracts.${STAMP}.bak.json` },
    });
    expect(saved).not.toHaveProperty('isWritten');
  });

  it('saving the sheet does not write the contracts file, saving the contracts does not write the sheet', async () => {
    const { storage, project, schema, contractsPath } = await setup();
    const doc = docOf(schema.id);
    const saved = unwrap(
      await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc, base: { kind: 'ours' } },
        clockAt(LATER_DAY),
      ),
    );
    const contractsBytes = await storage.readText(contractsPath);

    storage.log.length = 0;

    const sheet = unwrap(await loadSchema(storage, saved.project, schema.id));

    unwrap(
      await saveSchema(
        { adapter: storage, project: saved.project },
        { ...sheet, name: 'Renamed' },
        clockAt(LATER_DAY),
      ),
    );
    expect(touchedContracts(storage)).toEqual([]);
    expect(await storage.readText(contractsPath)).toBe(contractsBytes);

    storage.log.length = 0;
    unwrap(
      await saveContracts(
        { adapter: storage, project: saved.project },
        { schemaId: schema.id, doc, base: { kind: 'ours' } },
        clockAt(LATER_DAY),
      ),
    );
    expect(
      storage.log.filter((call) => call.op === 'writeText').map((call) => call.path),
    ).not.toContain(`${SCHEMAS}/orders.json`);
  });

  it('copy names: the first clash gives exactly -2, not -3', async () => {
    const { storage, project, schema, contractsPath } = await setup();
    const base = `${SCHEMAS}/orders.contracts.${STAMP}`;

    await put(storage, `${base}.bak.json`, 'first');
    await put(storage, contractsPath, 'appeared');
    const saved = unwrap(
      await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc: docOf(schema.id), base: { kind: 'absent' } },
        clockAt(LATER_DAY),
      ),
    );

    expect(saved.aside).toBe(`${base}-2.bak.json`);
    expect(await storage.readText(`${base}-2.bak.json`)).toBe('appeared');
  });

  it('copy names: -2, -3 on a clash, without case', async () => {
    const { storage, project, schema, contractsPath } = await setup();
    const base = `orders.contracts.${STAMP}`;

    await put(storage, `${SCHEMAS}/${base}.bak.json`, 'first');
    await put(storage, `${SCHEMAS}/ORDERS.CONTRACTS.${STAMP}-2.BAK.JSON`, 'second');
    await put(storage, contractsPath, 'appeared');
    const saved = unwrap(
      await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc: docOf(schema.id), base: { kind: 'absent' } },
        clockAt(LATER_DAY),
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

    await put(storage, `${SCHEMAS}/sub/orders.json`, serializeSchema(schema));
    await put(storage, `${SCHEMAS}/sub/orders.contracts.json`, 'appeared');
    await onDiskToo(storage, deep);
    const saved = unwrap(
      await saveContracts(
        { adapter: storage, project: deep },
        { schemaId: schema.id, doc: docOf(schema.id), base: { kind: 'absent' } },
        clockAt(LATER_DAY),
      ),
    );

    expect(saved.aside).toBe(`${SCHEMAS}/sub/orders.contracts.${STAMP}.bak.json`);
  });
});

describe('setAsideContracts', () => {
  it('copies the present file next to it, then writes an empty one', async () => {
    const { storage, project, schema, contractsPath } = await setup();
    const damaged = '{не json';

    await put(storage, contractsPath, damaged);
    storage.log.length = 0;
    const result = unwrap(
      await setAsideContracts({ adapter: storage, project }, schema.id, clockAt(LATER_DAY)),
    );
    const copy = `${SCHEMAS}/orders.contracts.${STAMP}.bak.json`;

    expect(result.aside).toBe(copy);
    expect(result.doc).toEqual({ formatVersion: 1, schemaId: schema.id, edges: {} });
    expect(await storage.readText(copy)).toBe(damaged);
    expect(await storage.readText(contractsPath)).toBe(textOf(result.doc));
    expect(result.project.manifest.updatedAt).toBe(LATER_DAY);
    expect(
      storage.log.filter((call) => call.op.startsWith('write')).map((call) => call.path),
    ).toEqual([copy, contractsPath, `${DIR}/project.json`]);
    expect(
      unwrap(await loadContracts({ adapter: storage, project: result.project }, schema.id)),
    ).toEqual({
      kind: 'ours',
      doc: result.doc,
    });
  });

  it('with no file there is no copy, the empty file is written', async () => {
    const { storage, project, schema } = await setup();
    const result = unwrap(
      await setAsideContracts({ adapter: storage, project }, schema.id, clockAt(LATER_DAY)),
    );

    expect(result.aside).toBeNull();
    expect(await names(storage)).toEqual(['orders.contracts.json', 'orders.json']);
  });

  it('the file of another live schema is copied and replaced by our empty one (С-13)', async () => {
    const { storage, project, schema, contractsPath } = await setup();
    const foreign = textOf(docOf('sch_other'));
    const crowded = withSchemas(project, [
      ...project.manifest.schemas,
      { id: 'sch_other', file: 'schemas/other.json', name: 'Other' },
    ]);

    await put(storage, contractsPath, foreign);
    const result = unwrap(
      await setAsideContracts(
        { adapter: storage, project: crowded },
        schema.id,
        clockAt(LATER_DAY),
      ),
    );

    expect(await storage.readText(result.aside!)).toBe(foreign);
    expect(await storage.readText(contractsPath)).toBe(textOf(result.doc));
  });

  it('the first clash of a name gives exactly -2, not -3', async () => {
    const { storage, project, schema, contractsPath } = await setup();
    const base = `${SCHEMAS}/orders.contracts.${STAMP}`;

    await put(storage, `${base}.bak.json`, 'one');
    await put(storage, contractsPath, 'two');
    const result = unwrap(
      await setAsideContracts({ adapter: storage, project }, schema.id, clockAt(LATER_DAY)),
    );

    expect(result.aside).toBe(`${base}-2.bak.json`);
    expect(await storage.readText(`${base}-2.bak.json`)).toBe('two');
  });

  it('the name does not clash with an existing copy: -2, -3', async () => {
    const { storage, project, schema, contractsPath } = await setup();
    const base = `${SCHEMAS}/orders.contracts.${STAMP}`;

    await put(storage, `${base}.bak.json`, 'one');
    await put(storage, `${base}-2.bak.json`, 'two');
    await put(storage, contractsPath, 'three');
    const result = unwrap(
      await setAsideContracts({ adapter: storage, project }, schema.id, clockAt(LATER_DAY)),
    );

    expect(result.aside).toBe(`${base}-3.bak.json`);
    expect(await storage.readText(`${base}.bak.json`)).toBe('one');
    expect(await storage.readText(`${base}-2.bak.json`)).toBe('two');
    expect(await storage.readText(result.aside!)).toBe('three');
  });

  it('a failed copy changes nothing on disk (С-08)', async () => {
    const { storage, project, schema, contractsPath } = await setup();

    await put(storage, contractsPath, '{не json');
    const manifest = await storage.readText(`${DIR}/project.json`);

    storage.failOn('writeBytes', { match: (path) => path.endsWith('.bak.json') });
    expect(
      errorOf(await setAsideContracts({ adapter: storage, project }, schema.id, clockAt(LATER_DAY)))
        .code,
    ).toBe('io');
    expect(await storage.readText(contractsPath)).toBe('{не json');
    expect(await names(storage)).toEqual(['orders.contracts.json', 'orders.json']);
    expect(await storage.readText(`${DIR}/project.json`)).toBe(manifest);
  });

  it('a file of a newer version is refused: no copy, no empty file (С-09)', async () => {
    const { storage, project, schema, contractsPath } = await setup();
    const newer = '{"formatVersion":2,"schemaId":"x","edges":{}}';

    await put(storage, contractsPath, newer);
    const error = errorOf(
      await setAsideContracts({ adapter: storage, project }, schema.id, clockAt(LATER_DAY)),
    );

    expect(error).toMatchObject({ code: 'newer_version', path: contractsPath });
    expect(await storage.readText(contractsPath)).toBe(newer);
    expect(await names(storage)).toEqual(['orders.contracts.json', 'orders.json']);
  });

  it('when the empty file cannot be written the copy is already there and the old text stands', async () => {
    const { storage, project, schema, contractsPath } = await setup();

    await put(storage, contractsPath, 'old');
    storage.failOn('writeText', { match: contractsPath });
    expect(
      errorOf(await setAsideContracts({ adapter: storage, project }, schema.id, clockAt(LATER_DAY)))
        .code,
    ).toBe('io');
    expect(await storage.readText(contractsPath)).toBe('old');
    expect(await names(storage)).toContain(`orders.contracts.${STAMP}.bak.json`);
  });

  it('only the stamp failed: written is true, the empty file and the copy lie there (R1-2)', async () => {
    const { storage, project, schema, contractsPath } = await setup();

    await put(storage, contractsPath, '{не json');
    storage.failOn('writeText', { match: `${DIR}/project.json` });
    const failure = await setAsideContracts(
      { adapter: storage, project },
      schema.id,
      clockAt(LATER_DAY),
    );

    expect(failure).toMatchObject({
      ok: false,
      error: { code: 'io', path: `${DIR}/project.json` },
      isWritten: true,
      aside: `${SCHEMAS}/orders.contracts.${STAMP}.bak.json`,
    });
    expect(await storage.readText(`${SCHEMAS}/orders.contracts.${STAMP}.bak.json`)).toBe(
      '{не json',
    );
    expect(JSON.parse(await storage.readText(contractsPath))).toMatchObject({
      schemaId: schema.id,
      edges: {},
    });
  });

  it('only the stamp failed and there was no file: written is true, no copy (R1-2)', async () => {
    const { storage, project, schema } = await setup();

    storage.failOn('writeText', { match: `${DIR}/project.json` });
    expect(
      await setAsideContracts({ adapter: storage, project }, schema.id, clockAt(LATER_DAY)),
    ).toMatchObject({
      ok: false,
      isWritten: true,
      aside: null,
    });
  });

  describe('the repeat after a failed empty file reuses the copy that lies already (SSD-597)', () => {
    const copies = async (storage: StorageAdapter) =>
      (await names(storage)).filter((name) => name.endsWith('.bak.json'));

    it('failed file, failed file, success: one copy, the empty file written at last', async () => {
      const { storage, project, schema, contractsPath } = await setup();

      await put(storage, contractsPath, 'broken');
      const copy = `${SCHEMAS}/orders.contracts.${STAMP}.bak.json`;

      storage.failOn('writeText', { match: contractsPath });
      expect(
        await setAsideContracts({ adapter: storage, project }, schema.id, clockAt(LATER_DAY)),
      ).toMatchObject({
        ok: false,
        isWritten: false,
        aside: copy,
      });
      storage.failOn('writeText', { match: contractsPath });
      const again = { now: () => new Date(RETRY_TIME), reuseAside: copy };

      expect(
        await setAsideContracts({ adapter: storage, project }, schema.id, again),
      ).toMatchObject({
        ok: false,
        isWritten: false,
        aside: copy,
      });
      const done = await setAsideContracts({ adapter: storage, project }, schema.id, again);

      expect(done).toMatchObject({ ok: true, value: { aside: copy } });
      expect(await copies(storage)).toEqual([`orders.contracts.${STAMP}.bak.json`]);
      expect(await storage.readText(copy)).toBe('broken');
    });

    it('the file changed between the attempts: a copy of its own, the old one stays', async () => {
      const { storage, project, schema, contractsPath } = await setup();

      await put(storage, contractsPath, 'broken');
      const first = `${SCHEMAS}/orders.contracts.${STAMP}.bak.json`;

      storage.failOn('writeText', { match: contractsPath });
      await setAsideContracts({ adapter: storage, project }, schema.id, clockAt(LATER_DAY));
      await put(storage, contractsPath, 'brokeN');
      const done = await setAsideContracts({ adapter: storage, project }, schema.id, {
        now: () => new Date(RETRY_TIME),
        reuseAside: first,
      });
      const second = `${SCHEMAS}/orders.contracts.20261218T102045Z.bak.json`;

      expect(done).toMatchObject({ ok: true, value: { aside: second } });
      expect(await storage.readText(first)).toBe('broken');
      expect(await storage.readText(second)).toBe('brokeN');
    });
  });

  it('a failure before the empty file is not written; after a copy it names the copy (R1-2)', async () => {
    const { storage, project, schema, contractsPath } = await setup();

    await put(storage, contractsPath, 'old');
    storage.failOn('writeBytes', { match: (path) => path.endsWith('.bak.json') });
    expect(
      await setAsideContracts({ adapter: storage, project }, schema.id, clockAt(LATER_DAY)),
    ).toMatchObject({
      ok: false,
      isWritten: false,
      aside: null,
    });
    const second = await setup();

    await put(second.storage, second.contractsPath, 'old');
    second.storage.failOn('writeText', { match: second.contractsPath });
    expect(
      await setAsideContracts(
        { adapter: second.storage, project: second.project },
        second.schema.id,
        clockAt(LATER_DAY),
      ),
    ).toMatchObject({
      ok: false,
      isWritten: false,
      aside: `${SCHEMAS}/orders.contracts.${STAMP}.bak.json`,
    });
  });
});

// A copy is the bytes that lay on disk, not a re-encoded text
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
    const { storage, project, schema, contractsPath } = await setup();

    await storage.writeBytes(contractsPath, new Uint8Array(bytes));
    const result = unwrap(
      await setAsideContracts({ adapter: storage, project }, schema.id, clockAt(LATER_DAY)),
    );

    expect([...(await storage.readBytes(await copyOf(storage)))]).toEqual(bytes);
    expect(await storage.readText(contractsPath)).toBe(textOf(result.doc));
  });

  it.each(cases)(
    'a file that appeared under a base other than ours (С-21): %s',
    async (_name, bytes) => {
      const { storage, project, schema, contractsPath } = await setup();

      await storage.writeBytes(contractsPath, new Uint8Array(bytes));
      const doc = docOf(schema.id);

      unwrap(
        await saveContracts(
          { adapter: storage, project },
          { schemaId: schema.id, doc, base: { kind: 'absent' } },
          clockAt(LATER_DAY),
        ),
      );
      expect([...(await storage.readBytes(await copyOf(storage)))]).toEqual(bytes);
      expect(await storage.readText(contractsPath)).toBe(textOf(doc));
    },
  );

  it('a valid file with a BOM is copied with the BOM', async () => {
    const { storage, project, schema, contractsPath } = await setup();
    const bytes = [0xef, 0xbb, 0xbf, ...utf8(textOf(docOf(schema.id)))];

    await storage.writeBytes(contractsPath, new Uint8Array(bytes));
    unwrap(await setAsideContracts({ adapter: storage, project }, schema.id, clockAt(LATER_DAY)));
    expect([...(await storage.readBytes(await copyOf(storage)))]).toEqual(bytes);
  });

  it.each(cases)('a failed copy leaves the original bytes untouched: %s', async (_name, bytes) => {
    const { storage, project, schema, contractsPath } = await setup();

    await storage.writeBytes(contractsPath, new Uint8Array(bytes));
    storage.failOn('writeBytes', { match: (path) => path.endsWith('.bak.json'), times: 2 });
    expect(
      errorOf(await setAsideContracts({ adapter: storage, project }, schema.id, clockAt(LATER_DAY)))
        .code,
    ).toBe('io');
    expect(
      errorOf(
        await saveContracts(
          { adapter: storage, project },
          { schemaId: schema.id, doc: docOf(schema.id), base: { kind: 'absent' } },
        ),
      ).code,
    ).toBe('io');
    expect([...(await storage.readBytes(contractsPath))]).toEqual(bytes);
    expect(await names(storage)).toEqual(['orders.contracts.json', 'orders.json']);
  });
});

// `reuseAside` is a copy of the contracts file of this schema, not any path that holds the same bytes.
describe('reuseAside is accepted only for a copy of the contracts file of this schema (SSD-602)', () => {
  const bytesOf = (text: string): Uint8Array => new TextEncoder().encode(text);
  const own = `${SCHEMAS}/orders.contracts.${STAMP}.bak.json`;
  const fresh = `${SCHEMAS}/orders.contracts.20261218T102045Z.bak.json`;
  const later = (reuseAside: string) => ({ now: () => new Date(RETRY_TIME), reuseAside });

  const mkdirs = async (storage: StorageAdapter, dir: string): Promise<void> => {
    if (dir !== SCHEMAS) {
      await storage.mkdir(dir);
    }
  };

  /** The project with a broken C ('old') and a file at `reuse` that holds the very same bytes. */
  async function withLookalike(reuse: string) {
    const fixture = await setup();

    await put(fixture.storage, fixture.contractsPath, 'old');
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
        { adapter: storage, project },
        { schemaId: schema.id, doc: docOf(schema.id), base: { kind: 'absent' } },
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
      const done = await setAsideContracts({ adapter: storage, project }, schema.id, later(reuse));

      expect(done).toMatchObject({ ok: true, value: { aside: fresh } });
      expect(await storage.readText(fresh)).toBe('old');
      expect(storage.log.filter((call) => call.path === reuse)).toEqual([]);
    });
  });

  it('a lookalike in the project folder after a real failure: the failed copy of C is not mistaken for it', async () => {
    const { storage, project, schema, contractsPath } = await setup();

    await put(storage, contractsPath, 'old');
    storage.failOn('writeText', { match: contractsPath });
    const failed = await saveContracts(
      { adapter: storage, project },
      { schemaId: schema.id, doc: docOf(schema.id), base: { kind: 'absent' } },
      clockAt(LATER_DAY),
    );

    expect(failed).toMatchObject({ ok: false, isWritten: false, aside: own });
    const saved = await saveContracts(
      { adapter: storage, project },
      { schemaId: schema.id, doc: docOf(schema.id), base: { kind: 'absent' } },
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
      { adapter: storage, project },
      { schemaId: schema.id, doc: docOf(schema.id), base: { kind: 'absent' } },
      later(reuse),
    );

    expect(saved).toMatchObject({ ok: true, value: { aside: reuse } });
    expect(
      (await names(storage)).filter((name) => name.toLowerCase().endsWith('.bak.json')),
    ).toHaveLength(1);
  });

  it('setAsideContracts accepts the copy of this file as before', async () => {
    const { storage, project, schema } = await withLookalike(own);
    const done = await setAsideContracts({ adapter: storage, project }, schema.id, later(own));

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
    const nestedContractsPath = `${SCHEMAS}/sub/orders.contracts.json`;
    const nestedCopy = `${SCHEMAS}/sub/orders.contracts.${STAMP}.bak.json`;

    await storage.mkdir(`${SCHEMAS}/sub`);
    await put(storage, `${SCHEMAS}/sub/orders.json`, serializeSchema(schema));
    await put(storage, nestedContractsPath, 'old');
    await storage.writeBytes(nestedCopy, bytesOf('old'));
    await storage.writeBytes(own, bytesOf('old'));
    await onDiskToo(storage, nested);
    const wrong = await saveContracts(
      { adapter: storage, project: nested },
      { schemaId: schema.id, doc: docOf(schema.id), base: { kind: 'absent' } },
      later(own),
    );

    expect(wrong).toMatchObject({
      ok: true,
      value: { aside: `${SCHEMAS}/sub/orders.contracts.20261218T102045Z.bak.json` },
    });
    await put(storage, nestedContractsPath, 'old');
    const right = await saveContracts(
      { adapter: storage, project: nested },
      { schemaId: schema.id, doc: docOf(schema.id), base: { kind: 'absent' } },
      later(nestedCopy),
    );

    expect(right).toMatchObject({ ok: true, value: { aside: nestedCopy } });
  });
});

interface ClashFields {
  clash: string | undefined;
  file: string;
}

/** A clash with a schema file names no `clash`; one with a contracts file names it and the entry file. */
function expectClashFields(error: object, { clash, file }: ClashFields) {
  if (clash === undefined) {
    expect(error).not.toHaveProperty('clash');
    expect(error).not.toHaveProperty('ownerFile');
  } else {
    expect(error).toHaveProperty('clash', clash);
    expect(error).toHaveProperty('ownerFile', file);
  }
}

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
    'saveContracts, base ours': (fixture: Fixture) =>
      saveContracts(
        { adapter: fixture.storage, project: fixture.project },
        {
          schemaId: fixture.schema.id,
          doc: docOf(fixture.schema.id, { e_2: [] }),
          base: {
            kind: 'ours',
          },
        },
      ),
    'saveContracts, base absent': (fixture: Fixture) =>
      saveContracts(
        { adapter: fixture.storage, project: fixture.project },
        { schemaId: fixture.schema.id, doc: docOf(fixture.schema.id), base: { kind: 'absent' } },
      ),
    setAsideContracts: (fixture: Fixture) =>
      setAsideContracts({ adapter: fixture.storage, project: fixture.project }, fixture.schema.id),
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
        const { storage, contractsPath } = fixture;
        const contractsBytes = textOf(docOf(fixture.schema.id));

        await put(storage, contractsPath, contractsBytes);
        const manifestBefore = await addOnDisk(storage, { id: 'sch_ext', file, name: 'Ext' });
        const memoryBefore = JSON.stringify(fixture.project);

        storage.log.length = 0;

        const result = await run(fixture);

        const error = errorOf(result as ProjectResult<unknown> & { ok: false });

        expect(error).toMatchObject({
          code: 'contracts_path_conflict',
          path: contractsPath,
          ownerName: 'Ext',
          ownerId: 'sch_ext',
        });

        expectClashFields(error, { clash, file });

        expect(result).toMatchObject({ ok: false, isWritten: false, aside: null });
        expect(withoutManifestRead(storage)).toEqual([]);
        expect(await storage.readText(contractsPath)).toBe(contractsBytes);
        expect(await storage.readText(MANIFEST)).toBe(manifestBefore);
        expect(await names(storage)).toEqual(['orders.contracts.json', 'orders.json']);
        expect(JSON.stringify(fixture.project)).toBe(memoryBefore);
      },
    );
  });

  it('control: an added entry of another path does not stop the write, and the stamp brings it in', async () => {
    const fixture = await setup();
    const { storage, project, schema, contractsPath } = fixture;

    await addOnDisk(storage, { id: 'sch_ext', file: 'schemas/ext.json', name: 'Ext' });
    const doc = docOf(schema.id, { e_2: [] });
    const saved = unwrap(
      await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc, base: { kind: 'absent' } },
      ),
    );

    expect(await storage.readText(contractsPath)).toBe(textOf(doc));
    expect(saved.project.manifest.schemas.map((entry) => entry.id)).toEqual([schema.id, 'sch_ext']);
  });

  it('control: no outside change, the write passes as before', async () => {
    const { storage, project, schema, contractsPath } = await setup();
    const doc = docOf(schema.id);

    unwrap(
      await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc, base: { kind: 'absent' } },
      ),
    );
    expect(await storage.readText(contractsPath)).toBe(textOf(doc));
  });

  it.each(['{не json', '', '{"formatVersion":1,"id":"prj_1","name":"P"}'])(
    'a project.json on disk that cannot be read as a manifest (%j): the write is refused before C, nothing is written (SSD-710)',
    async (garbage) => {
      const { storage, project, schema, contractsPath } = await setup();

      await storage.writeText(MANIFEST, garbage);
      const saved = await saveContracts(
        { adapter: storage, project },
        {
          schemaId: schema.id,
          doc: docOf(schema.id),
          base: {
            kind: 'absent',
          },
        },
      );

      expect(saved).toEqual({
        ok: false,
        error: { code: 'manifest_unreadable', reason: 'corrupt', path: MANIFEST },
        isWritten: false,
        aside: null,
      });
      expect(await storage.exists(contractsPath)).toBe(false);
      expect(await storage.readText(MANIFEST)).toBe(garbage);
    },
  );

  it('a project.json that fails to read: the write is refused before C, nothing is written (SSD-710)', async () => {
    const { storage, project, schema, contractsPath } = await setup();

    storage.failOn('readText', { match: MANIFEST });
    const saved = await saveContracts(
      { adapter: storage, project },
      {
        schemaId: schema.id,
        doc: docOf(schema.id),
        base: {
          kind: 'absent',
        },
      },
    );

    expect(saved).toEqual({
      ok: false,
      error: { code: 'manifest_unreadable', reason: 'io', path: MANIFEST },
      isWritten: false,
      aside: null,
    });
    expect(await storage.exists(contractsPath)).toBe(false);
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
    const { storage, project, schema, contractsPath } = fixture;

    await storage.writeBytes(contractsPath, bytes);
    const base = unwrap(await loadContracts({ adapter: storage, project }, schema.id));

    if (base.kind !== 'leftover') {
      throw new Error(`expected a leftover, got ${base.kind}`);
    }

    storage.log.length = 0;
    const save = (
      options: Parameters<typeof saveContracts>[2] = clockAt(LATER_DAY),
      known = project,
    ) =>
      saveContracts(
        { adapter: storage, project: known },
        { schemaId: schema.id, doc: docOf(schema.id), base },
        options,
      );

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

  async function snapshot(storage: ScriptedStorage<MemoryStorage>) {
    const files = [MANIFEST, ...(await names(storage.inner)).map((name) => `${SCHEMAS}/${name}`)];

    return Promise.all(
      files.map(async (path) => [path, [...(await storage.inner.readBytes(path))]] as const),
    );
  }

  it.each(['first', 'last'])(
    'the owner is back in project.json (%s entry): its contracts go to a copy, then ours are written',
    async (place) => {
      const { storage, schema, contractsPath, bytes, save } = await withRemnant();

      await editManifest(storage, (all) => (place === 'first' ? [GONE, ...all] : [...all, GONE]));
      const saved = unwrap(await save());

      expect(saved.aside).toBe(COPY);
      expect(await copies(storage)).toHaveLength(1);
      expect(await storage.readBytes(COPY)).toEqual(bytes);
      expect(await storage.readText(contractsPath)).toBe(textOf(docOf(schema.id)));
      const ids = unwrap(await openProject(storage, DIR)).manifest.schemas.map((entry) => entry.id);

      expect([...ids].sort()).toEqual([schema.id, GONE.id].sort());
    },
  );

  it('the owner is back in the project in memory only: copied too', async () => {
    const { storage, project, bytes, save } = await withRemnant();
    const known = withSchemas(project, [...project.manifest.schemas, GONE]);

    expect(unwrap(await save(clockAt(LATER_DAY), known)).aside).toBe(COPY);
    expect(await storage.readBytes(COPY)).toEqual(bytes);
  });

  it.each([
    ['nothing', []],
    ['an unrelated schema', [{ ...GONE, id: 'sch_c' }]],
    ['an id in another case', [{ ...GONE, id: 'SCH_GONE' }]],
    ['an id with a trailing space', [{ ...GONE, id: 'sch_gone ' }]],
  ])('the owner is not back, %s was added: copied all the same (SSD-804)', async (_, added) => {
    const { storage, schema, contractsPath, bytes, save } = await withRemnant();

    await editManifest(storage, (all) => [...all, ...added]);
    expect(unwrap(await save()).aside).toBe(COPY);
    expect(await storage.readBytes(COPY)).toEqual(bytes);
    expect(await copies(storage)).toHaveLength(1);
    expect(await storage.readText(contractsPath)).toBe(textOf(docOf(schema.id)));
  });

  it('the owner is back: one listing of the folder and one write of the copy more, nothing else', async () => {
    const { storage, contractsPath, save } = await withRemnant();

    await editManifest(storage, (all) => [...all, GONE]);
    unwrap(await save());
    expect(storage.log).toEqual([
      { op: 'readText', path: MANIFEST },
      { op: 'readBytes', path: `${SCHEMAS}/orders.json` },
      { op: 'readBytes', path: contractsPath },
      { op: 'list', path: SCHEMAS },
      { op: 'writeBytes', path: COPY },
      { op: 'writeText', path: contractsPath },
      { op: 'readText', path: MANIFEST },
      { op: 'writeText', path: MANIFEST },
    ]);
  });

  it('project.json is gone: the owner cannot be checked, the remnant is copied', async () => {
    const { storage, schema, contractsPath, bytes, save } = await withRemnant();

    await storage.inner.remove(MANIFEST);
    expect(unwrap(await save()).aside).toBe(COPY);
    expect(await storage.readBytes(COPY)).toEqual(bytes);
    expect(await storage.readText(contractsPath)).toBe(textOf(docOf(schema.id)));
  });

  it.each([
    ['bytes that are not UTF-8', [0xff]],
    ['the character U+FFFD itself', [0xef, 0xbf, 0xbd]],
  ])('the schemaId of the remnant holds %s: the owner is unknown, copied', async (_, bad) => {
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
  ] as const)('the owner is back and %s fails: io, every file as it was', async (_, op) => {
    const { storage, save } = await withRemnant();

    await editManifest(storage, (all) => [...all, GONE]);
    const before = await snapshot(storage);

    storage.failOn(op);
    expect(await save()).toMatchObject({
      ok: false,
      error: { code: 'io' },
      isWritten: false,
      aside: null,
    });
    expect(await snapshot(storage)).toEqual(before);
  });

  it.each([
    ['is still there: the copy is reused and told', false, COPY],
    ['is gone again: the same copy all the same (SSD-804)', true, COPY],
  ])('the repeat after a failed file, the owner %s', async (_, isGoneAgain, aside) => {
    const { storage, schema, contractsPath, bytes, save } = await withRemnant();

    await editManifest(storage, (all) => [...all, GONE]);
    storage.failOn('writeText', { match: contractsPath });
    expect(await save()).toMatchObject({ ok: false, isWritten: false, aside: COPY });
    expect(await storage.readBytes(contractsPath)).toEqual(bytes);

    if (isGoneAgain) {
      await editManifest(storage, (all) => all.slice(0, -1));
    }

    const later = { ...clockAt('2026-12-18T10:20:45.000Z'), reuseAside: COPY };

    expect(unwrap(await save(later)).aside).toBe(aside);
    expect(await copies(storage)).toHaveLength(1);
    expect(await storage.readBytes(COPY)).toEqual(bytes);
    expect(await storage.readText(contractsPath)).toBe(textOf(docOf(schema.id)));
  });

  it('the owner is back with its old file, only its entry in project.json: refused before the copy', async () => {
    const { storage, save } = await withRemnant();

    await editManifest(storage, () => [{ ...GONE, file: 'schemas/orders.json' }]);
    const before = await snapshot(storage);

    expect(await save()).toMatchObject({
      ok: false,
      error: { code: 'contracts_path_conflict' },
      isWritten: false,
      aside: null,
    });
    expect(await snapshot(storage)).toEqual(before);
  });

  it('the owner is back with its old file, both entries: left out, its contracts copied (SSD-796)', async () => {
    const { storage, schema, contractsPath, bytes, save } = await withRemnant();

    await editManifest(storage, (all) => [...all, { ...GONE, file: 'schemas/orders.json' }]);
    expect(unwrap(await save()).aside).toBe(COPY);
    expect(await storage.readBytes(COPY)).toEqual(bytes);
    expect(await storage.readText(contractsPath)).toBe(textOf(docOf(schema.id)));
    expect(await storage.readText(MANIFEST)).not.toContain(GONE.id);
  });

  it('the owner is back and the file became one of a newer version: newer_version, no copy', async () => {
    const { storage, contractsPath, save } = await withRemnant();

    await editManifest(storage, (all) => [...all, GONE]);
    await put(
      storage.inner,
      contractsPath,
      `{"formatVersion":2,"schemaId":"${GONE.id}","edges":{}}`,
    );
    const before = await snapshot(storage);

    expect(await save()).toMatchObject({
      ok: false,
      error: { code: 'newer_version' },
      isWritten: false,
      aside: null,
    });
    expect(await snapshot(storage)).toEqual(before);
  });
});

describe('the contracts of a schema that another writer deleted or moved (SSD-789)', () => {
  const MANIFEST = `${DIR}/project.json`;
  const gone = async () => {
    const made = await setup();

    await onDiskToo(made.storage, withSchemas(made.project, []));

    return { ...made, file: `${SCHEMAS}/orders.json` };
  };

  const writes = (storage: ScriptedStorage) =>
    storage.log.filter((call) => call.op.startsWith('write') || call.op === 'remove');

  type Break = (made: Awaited<ReturnType<typeof gone>>) => Promise<void> | void;
  const rows: [string, Break][] = [
    [
      'schema_not_found',
      async (prepared) => {
        await prepared.storage.remove(prepared.file);
        await prepared.storage.remove(prepared.contractsPath);
      },
    ],
    [
      'schema_mismatch',
      (prepared) => prepared.storage.writeText(prepared.file, '{"id":"sch_third"}'),
    ],
    [
      'newer_version',
      (prepared) =>
        prepared.storage.writeText(
          prepared.file,
          JSON.stringify({ ...prepared.schema, formatVersion: 99 }),
        ),
    ],
    [
      'io',
      (prepared) =>
        prepared.storage.failOn('readBytes', {
          match: (path) => path === prepared.file,
          times: Infinity,
        }),
    ],
  ];

  it.each(rows)('%s: neither a write nor "Start over" writes anything', async (code, apply) => {
    const made = await gone();
    const { storage, project, schema, contractsPath } = made;

    await put(storage, contractsPath, textOf(docOf(schema.id)));
    await apply(made);
    storage.log.length = 0;

    for (const result of [
      await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc: docOf(schema.id), base: { kind: 'ours' } },
      ),
      await setAsideContracts({ adapter: storage, project }, schema.id),
    ]) {
      expect(result).toMatchObject({ ok: false, error: { code }, isWritten: false, aside: null });
    }

    expect(writes(storage)).toEqual([]);
  });

  it('the file is gone and its contracts lie there: they are written, project.json is not (G-26)', async () => {
    const { storage, project, schema, file, contractsPath } = await gone();

    await put(storage, contractsPath, textOf(docOf(schema.id)));
    await storage.remove(file);
    storage.log.length = 0;

    const result = await saveContracts(
      { adapter: storage, project },
      {
        schemaId: schema.id,
        doc: docOf(schema.id),
        base: {
          kind: 'ours',
        },
      },
    );

    expect(result).toMatchObject({ ok: true, isLost: true, value: { aside: null } });
    expect(result.ok && result.value.project).toBe(project);
    expect(writes(storage).map((call) => call.path)).toEqual([contractsPath]);

    // "Start over" has no such exception
    expect(await setAsideContracts({ adapter: storage, project }, schema.id)).toMatchObject({
      ok: false,
      error: { code: 'schema_not_found', isSchemaLost: true },
    });
  });

  it('the file of the schema is there: the write passes and the entry comes back', async () => {
    const { storage, project, schema } = await gone();
    const doc = docOf(schema.id);

    unwrap(
      await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc, base: { kind: 'ours' } },
        clockAt(LATER_DAY),
      ),
    );

    expect(JSON.parse(await storage.readText(MANIFEST)).schemas).toMatchObject([{ id: schema.id }]);
  });

  /**
   * The files and the entry of the schema were moved to `moved.*` elsewhere; `there` lies at the new contracts path.
   */
  const moved = async (there: string | null) => {
    const made = await setup();
    const { storage, project, schema, contractsPath } = made;
    const entry = { ...project.manifest.schemas[0]!, file: 'schemas/moved.json' };
    const other = { id: 'sch_other', file: 'schemas/other.json', name: 'Other' };

    await onDiskToo(storage, withSchemas(project, [entry, other]));
    await put(storage, `${SCHEMAS}/moved.json`, serializeSchema(schema));
    await put(storage, contractsPath, textOf(docOf(schema.id)));
    const target = `${SCHEMAS}/moved.contracts.json`;

    if (there !== null) {
      await put(storage, target, there);
    }

    const base = { kind: 'ours', file: 'schemas/orders.contracts.json' } as const;

    return { ...made, target, base };
  };

  const copies = async (storage: StorageAdapter): Promise<string[]> =>
    (await names(storage)).filter((name) => name.endsWith('.bak.json'));

  it.each([
    ['nothing', null, 0],
    ['its own file', 'own', 0],
    ['a file that is not JSON', '{', 1],
    ['the file of no schema of the project', textOf(docOf('sch_gone')), 1],
  ])('ours moved, %s there: written, %#', async (_, there, count) => {
    const made = await moved(null);
    const { storage, project, schema, target, base } = made;

    if (there !== null) {
      await put(storage, target, there === 'own' ? textOf(docOf(schema.id)) : there);
    }

    const doc = docOf(schema.id, { e_2: [] });

    const saved = unwrap(
      await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc, base },
        clockAt(LATER_DAY),
      ),
    );

    await expect(storage.readText(target)).resolves.toBe(textOf(doc));
    expect(await copies(storage)).toHaveLength(count);
    expect(saved.project.manifest.schemas[0]!.file).toBe('schemas/moved.json');
  });

  it('ours moved onto the contracts of another schema: schema_mismatch, both files as they were', async () => {
    const theirs = textOf(docOf('sch_other'));
    const { storage, project, schema, target, base } = await moved(theirs);

    storage.log.length = 0;

    for (const result of [
      await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc: docOf(schema.id), base },
        clockAt(LATER_DAY),
      ),
      await setAsideContracts({ adapter: storage, project }, schema.id, clockAt(LATER_DAY)),
    ]) {
      expect(result).toMatchObject({
        ok: false,
        error: { code: 'schema_mismatch', path: target, schemaId: 'sch_other' },
        isWritten: false,
        aside: null,
      });
    }

    expect(writes(storage)).toEqual([]);
  });

  it('ours without a file reads nothing at the path the disk names', async () => {
    const { storage, project, schema, target } = await moved(textOf(docOf('sch_other')));

    storage.log.length = 0;

    unwrap(
      await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc: docOf(schema.id), base: { kind: 'ours' } },
      ),
    );

    expect(storage.log.filter((call) => call.path === target).map((call) => call.op)).toEqual([
      'writeText',
    ]);
  });

  it.each(['write', 'start over'])(
    'the path given away between the two reads (%s): the file is removed, written false',
    async (operation) => {
      const { storage, project, schema, contractsPath } = await setup();

      await put(storage, contractsPath, textOf(docOf(schema.id)));
      const read = storage.readText.bind(storage);
      let reads = 0;

      storage.readText = async (path) => {
        const text = await read(path);

        if (path === MANIFEST && ++reads === 1) {
          await storage.inner.writeText(
            MANIFEST,
            JSON.stringify({
              ...project.manifest,
              schemas: [{ id: 'sch_y', file: 'schemas/orders.json', name: 'Y' }],
            }),
          );
        }

        return text;
      };

      const place = { adapter: storage, project };
      const written = {
        schemaId: schema.id,
        doc: docOf(schema.id),
        base: { kind: 'ours' },
      } as const;
      const result =
        operation === 'write'
          ? await saveContracts(place, written)
          : await setAsideContracts(place, schema.id, clockAt(LATER_DAY));

      expect(result).toMatchObject({
        ok: false,
        error: { code: 'contracts_path_conflict', ownerId: 'sch_y' },
        isWritten: false,
      });
      expect((await names(storage)).includes('orders.contracts.json')).toBe(false);
      expect(await copies(storage)).toHaveLength(operation === 'write' ? 0 : 1);
    },
  );
});

interface Hook {
  op: 'readText' | 'writeText';
  path: string;
  calls: number[];
}

interface Moment {
  when: When;
  path: string;
}

describe('the contracts and a project.json that changes by the second read (SSD-789, FR-19)', () => {
  const MANIFEST = `${DIR}/project.json`;
  const MOVED = 'schemas/moved.json';
  const MOVED_CONTRACTS_PATH = `${SCHEMAS}/moved.contracts.json`;
  const ours = { kind: 'ours', file: 'schemas/orders.contracts.json' } as const;

  /** A project with contracts of its schema; `edit` is what a write of this window brings. */
  async function prepare() {
    const fixture = await setup();
    const { storage, schema, contractsPath } = fixture;
    const previous = textOf(docOf(schema.id));

    await put(storage, contractsPath, previous);
    storage.log.length = 0;
    const edit = docOf(schema.id, { e_2: [] });

    return { ...fixture, previous, edit };
  }

  type Made = Awaited<ReturnType<typeof prepare>>;

  function placeInProject({ storage, project }: Made) {
    return { adapter: storage, project };
  }

  function editOf({ schema, edit }: Made) {
    return { schemaId: schema.id, doc: edit, base: ours };
  }

  const entriesOf = async ({ storage }: Made): Promise<Project['manifest']['schemas']> =>
    (JSON.parse(await storage.inner.readText(MANIFEST)) as Project['manifest']).schemas;
  const putEntries = async (
    prepared: Made,
    schemas: Project['manifest']['schemas'],
  ): Promise<void> => {
    await onDiskToo(prepared.storage.inner, withSchemas(prepared.project, schemas));
  };

  const point = async (prepared: Made, file: string): Promise<void> =>
    putEntries(
      prepared,
      (await entriesOf(prepared)).map((entry) =>
        entry.id === prepared.schema.id ? { ...entry, file } : entry,
      ),
    );
  /** The other program moves both files of the schema and corrects its entry. */
  const move = async (prepared: Made): Promise<void> => {
    const { inner } = prepared.storage;

    for (const [from, to] of [
      [`${SCHEMAS}/orders.json`, `${SCHEMAS}/moved.json`],
      [prepared.contractsPath, MOVED_CONTRACTS_PATH],
    ] as const) {
      const isPresent = await inner.exists(from);

      if (!isPresent) {
        continue;
      }

      await inner.writeText(to, await inner.readText(from));
      await inner.remove(from);
    }

    await point(prepared, MOVED);
  };

  /** Runs `act` right before each of the calls number `at` of `op` on `path`. */
  const during = (
    { storage }: Made,
    { op, path, calls }: Hook,
    act: (call: number) => Promise<void>,
  ): void => {
    const real = storage[op].bind(storage) as (path: string, text?: string) => Promise<unknown>;
    let seen = 0;

    storage[op] = (async (called: string, text?: string) => {
      if (called === path && calls.includes(++seen)) {
        await act(seen);
      }

      return real(called, text);
    }) as never;
  };

  const around = (prepared: Made, { when, path }: Moment, act: () => Promise<void>): void => {
    if (when === 'before the write') {
      during(prepared, { op: 'writeText', path, calls: [1] }, act);
    } else {
      during(prepared, { op: 'readText', path: MANIFEST, calls: [2] }, act);
    }
  };

  it.each(WHEN)('a write, the files moved %s: the edit is next to the schema', async (when) => {
    const prepared = await prepare();

    around(prepared, { when, path: prepared.contractsPath }, () => move(prepared));

    const saved = unwrap(
      await saveContracts(placeInProject(prepared), editOf(prepared), clockAt(LATER_DAY)),
    );

    expect(saved.project.manifest.schemas[0]!.file).toBe(MOVED);
    expect((await entriesOf(prepared))[0]!.file).toBe(MOVED);
    await expect(prepared.storage.inner.readText(MOVED_CONTRACTS_PATH)).resolves.toBe(
      textOf(prepared.edit),
    );
    expect(await names(prepared.storage.inner)).toEqual(['moved.contracts.json', 'moved.json']);
    expect(saved.aside).toBeNull();
  });

  it.each(WHEN)('"Start over", the files moved %s: empty, the old ones in a copy', async (when) => {
    const prepared = await prepare();

    around(prepared, { when, path: prepared.contractsPath }, () => move(prepared));

    const done = unwrap(
      await setAsideContracts(
        { adapter: prepared.storage, project: prepared.project },
        prepared.schema.id,
        clockAt(LATER_DAY),
      ),
    );

    expect(done.project.manifest.schemas[0]!.file).toBe(MOVED);
    await expect(prepared.storage.inner.readText(MOVED_CONTRACTS_PATH)).resolves.toBe(
      textOf(done.doc),
    );
    expect(done.doc.edges).toEqual({});
    await expect(prepared.storage.inner.readText(done.aside!)).resolves.toBe(prepared.previous);
    expect(await prepared.storage.inner.exists(prepared.contractsPath)).toBe(false);
  });

  /** The entry of the schema is pointed at `x-3.json`, whose contracts path is the file of another schema. */
  const refused = async (prepared: Made): Promise<void> => {
    const other = { id: 'sch_q', file: 'schemas/x-3.contracts.json', name: 'Q' };

    await putEntries(prepared, [...(await entriesOf(prepared)), other]);
    await point(prepared, 'schemas/x-3.json');
  };

  it('the repeat is refused: its refusal, written false, the files of the schema stay', async () => {
    const laterDayClock = clockAt(LATER_DAY);

    for (const operation of ['write', 'start over']) {
      const prepared = await prepare();

      around(prepared, { when: 'after the write', path: prepared.contractsPath }, () =>
        refused(prepared),
      );

      const result =
        operation === 'write'
          ? await saveContracts(placeInProject(prepared), editOf(prepared), laterDayClock)
          : await setAsideContracts(placeInProject(prepared), prepared.schema.id, laterDayClock);

      expect(result).toMatchObject({
        ok: false,
        error: { code: 'contracts_path_conflict', ownerId: 'sch_q' },
        isWritten: false,
      });
      expect(await prepared.storage.inner.exists(prepared.contractsPath)).toBe(true);
      const { aside } = result as { aside: string | null };

      if (operation === 'write') {
        expect(aside).toBeNull();
      } else {
        await expect(prepared.storage.inner.readText(aside!)).resolves.toBe(prepared.previous);
      }
    }
  });

  it('the file changes again during the repeat: io on project.json, written false, one repeat', async () => {
    const prepared = await prepare();

    for (const call of [2, 4]) {
      await put(
        prepared.storage.inner,
        `${SCHEMAS}/moved-${call}.json`,
        serializeSchema(prepared.schema),
      );
    }

    during(prepared, { op: 'readText', path: MANIFEST, calls: [2, 4] }, (call) =>
      point(prepared, `schemas/moved-${call}.json`),
    );

    const result = await saveContracts(
      placeInProject(prepared),
      editOf(prepared),
      clockAt(LATER_DAY),
    );

    expect(result).toMatchObject({
      ok: false,
      error: { code: 'io', path: MANIFEST },
      isWritten: false,
    });
    expect(await prepared.storage.inner.exists(prepared.contractsPath)).toBe(true);
    expect((await entriesOf(prepared))[0]!.file).toBe('schemas/moved-4.json');
    expect(
      prepared.storage.log.filter((call) => call.op === 'readText' && call.path === MANIFEST),
    ).toHaveLength(4);
  });

  it('a path corrected in case only: the contracts file is not removed', async () => {
    const prepared = await prepare();

    await put(prepared.storage.inner, `${SCHEMAS}/Orders.json`, serializeSchema(prepared.schema));
    around(prepared, { when: 'before the write', path: prepared.contractsPath }, () =>
      point(prepared, 'schemas/Orders.json'),
    );

    unwrap(await saveContracts(placeInProject(prepared), editOf(prepared), clockAt(LATER_DAY)));

    expect((await entriesOf(prepared))[0]!.file).toBe('schemas/Orders.json');
    expect(prepared.storage.log.filter((call) => call.op === 'remove')).toEqual([]);
  });

  /** Another window takes `orders.json` for Y between the two reads; `also` is what else befalls the contracts file. */
  const takeOver = (prepared: Made, also: () => Promise<void> | void): void => {
    around(prepared, { when: 'after the write', path: prepared.contractsPath }, async () => {
      await putEntries(prepared, [{ id: 'sch_y', file: 'schemas/orders.json', name: 'Y' }]);
      await also();
    });
  };

  it.each<[string, (prepared: Made) => Promise<void> | void, boolean]>([
    ['is gone', (prepared) => prepared.storage.inner.remove(prepared.contractsPath), false],
    [
      'goes between its read and its removal',
      (prepared) =>
        prepared.storage.failOn('remove', {
          match: prepared.contractsPath,
          times: 1,
          error: new StorageError('not_found', 'gone', { path: prepared.contractsPath }),
        }),
      false,
    ],
    [
      'cannot be read',
      (prepared) => prepared.storage.failOn('readBytes', { match: prepared.contractsPath }),
      true,
    ],
    [
      'cannot be removed',
      (prepared) => prepared.storage.failOn('remove', { match: prepared.contractsPath }),
      true,
    ],
  ])('the path given away and the contracts file %s: written %#', async (_, also, isWritten) => {
    const prepared = await prepare();

    takeOver(prepared, () => also(prepared));

    const result = await saveContracts(
      placeInProject(prepared),
      editOf(prepared),
      clockAt(LATER_DAY),
    );

    expect(result).toMatchObject({
      ok: false,
      error: { code: 'contracts_path_conflict' },
      isWritten,
    });
  });

  it('"Start over" whose empty file is gone by the cleanup: written false, the old contracts in a copy', async () => {
    const prepared = await prepare();

    takeOver(prepared, () => prepared.storage.inner.remove(prepared.contractsPath));

    const result = await setAsideContracts(
      placeInProject(prepared),
      prepared.schema.id,
      clockAt(LATER_DAY),
    );

    expect(result).toMatchObject({
      ok: false,
      error: { code: 'contracts_path_conflict' },
      isWritten: false,
    });
    const { aside } = result as { aside: string | null };

    await expect(prepared.storage.inner.readText(aside!)).resolves.toBe(prepared.previous);
  });

  it('the contracts path of a lost schema given away between the reads: refused (FR-14)', async () => {
    const prepared = await prepare();

    await putEntries(prepared, []);

    around(prepared, { when: 'after the write', path: prepared.contractsPath }, async () => {
      await putEntries(prepared, [
        { id: 'sch_q', file: 'schemas/orders.contracts.json', name: 'Q' },
      ]);
      await prepared.storage.inner.writeText(prepared.contractsPath, '{"id":"sch_q"}');
    });

    const result = await saveContracts(
      placeInProject(prepared),
      editOf(prepared),
      clockAt(LATER_DAY),
    );

    expect(result).toMatchObject({
      ok: false,
      error: { code: 'contracts_path_conflict' },
      isWritten: false,
    });
    expect((await entriesOf(prepared)).map((entry) => entry.id)).toEqual(['sch_q']);
    await expect(prepared.storage.inner.readText(prepared.contractsPath)).resolves.toBe(
      '{"id":"sch_q"}',
    );
  });

  /** Another window deletes the schema: its entry, then both of its files. */
  const drop = async (prepared: Made): Promise<void> => {
    await putEntries(prepared, []);

    for (const path of [`${SCHEMAS}/orders.json`, prepared.contractsPath]) {
      const isPresent = await prepared.storage.inner.exists(path);

      if (isPresent) {
        await prepared.storage.inner.remove(path);
      }
    }
  };

  it.each(['write', 'start over'])(
    '%s, the schema deleted after the write: schema_not_found, no entry comes back (FR-19)',
    async (operation) => {
      const laterDayClock = clockAt(LATER_DAY);
      const prepared = await prepare();

      around(prepared, { when: 'after the write', path: prepared.contractsPath }, () =>
        drop(prepared),
      );

      const result =
        operation === 'write'
          ? await saveContracts(placeInProject(prepared), editOf(prepared), laterDayClock)
          : await setAsideContracts(placeInProject(prepared), prepared.schema.id, laterDayClock);

      expect(result).toMatchObject({
        ok: false,
        error: { code: 'schema_not_found' },
        isWritten: false,
      });
      expect(await entriesOf(prepared)).toEqual([]);
    },
  );

  it.each(['write', 'start over'])(
    '%s, the entry lost after the write, the schema file there: it comes back, one pass (FR-19)',
    async (operation) => {
      const laterDayClock = clockAt(LATER_DAY);
      const prepared = await prepare();

      around(prepared, { when: 'after the write', path: prepared.contractsPath }, () =>
        putEntries(prepared, []),
      );

      const result =
        operation === 'write'
          ? await saveContracts(placeInProject(prepared), editOf(prepared), laterDayClock)
          : await setAsideContracts(placeInProject(prepared), prepared.schema.id, laterDayClock);

      expect(result).toMatchObject({ ok: true });
      expect((await entriesOf(prepared)).map((entry) => entry.id)).toEqual([prepared.schema.id]);
      expect(
        prepared.storage.log.filter((call) => call.op === 'readText' && call.path === MANIFEST),
      ).toHaveLength(2);
    },
  );

  describe('written after a repeat that was refused (SSD-864)', () => {
    const CONTRACTS_PATH_AGAIN = `${SCHEMAS}/again.contracts.json`;
    const manifestRead = { op: 'readText', path: MANIFEST };

    type Operation = 'write' | 'start over';
    const run = (prepared: Made, operation: Operation) =>
      operation === 'write'
        ? saveContracts(placeInProject(prepared), editOf(prepared), clockAt(LATER_DAY))
        : setAsideContracts(placeInProject(prepared), prepared.schema.id, clockAt(LATER_DAY));
    const sent = (prepared: Made, operation: Operation): string =>
      textOf(
        operation === 'write'
          ? prepared.edit
          : { formatVersion: 1, schemaId: prepared.schema.id, edges: {} },
      );
    /** Right after the contracts are written: before the second read of `project.json`. */
    const meddle = (prepared: Made, act: () => Promise<void> | void): void =>
      during(prepared, { op: 'readText', path: MANIFEST, calls: [2] }, async () => act());
    const movedAndRefused = (prepared: Made): void =>
      meddle(prepared, async () => {
        await move(prepared);
        prepared.storage.failOn('writeText', { match: MOVED_CONTRACTS_PATH });
      });
    const lastCall = (prepared: Made) => prepared.storage.log.at(-1);

    it.each<Operation>(['write', 'start over'])(
      '%s, the files moved and the repeat refused: written, one read more, the last',
      async (operation) => {
        const prepared = await prepare();

        movedAndRefused(prepared);

        const result = await run(prepared, operation);

        expect(result).toMatchObject({ ok: false, isWritten: true, isRepeated: true });
        await expect(prepared.storage.inner.readText(MOVED_CONTRACTS_PATH)).resolves.toBe(
          sent(prepared, operation),
        );
        expect(lastCall(prepared)).toEqual({ op: 'readBytes', path: MOVED_CONTRACTS_PATH });
        const { aside } = result as { aside: string | null };

        if (operation === 'write') {
          expect(aside).toBeNull();
        } else {
          await expect(prepared.storage.inner.readText(aside!)).resolves.toBe(prepared.previous);
        }
      },
    );

    it('project.json cannot be read on the repeat: written, by the name seen before', async () => {
      const prepared = await prepare();

      during(prepared, { op: 'readText', path: MANIFEST, calls: [2, 3] }, async (call) => {
        if (call === 2) {
          await move(prepared);
        } else {
          prepared.storage.failOn('readText', { match: MANIFEST });
        }
      });

      const result = await run(prepared, 'write');

      expect(result).toMatchObject({
        ok: false,
        error: { code: 'manifest_unreadable' },
        isWritten: true,
        isRepeated: true,
      });
      expect(lastCall(prepared)).toEqual({ op: 'readBytes', path: MOVED_CONTRACTS_PATH });
    });

    it('the schema alone moved: not written, the file at the new name is looked at', async () => {
      const prepared = await prepare();

      meddle(prepared, async () => {
        const { inner } = prepared.storage;

        await inner.writeText(
          `${SCHEMAS}/moved.json`,
          await inner.readText(`${SCHEMAS}/orders.json`),
        );
        await inner.remove(`${SCHEMAS}/orders.json`);
        await point(prepared, MOVED);
        prepared.storage.failOn('writeText', { match: MOVED_CONTRACTS_PATH });
      });

      const result = await run(prepared, 'write');

      expect(result).toMatchObject({ ok: false, isWritten: false, isRepeated: true });
      expect(lastCall(prepared)).toEqual({ op: 'readBytes', path: MOVED_CONTRACTS_PATH });
    });

    it('another text at the new name: not written', async () => {
      const prepared = await prepare();

      meddle(prepared, async () => {
        await move(prepared);
        await prepared.storage.inner.writeText(MOVED_CONTRACTS_PATH, prepared.previous);
        prepared.storage.failOn('writeText', { match: MOVED_CONTRACTS_PATH });
      });

      const result = await run(prepared, 'write');

      expect(result).toMatchObject({ ok: false, isWritten: false, isRepeated: true });
      expect(lastCall(prepared)).toEqual({ op: 'readBytes', path: MOVED_CONTRACTS_PATH });
    });

    it('moved twice: written, by the last name', async () => {
      const prepared = await prepare();

      during(prepared, { op: 'readText', path: MANIFEST, calls: [2, 4] }, async (call) => {
        if (call === 2) {
          return move(prepared);
        }

        const { inner } = prepared.storage;

        await inner.writeText(CONTRACTS_PATH_AGAIN, await inner.readText(MOVED_CONTRACTS_PATH));
        await inner.remove(MOVED_CONTRACTS_PATH);
        await point(prepared, 'schemas/again.json');
      });

      const result = await run(prepared, 'write');

      expect(result).toMatchObject({ ok: false, isWritten: true, isRepeated: true });
      expect(lastCall(prepared)).toEqual({ op: 'readBytes', path: CONTRACTS_PATH_AGAIN });
    });

    it('the entry and the schema file gone: written, by the path of the first pass', async () => {
      const prepared = await prepare();

      meddle(prepared, async () => {
        await prepared.storage.inner.remove(`${SCHEMAS}/orders.json`);
        await putEntries(prepared, []);
        prepared.storage.failOn('writeText', { match: prepared.contractsPath });
      });

      const result = await run(prepared, 'write');

      expect(result).toMatchObject({ ok: false, isWritten: true, isRepeated: true });
      expect(lastCall(prepared)).toEqual({ op: 'readBytes', path: prepared.contractsPath });
    });

    it.each<[Operation, boolean]>([
      ['write', true],
      ['start over', false],
    ])('%s, the file at the new name cannot be read: written %s', async (operation, isWritten) => {
      const prepared = await prepare();

      meddle(prepared, async () => {
        await move(prepared);
        prepared.storage.failOn('readBytes', { match: MOVED_CONTRACTS_PATH, times: Infinity });
      });

      const result = await run(prepared, operation);

      expect(result).toMatchObject({ ok: false, isWritten, isRepeated: true });
    });

    it('a name outside schemas/: not written, nothing there is read', async () => {
      const prepared = await prepare();

      meddle(prepared, async () => {
        await prepared.storage.inner.writeText(
          `${ROOT}/outside.contracts.json`,
          sent(prepared, 'write'),
        );
        await point(prepared, '../outside.json');
      });

      const result = await run(prepared, 'write');

      expect(result).toMatchObject({ ok: false, error: { code: 'unsafe_path' }, isWritten: false });
      expect(prepared.storage.log.filter((call) => call.path.includes('outside'))).toEqual([]);
    });

    const plain = (prepared: Made) => [
      manifestRead,
      { op: 'readBytes', path: `${SCHEMAS}/orders.json` },
      { op: 'writeText', path: prepared.contractsPath },
      manifestRead,
      { op: 'writeText', path: MANIFEST },
    ];

    it.each([false, true])(
      'nobody meddles, the write of project.json refused %s: the same five calls',
      async (isRefused) => {
        const prepared = await prepare();

        if (isRefused) {
          prepared.storage.failOn('writeText', { match: MANIFEST });
        }

        const result = await run(prepared, 'write');

        expect(result.ok).toBe(!isRefused);
        expect(prepared.storage.log).toEqual(plain(prepared));
      },
    );
  });
});

describe('the schema file under an entry that is whole (SSD-829)', () => {
  const writes = (storage: ScriptedStorage) =>
    storage.log.filter((call) => call.op.startsWith('write') || call.op === 'remove');

  type Made = Awaited<ReturnType<typeof setup>>;
  const file = `${SCHEMAS}/orders.json`;
  const rows: [string, string, (made: Made) => Promise<void> | void][] = [
    [
      'another schema',
      'schema_mismatch',
      (prepared) => prepared.storage.writeText(file, '{"id":"sch_third"}'),
    ],
    [
      'a newer format',
      'newer_version',
      (prepared) =>
        prepared.storage.writeText(file, JSON.stringify({ ...prepared.schema, formatVersion: 99 })),
    ],
    [
      'a failed read',
      'io',
      (prepared) =>
        prepared.storage.failOn('readBytes', { match: (path) => path === file, times: Infinity }),
    ],
  ];

  it.each(rows)('%s: %s, no copy and nothing written', async (_, code, apply) => {
    for (const manifest of ['whole', 'absent']) {
      const made = await setup();
      const { storage, project, schema, contractsPath } = made;

      await put(storage, contractsPath, textOf(docOf(schema.id)));

      if (manifest === 'absent') {
        await storage.remove(`${DIR}/project.json`);
      }

      await apply(made);
      storage.log.length = 0;

      for (const result of [
        await saveContracts(
          { adapter: storage, project },
          { schemaId: schema.id, doc: docOf(schema.id), base: { kind: 'ours' } },
        ),
        await setAsideContracts({ adapter: storage, project }, schema.id),
      ]) {
        expect(result, manifest).toMatchObject({
          ok: false,
          error: { code },
          isWritten: false,
          aside: null,
        });
      }

      expect(writes(storage), manifest).toEqual([]);
    }
  });

  it('no project.json and no schema file: refused, the schema is to be saved first (SSD-877)', async () => {
    const { storage, project, schema } = await setup();

    await storage.remove(`${DIR}/project.json`);
    await storage.remove(file);
    expect(
      await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc: docOf(schema.id), base: { kind: 'ours' } },
      ),
    ).toMatchObject({
      ok: false,
      isWritten: false,
      error: { code: 'schema_not_found', isSchemaLost: true },
    });
  });

  /** "Start over" told about another file than `project.json` names now; `there` is what lies at the new one. */
  it.each([
    ['nothing', null, 'contracts_path_conflict'],
    ['its own contracts', null, 'contracts_path_conflict'],
    ['the contracts of a live schema', 'sch_live', 'schema_mismatch'],
  ])(
    'the file the user was told about is another now, %s there: refused',
    async (name, owner, code) => {
      const { storage, project, schema, contractsPath } = await setup();
      const moved = `${SCHEMAS}/moved.contracts.json`;

      await storage.writeText(`${SCHEMAS}/moved.json`, await storage.readText(file));

      if (name !== 'nothing') {
        await put(storage, moved, textOf(docOf(owner ?? schema.id)));
      }

      const entry = project.manifest.schemas[0]!;
      const listed = [{ ...entry, file: 'schemas/moved.json' }];

      if (owner) {
        listed.push({ id: owner, file: 'schemas/live.json', name: 'Live' });
      }

      const now = withSchemas(project, listed);

      await onDiskToo(storage, now);
      await put(storage, contractsPath, textOf(docOf(schema.id)));
      storage.log.length = 0;

      const result = await setAsideContracts({ adapter: storage, project: now }, schema.id, {
        file: 'schemas/orders.contracts.json',
      });

      expect(result).toMatchObject({ ok: false, error: { code }, isWritten: false, aside: null });
      expect(writes(storage)).toEqual([]);
    },
  );
});

describe('contracts of another schema are not replaced without a copy (SSD-804)', () => {
  const COPY = `${SCHEMAS}/orders.contracts.${STAMP}.bak.json`;
  /** A BOM, CRLF line ends and a key the app does not know. */
  const FOREIGN = new TextEncoder().encode(
    '\uFEFF{\r\n"formatVersion":1,\r\n"schemaId":"sch_gone",\r\n"edges":{},\r\n"mine":1\r\n}\r\n',
  );

  it('the bytes go to one copy; the next write reads nothing and copies nothing', async () => {
    const { storage, project, schema, contractsPath } = await setup();

    await storage.writeBytes(contractsPath, FOREIGN);
    const base = unwrap(await loadContracts({ adapter: storage, project }, schema.id));

    if (base.kind !== 'leftover') {
      throw new Error(`expected a leftover, got ${base.kind}`);
    }

    storage.log.length = 0;
    const doc = docOf(schema.id);
    const first = unwrap(
      await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc, base },
        clockAt(LATER_DAY),
      ),
    );

    expect(first.aside).toBe(COPY);
    expect(storage.log).toHaveLength(8);
    expect(
      storage.log.filter((call) => call.op === 'list' || call.op === 'writeBytes'),
    ).toHaveLength(2);
    expect(await storage.readBytes(COPY)).toEqual(FOREIGN);

    storage.log.length = 0;
    const second = docOf(schema.id, { e_2: [] });
    const own = { kind: 'ours', file: 'schemas/orders.contracts.json' } as const;
    const again = unwrap(
      await saveContracts(
        { adapter: storage, project: first.project },
        { schemaId: schema.id, doc: second, base: own },
        clockAt(LATER_DAY),
      ),
    );

    expect(again.aside).toBeNull();
    expect(storage.log).toHaveLength(5);
    expect((await names(storage)).filter((name) => name.endsWith('.bak.json'))).toHaveLength(1);
    expect(await storage.readBytes(COPY)).toEqual(FOREIGN);
  });
});

describe('the contracts of edges the session never had (SSD-893)', () => {
  const known = new Set(['e_1']);
  const lost = { gone: [{ id: 'c_9', form: 'generic', operation: 'op' }] };
  const unsure = { kind: 'unsure' } as const;

  const createWorld = async (extra: Record<string, unknown[]> = lost) => {
    const fixture = await setup();
    const there = textOf(docOf(fixture.schema.id, extra));

    await put(fixture.storage, fixture.contractsPath, there);
    fixture.storage.log.length = 0;
    const found: [string, boolean][] = [];
    const save = (
      base: Parameters<typeof saveContracts>[1]['base'],
      doc = docOf(fixture.schema.id),
      options: Parameters<typeof saveContracts>[2] = {},
    ) =>
      saveContracts(
        { adapter: fixture.storage, project: fixture.project },
        { schemaId: fixture.schema.id, doc, base },
        {
          known,
          onFile: (text, isDropped) => found.push([text, isDropped]),
          ...clockAt(LATER_DAY),
          ...options,
        },
      );
    const copies = async () =>
      (await names(fixture.storage)).filter((name) => name.endsWith('.bak.json'));

    return { ...fixture, there, found, save, copies };
  };

  it('a file that holds them is copied byte for byte, then written; the answer says why', async () => {
    const world = await createWorld();
    const value = unwrap(await world.save(unsure));
    const copy = `${SCHEMAS}/orders.contracts.${STAMP}.bak.json`;

    expect(value).toMatchObject({ aside: copy, hasDropped: true });
    expect(await world.storage.readText(copy)).toBe(world.there);
    const written = textOf(docOf(world.schema.id));

    expect(await world.storage.readText(world.contractsPath)).toBe(written);
    expect(world.found).toEqual([
      [world.there, true],
      [written, false],
    ]);
  });

  it('an empty list of an unknown edge is nothing to lose: no copy', async () => {
    const world = await createWorld({ gone: [] });
    const value = unwrap(await world.save(unsure));

    expect(value.aside).toBeNull();
    expect(value).not.toHaveProperty('hasDropped');
    expect(await world.copies()).toEqual([]);
  });

  it('the very text the window saw is not parsed again: what it said then is what holds', async () => {
    const world = await createWorld();
    const clean = unwrap(
      await world.save({ kind: 'unsure', seen: { text: world.there, hasDropped: false } }),
    );

    expect(clean.aside).toBeNull();
    expect(await world.copies()).toEqual([]);
    await put(world.storage, world.contractsPath, world.there);
    const again = unwrap(
      await world.save({ kind: 'unsure', seen: { text: world.there, hasDropped: true } }),
    );

    expect(again).toMatchObject({ hasDropped: true });
    expect(await world.copies()).toHaveLength(1);
  });

  it('another text than the one seen is parsed and judged', async () => {
    const world = await createWorld();
    const value = unwrap(
      await world.save({ kind: 'unsure', seen: { text: 'other', hasDropped: false } }),
    );

    expect(value).toMatchObject({ hasDropped: true });
    expect(await world.copies()).toHaveLength(1);
  });

  it('a text of the same length that differs far from its start is another text', async () => {
    const big = { gone: [{ id: 'c_9', form: 'generic', operation: 'x'.repeat(3 << 20) }] };
    const world = await createWorld(big);
    const near = `${world.there.slice(0, -2)} ${world.there.slice(-1)}`;

    expect(near).toHaveLength(world.there.length);
    const value = unwrap(
      await world.save({ kind: 'unsure', seen: { text: near, hasDropped: false } }),
    );

    expect(value).toMatchObject({ hasDropped: true });
  });

  it('a copy that fails leaves the file as it was and writes nothing', async () => {
    const world = await createWorld();

    world.storage.failOn('writeBytes', { match: (path) => path.endsWith('.bak.json') });
    const result = await world.save(unsure);

    expect(result).toMatchObject({ ok: false, isWritten: false, aside: null });
    expect(await world.storage.readText(world.contractsPath)).toBe(world.there);
  });

  it('a write that fails after the copy says why the copy was made', async () => {
    const world = await createWorld();

    world.storage.failOn('writeText', { match: (path) => path === world.contractsPath });
    const result = await world.save(unsure);

    expect(result).toMatchObject({ ok: false, isWritten: false, hasDropped: true });
    expect(result.ok ? null : result.aside).not.toBeNull();
  });

  it('a file that is left as it lay still tells what it holds, with no copy', async () => {
    const world = await createWorld();
    const value = unwrap(await world.save({ kind: 'unsure', shouldKeep: true }));

    expect(value.aside).toBeNull();
    expect(value).not.toHaveProperty('hasDropped');
    expect(world.found).toEqual([[world.there, true]]);
    expect(await world.storage.readText(world.contractsPath)).toBe(world.there);
  });

  it('base `ours` of the same file reads nothing: nothing changes for a window that saw none', async () => {
    const world = await createWorld({});

    unwrap(await world.save({ kind: 'ours' }));
    expect(
      world.storage.log.filter((call) => call.path === world.contractsPath).map((call) => call.op),
    ).toEqual(['writeText']);
  });

  it('a file that appeared over `absent` and holds them is copied for that reason', async () => {
    const world = await createWorld();

    expect(unwrap(await world.save({ kind: 'absent' }))).toMatchObject({ hasDropped: true });
  });

  it('a schema whose file is gone: its own contracts are read and copied first (G-15)', async () => {
    const world = await createWorld();

    await world.storage.remove(`${SCHEMAS}/orders.json`);
    const value = unwrap(await world.save({ kind: 'ours' }));

    expect(value).toMatchObject({ hasDropped: true });
    expect(await world.copies()).toHaveLength(1);
  });

  it('"Start over" remembers what the file held and gives no reason for the copy (SSD-968)', async () => {
    const world = await createWorld();
    const found: [string, boolean][] = [];
    const value = unwrap(
      await setAsideContracts({ adapter: world.storage, project: world.project }, world.schema.id, {
        known,
        onFile: (text, isDropped) => found.push([text, isDropped]),
        ...clockAt(LATER_DAY),
      }),
    );

    expect(value.hasDropped).toBeUndefined();
    expect(value.other).toBeUndefined();
    expect(found).toEqual([[world.there, true]]);
  });

  it('loadContracts gives the text of the file only when asked', async () => {
    const world = await createWorld();
    const plain = unwrap(
      await loadContracts({ adapter: world.storage, project: world.project }, world.schema.id),
    );

    expect(plain).not.toHaveProperty('text');
    const full = unwrap(
      await loadContracts({ adapter: world.storage, project: world.project }, world.schema.id, {
        shouldIncludeText: true,
      }),
    );

    expect(full).toMatchObject({ kind: 'ours', text: world.there });
  });
});
