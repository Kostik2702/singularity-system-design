// Independent cases for contracts files: expected names are computed by hand, never taken from the code under test.
import { afterEach, describe, expect, it } from 'vitest';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import {
  createProject,
  createSchema,
  deleteSchema,
  loadContracts,
  openProject,
  saveContracts,
  saveSchema,
  setAsideContracts,
} from '@/storage/projects';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { createBackend, type Backend } from '@tests/storage/support';
import { FIRST_DAY, LATER_DAY, clockAt } from '@/storage/testing/clock';
import { unwrap } from '@/storage/testing/results';
import { readBase } from '@/storage/testing/contracts-base';
import { expectNameKeepsAtDelete, expectNameKeepsAtOpen } from './held-by-name';
import { writeSchemaFile } from './folder-world';
import { createProjectWithFiles } from './support';
import { listNames } from './list-names';

// Hand-computed from the time of the test clock: <YYYYMMDDTHHmmssZ>, UTC, no colons
const STAMP = '20261218T102030Z';

function error(result: { ok: boolean; error?: { code: string } } & object): {
  code: string;
  path?: string;
  ownerName?: string;
} {
  if ((result as { ok: boolean }).ok) {
    throw new Error(`expected error, got ${JSON.stringify(result)}`);
  }

  return (result as unknown as { error: { code: string; path?: string; ownerName?: string } })
    .error;
}

function contractsText(schemaId: string, extra = '') {
  return `{\n  "formatVersion": 1,\n  "schemaId": ${JSON.stringify(schemaId)},\n  "edges": {\n    "e_1": [\n      {\n        "id": "c_1",\n        "form": "http",\n        "method": "GET",\n        "path": "/x${extra}"\n      }\n    ]\n  }\n}\n`;
}

interface World {
  backend: Backend;
  adapter: StorageAdapter;
  dir: string;
  schemas: string;
}

const worlds: Backend[] = [];

afterEach(async () => {
  for (const backend of worlds.splice(0)) {
    await backend.cleanup();
  }
});

async function createWorld(
  kind: 'memory' | 'disk',
  wrap?: (storage: StorageAdapter) => StorageAdapter,
): Promise<World> {
  const backend = await createBackend(kind, wrap);

  worlds.push(backend);
  const project = unwrap(
    await createProject(backend.adapter, { root: backend.root, name: 'Proj' }, clockAt(FIRST_DAY)),
  );

  return {
    backend,
    adapter: backend.adapter,
    dir: project.dir,
    schemas: backend.adapter.join(project.dir, 'schemas'),
  };
}

for (const kind of ['memory', 'disk'] as const) {
  describe(`[${kind}] openProject leaves every contracts file`, () => {
    it('the contracts of a schema that is not in the project (no entry, no X.json) stay whole, those of a live schema too', async () => {
      const world = await createWorld(kind);
      const project = await createProjectWithFiles(world, ['schemas/live.json']);

      await writeSchemaFile(world, 'gone.contracts.json', contractsText('sch_gone'));
      await writeSchemaFile(
        world,
        'live.contracts.json',
        contractsText(project.manifest.schemas[0]!.id),
      );
      unwrap(await openProject(world.adapter, world.dir));
      expect(await listNames(world)).toEqual([
        'gone.contracts.json',
        'live.contracts.json',
        'live.json',
      ]);
      expect(
        await world.adapter.readText(world.adapter.join(world.schemas, 'gone.contracts.json')),
      ).toBe(contractsText('sch_gone'));
      await expectNameKeepsAtOpen(
        world.adapter,
        world.dir,
        world.adapter.join(world.schemas, 'live.contracts.json'),
      );
    });

    it('only the exact suffix:.bak.json copies and look-alikes stay', async () => {
      const world = await createWorld(kind);

      await createProjectWithFiles(world, []);
      const keep = [
        `x.contracts.${STAMP}.bak.json`,
        `x.contracts.${STAMP}-2.bak.json`,
        'x.contracts.json.bak',
        'x.contracts.jsonx',
        'x.contract.json',
      ];

      for (const name of keep) {
        await writeSchemaFile(world, name, 'k');
      }

      unwrap(await openProject(world.adapter, world.dir));
      expect(await listNames(world)).toEqual([...keep].sort());
    });

    it('a file an entry points at stays, also in another case', async () => {
      const world = await createWorld(kind);

      await createProjectWithFiles(
        world,
        ['schemas/foo.contracts.json', 'schemas/BAR.Contracts.json'],
        [true, false],
      );
      await writeSchemaFile(world, 'bar.contracts.json', contractsText('sch_x'));
      unwrap(await openProject(world.adapter, world.dir));
      expect(await listNames(world)).toEqual(['bar.contracts.json', 'foo.contracts.json']);
    });

    it('contractsFileOf of an entry: entry "schemas/foo" (no ".json") and "schemas/Baz" keep their contracts', async () => {
      const world = await createWorld(kind);

      await createProjectWithFiles(world, ['schemas/foo', 'schemas/Baz']);
      await writeSchemaFile(world, 'foo.contracts.json', contractsText('sch_foo'));
      await writeSchemaFile(world, 'baz.contracts.json', contractsText('sch_baz'));
      unwrap(await openProject(world.adapter, world.dir));
      expect(await listNames(world)).toEqual([
        'Baz',
        'baz.contracts.json',
        'foo',
        'foo.contracts.json',
      ]);
    });

    it('an entry points at X.json whose file is missing: the contracts file stays', async () => {
      const world = await createWorld(kind);

      await createProjectWithFiles(world, ['schemas/lost.json'], [false]);
      await writeSchemaFile(world, 'lost.contracts.json', contractsText('sch_lost'));
      unwrap(await openProject(world.adapter, world.dir));
      expect(await listNames(world)).toEqual(['lost.contracts.json']);
    });

    it('X.json on disk without an entry: both stay', async () => {
      const world = await createWorld(kind);

      await createProjectWithFiles(world, []);
      await writeSchemaFile(world, 'stray.json', '{}');
      await writeSchemaFile(world, 'stray.contracts.json', contractsText('sch_stray'));
      unwrap(await openProject(world.adapter, world.dir));
      expect(await listNames(world)).toEqual(['stray.contracts.json', 'stray.json']);
    });

    it('entry "schemas/Foo.json" keeps "foo.contracts.json"; "QUX.JSON" without entry keeps "qux.contracts.json"', async () => {
      const world = await createWorld(kind);

      await createProjectWithFiles(world, ['schemas/Foo.json'], [false]);
      await writeSchemaFile(world, 'foo.contracts.json', contractsText('sch_foo'));
      await writeSchemaFile(world, 'QUX.JSON', '{}');
      await writeSchemaFile(world, 'qux.contracts.json', contractsText('sch_q'));
      unwrap(await openProject(world.adapter, world.dir));
      expect(await listNames(world)).toEqual([
        'QUX.JSON',
        'foo.contracts.json',
        'qux.contracts.json',
      ]);
    });

    it('prototype names: nothing is removed, no throw', async () => {
      const world = await createWorld(kind);

      await createProjectWithFiles(world, ['schemas/constructor.json']);
      await writeSchemaFile(world, 'constructor.contracts.json', contractsText('sch_c'));
      await writeSchemaFile(world, '__proto__.contracts.json', contractsText('sch_p'));
      await writeSchemaFile(world, 'toString.contracts.json', contractsText('sch_t'));
      unwrap(await openProject(world.adapter, world.dir));
      expect(await listNames(world)).toEqual([
        '__proto__.contracts.json',
        'constructor.contracts.json',
        'constructor.json',
        'toString.contracts.json',
      ]);
    });

    it('nested: contracts of a live nested schema stay; those of a deleted nested schema are not touched by the top-level rule', async () => {
      const world = await createWorld(kind);

      await createProjectWithFiles(world, ['schemas/sub/foo.json']);
      await world.adapter.writeText(
        world.adapter.join(world.schemas, 'sub', 'foo.contracts.json'),
        contractsText('sch_f'),
      );
      await world.adapter.writeText(
        world.adapter.join(world.schemas, 'sub', 'bar.contracts.json'),
        contractsText('sch_b'),
      );
      unwrap(await openProject(world.adapter, world.dir));
      expect(await listNames(world, world.adapter.join(world.schemas, 'sub'))).toEqual([
        'bar.contracts.json',
        'foo.contracts.json',
        'foo.json',
      ]);
    });

    it('a temp file of a contracts write is removed on open', async () => {
      const world = await createWorld(kind);

      await createProjectWithFiles(world, ['schemas/a.json']);
      await writeSchemaFile(world, '.a.contracts.json.abc123.tmp', 'partial');
      unwrap(await openProject(world.adapter, world.dir));
      expect(await listNames(world)).toEqual(['a.json']);
    });
  });

  describe(`[${kind}] deleteSchema and the contracts file`, () => {
    it('removes the schema file and its contracts; other files stay', async () => {
      const world = await createWorld(kind);
      const project = await createProjectWithFiles(world, ['schemas/a.json', 'schemas/b.json']);

      await writeSchemaFile(
        world,
        'a.contracts.json',
        contractsText(project.manifest.schemas[0]!.id),
      );
      await writeSchemaFile(
        world,
        'b.contracts.json',
        contractsText(project.manifest.schemas[1]!.id),
      );
      await writeSchemaFile(world, `a.contracts.${STAMP}.bak.json`, 'copy');
      unwrap(
        await deleteSchema(
          { adapter: world.adapter, project },
          project.manifest.schemas[0]!.id,
          clockAt(LATER_DAY),
        ),
      );
      expect(await listNames(world)).toEqual([
        `a.contracts.${STAMP}.bak.json`,
        'b.contracts.json',
        'b.json',
      ]);
    });

    it('deleting schema "a" never removes "a.contracts.json" that is the file of schema "c"', async () => {
      const world = await createWorld(kind);
      const project = await createProjectWithFiles(world, [
        'schemas/a.json',
        'schemas/a.contracts.json',
      ]);
      const file = world.adapter.join(world.schemas, 'a.contracts.json');

      await expectNameKeepsAtDelete(world.adapter, project, {
        schemaId: project.manifest.schemas[0]!.id,
        file,
      });
      unwrap(
        await deleteSchema(
          { adapter: world.adapter, project },
          project.manifest.schemas[0]!.id,
          clockAt(LATER_DAY),
        ),
      );
      expect(await listNames(world)).toEqual(['a.contracts.json']);
    });
  });
}

describe('deleteSchema: a failed removal of the contracts does not fail the delete; the file stays for good', () => {
  it('memory, ScriptedStorage fails remove of *.contracts.json', async () => {
    const inner = new MemoryStorage();
    const storage = new ScriptedStorage(inner);

    await inner.mkdir('/w');
    let project = unwrap(
      await createProject(storage, { root: '/w', name: 'P' }, clockAt(FIRST_DAY)),
    );

    project = unwrap(
      await createSchema({ adapter: storage, project }, 'A', clockAt(FIRST_DAY)),
    ).project;
    const id = project.manifest.schemas[0]!.id;

    await inner.writeText('/w/p/schemas/a.contracts.json', contractsText(id));
    storage.failOn('remove', { match: (target: string) => target.endsWith('.contracts.json') });
    const result = await deleteSchema({ adapter: storage, project }, id, clockAt(LATER_DAY));

    expect(result.ok).toBe(true);
    expect((await inner.list('/w/p/schemas')).map((entry) => entry.name)).toEqual([
      'a.contracts.json',
    ]);
    const projectManifest = JSON.parse(await inner.readText('/w/p/project.json'));

    expect(projectManifest.schemas).toEqual([]);
    unwrap(await openProject(inner, '/w/p'));
    expect((await inner.list('/w/p/schemas')).map((entry) => entry.name)).toEqual([
      'a.contracts.json',
    ]);
    expect(await inner.readText('/w/p/schemas/a.contracts.json')).toBe(contractsText(id));
  });
});

describe('createSchema does not hand out a name taken by a contracts file or an entry', () => {
  it('a contracts file on disk (written after open) blocks "untitled"-like name; case-insensitive', async () => {
    const world = await createWorld('memory');
    let project = await createProjectWithFiles(world, []);

    await writeSchemaFile(world, 'orders.contracts.json', contractsText('sch_x'));
    await writeSchemaFile(world, 'Billing.Contracts.JSON', contractsText('sch_y'));
    project = unwrap(
      await createSchema({ adapter: world.adapter, project }, 'Orders', clockAt(LATER_DAY)),
    ).project;
    project = unwrap(
      await createSchema({ adapter: world.adapter, project }, 'Billing', clockAt(LATER_DAY)),
    ).project;
    expect(project.manifest.schemas.map((entry) => entry.file)).toEqual([
      'schemas/orders-2.json',
      'schemas/billing-2.json',
    ]);
  });

  it('an entry pointing at schemas/orders.contracts.json blocks "orders"', async () => {
    const world = await createWorld('memory');
    let project = await createProjectWithFiles(world, ['schemas/orders.contracts.json']);

    project = unwrap(
      await createSchema({ adapter: world.adapter, project }, 'Orders', clockAt(LATER_DAY)),
    ).project;
    expect(project.manifest.schemas[1]!.file).toBe('schemas/orders-2.json');
  });

  it('creating and saving a schema writes no contracts file', async () => {
    const world = await createWorld('memory');
    let project = await createProjectWithFiles(world, []);
    const created = unwrap(
      await createSchema({ adapter: world.adapter, project }, 'Orders', clockAt(LATER_DAY)),
    );

    project = created.project;
    unwrap(
      await saveSchema({ adapter: world.adapter, project }, created.schema, clockAt(LATER_DAY)),
    );
    expect(await listNames(world)).toEqual(['orders.json']);
  });
});

describe('loadContracts outcomes and file untouched', () => {
  async function one() {
    const world = await createWorld('memory');
    const project = await createProjectWithFiles(world, ['schemas/a.json', 'schemas/b.json']);

    return {
      world,
      project,
      idA: project.manifest.schemas[0]!.id,
      idB: project.manifest.schemas[1]!.id,
      contractsPathA: world.adapter.join(world.schemas, 'a.contracts.json'),
    };
  }

  it('ours / absent / leftover / foreign', async () => {
    const { world, project, idA, idB, contractsPathA } = await one();

    expect(unwrap(await loadContracts({ adapter: world.adapter, project }, idA))).toEqual({
      kind: 'absent',
    });
    await world.adapter.writeText(contractsPathA, contractsText(idA));
    const loaded = unwrap(await loadContracts({ adapter: world.adapter, project }, idA));

    expect(loaded.kind).toBe('ours');
    await world.adapter.writeText(contractsPathA, contractsText('sch_gone'));
    expect(unwrap(await loadContracts({ adapter: world.adapter, project }, idA))).toEqual({
      kind: 'leftover',
      ownerId: 'sch_gone',
    });
    await world.adapter.writeText(contractsPathA, contractsText(idB));
    expect(unwrap(await loadContracts({ adapter: world.adapter, project }, idA))).toEqual({
      kind: 'foreign',
      ownerId: idB,
    });
  });

  const corrupt: Array<[string, string]> = [
    ['not json', '{не json'],
    ['wrong shape (edges array)', '{"formatVersion":1,"schemaId":"X","edges":[]}'],
    ['__proto__ top', '{"formatVersion":1,"schemaId":"X","edges":{},"__proto__":{"a":1}}'],
    ['__proto__ as edge id', '{"formatVersion":1,"schemaId":"X","edges":{"__proto__":[]}}'],
    [
      'file of another kind (a schema file)',
      '{"formatVersion":1,"id":"X","name":"n","nodes":[],"edges":[]}',
    ],
    ['formatVersion "1" string', '{"formatVersion":"1","schemaId":"X","edges":{}}'],
    ['formatVersion 0', '{"formatVersion":0,"schemaId":"X","edges":{}}'],
  ];

  for (const [label, text] of corrupt) {
    it(`corrupt: ${label} → corrupt with the path; bytes unchanged`, async () => {
      const { world, project, idA, contractsPathA } = await one();
      const content = text.replace(/"X"/g, JSON.stringify(idA));

      await world.adapter.writeText(contractsPathA, content);
      const failure = error(await loadContracts({ adapter: world.adapter, project }, idA));

      expect(failure.code).toBe('corrupt');
      expect(failure.path).toBe(contractsPathA);
      expect(await world.adapter.readText(contractsPathA)).toBe(content);
    });
  }

  it('newer_version at 2; boundary: 1 is ours', async () => {
    const { world, project, idA, contractsPathA } = await one();

    await world.adapter.writeText(
      contractsPathA,
      `{"formatVersion":2,"schemaId":${JSON.stringify(idA)},"edges":{}}`,
    );
    expect(error(await loadContracts({ adapter: world.adapter, project }, idA)).code).toBe(
      'newer_version',
    );
    await world.adapter.writeText(
      contractsPathA,
      `{"formatVersion":1,"schemaId":${JSON.stringify(idA)},"edges":{}}`,
    );
    expect(unwrap(await loadContracts({ adapter: world.adapter, project }, idA)).kind).toBe('ours');
  });

  it('conflict (case variant entry) → contracts_path_conflict with ownerName, no read at all', async () => {
    const firstDayClock = clockAt(FIRST_DAY);
    const laterDayClock = clockAt(LATER_DAY);
    const inner = new MemoryStorage();
    const storage = new ScriptedStorage(inner);

    await inner.mkdir('/w');
    let project = unwrap(await createProject(storage, { root: '/w', name: 'P' }, firstDayClock));

    project = unwrap(await createSchema({ adapter: storage, project }, 'A', firstDayClock)).project;
    unwrap(await createSchema({ adapter: storage, project }, 'Holder', firstDayClock));
    const manifest = JSON.parse(await inner.readText('/w/p/project.json'));

    manifest.schemas[1].file = 'schemas/A.Contracts.JSON';
    await inner.writeText('/w/p/schemas/A.Contracts.JSON', '{}');
    await inner.writeText('/w/p/project.json', JSON.stringify(manifest));
    project = unwrap(await openProject(storage, '/w/p'));
    storage.log.length = 0;
    const id = project.manifest.schemas[0]!.id;
    const loadFailure = error(await loadContracts({ adapter: storage, project }, id));
    const saveFailure = error(
      await saveContracts(
        { adapter: storage, project },
        {
          schemaId: id,
          doc: { formatVersion: 1, schemaId: id, edges: {} },
          base: { kind: 'absent' },
        },
        laterDayClock,
      ),
    );
    const asideFailure = error(
      await setAsideContracts({ adapter: storage, project }, id, laterDayClock),
    );

    for (const failure of [loadFailure, saveFailure, asideFailure]) {
      expect(failure.code).toBe('contracts_path_conflict');
      expect(failure.ownerName).toBe('Holder');
    }

    const touchedContracts = storage.log.filter((call) =>
      JSON.stringify(call).toLowerCase().includes('contracts'),
    );

    expect(touchedContracts).toEqual([]);
    expect(await inner.readText('/w/p/schemas/A.Contracts.JSON')).toBe('{}');
  });
});

describe('saveContracts base and copy', () => {
  async function one() {
    const inner = new MemoryStorage();
    const storage = new ScriptedStorage(inner);

    await inner.mkdir('/w');
    let project = unwrap(
      await createProject(storage, { root: '/w', name: 'P' }, clockAt(FIRST_DAY)),
    );

    project = unwrap(
      await createSchema({ adapter: storage, project }, 'A', clockAt(FIRST_DAY)),
    ).project;
    project = unwrap(
      await createSchema({ adapter: storage, project }, 'B', clockAt(FIRST_DAY)),
    ).project;

    return {
      inner,
      storage,
      project,
      idA: project.manifest.schemas[0]!.id,
      idB: project.manifest.schemas[1]!.id,
      contractsPathA: '/w/p/schemas/a.contracts.json',
    };
  }

  const doc = (id: string) => ({
    formatVersion: 1 as const,
    schemaId: id,
    edges: { e_9: [{ id: 'c_9', form: 'generic' }] },
  });

  it('absent base, file appeared -> copy with old text, aside = copy path, contracts written, updatedAt', async () => {
    const { inner, storage, project, idA, contractsPathA } = await one();
    const old = contractsText(idA, '-appeared');

    await inner.writeText(contractsPathA, old);
    const written = unwrap(
      await saveContracts(
        { adapter: storage, project },
        { schemaId: idA, doc: doc(idA), base: { kind: 'absent' } },
        clockAt(LATER_DAY),
      ),
    );
    const copy = `/w/p/schemas/a.contracts.${STAMP}.bak.json`;

    expect(written.aside).toBe(copy);
    expect(await inner.readText(copy)).toBe(old);
    expect(await inner.readText(contractsPathA)).toContain('"c_9"');
    const manifest = JSON.parse(await inner.readText('/w/p/project.json'));

    expect(manifest.updatedAt).toBe(LATER_DAY);
    expect(manifest.schemas[0].updatedAt).toBe(LATER_DAY);
    expect(manifest.schemas[1].updatedAt).not.toBe(LATER_DAY);
  });

  it('absent base and still absent -> no copy, aside null', async () => {
    const { inner, storage, project, idA } = await one();
    const written = unwrap(
      await saveContracts(
        { adapter: storage, project },
        { schemaId: idA, doc: doc(idA), base: { kind: 'absent' } },
        clockAt(LATER_DAY),
      ),
    );

    expect(written.aside).toBeNull();
    expect((await inner.list('/w/p/schemas')).map((entry) => entry.name).sort()).toEqual([
      'a.contracts.json',
      'a.json',
      'b.json',
    ]);
  });

  it('leftover base: the same leftover on disk -> copy; changed owner -> copy too', async () => {
    const { inner, storage, project, idA, idB, contractsPathA } = await one();

    await inner.writeText(contractsPathA, contractsText('sch_gone'));
    const firstSave = unwrap(
      await saveContracts(
        { adapter: storage, project },
        { schemaId: idA, doc: doc(idA), base: { kind: 'leftover', ownerId: 'sch_gone' } },
        clockAt(LATER_DAY),
      ),
    );

    expect(firstSave.aside).toBe(`/w/p/schemas/a.contracts.${STAMP}.bak.json`);
    expect(await inner.readText(firstSave.aside!)).toBe(contractsText('sch_gone'));
    await inner.writeText(contractsPathA, contractsText(idB));
    const secondSave = unwrap(
      await saveContracts(
        { adapter: storage, project },
        { schemaId: idA, doc: doc(idA), base: { kind: 'leftover', ownerId: 'sch_gone' } },
        clockAt(LATER_DAY),
      ),
    );

    expect(secondSave.aside).toBe(`/w/p/schemas/a.contracts.${STAMP}-2.bak.json`);
    expect(await inner.readText(secondSave.aside!)).toBe(contractsText(idB));
    expect(await inner.readText(firstSave.aside!)).toBe(contractsText('sch_gone'));
  });

  it('absent base, a corrupt file appeared -> copy keeps its bytes before the contracts are written', async () => {
    const { inner, storage, project, idA, contractsPathA } = await one();

    await inner.writeText(contractsPathA, '{не json');
    const written = unwrap(
      await saveContracts(
        { adapter: storage, project },
        { schemaId: idA, doc: doc(idA), base: { kind: 'absent' } },
        clockAt(LATER_DAY),
      ),
    );

    expect(await inner.readText(written.aside!)).toBe('{не json');
  });

  it('copy write fails -> error, the contracts and project.json unchanged', async () => {
    const { inner, storage, project, idA, contractsPathA } = await one();

    await inner.writeText(contractsPathA, contractsText(idA, '-x'));
    const projectJson = await inner.readText('/w/p/project.json');

    storage.failOn('writeText', { match: (target: string) => target.endsWith('.bak.json') });
    // The copy is written as bytes, so either write of the copy has to fail
    storage.failOn('writeBytes', { match: (target: string) => target.endsWith('.bak.json') });
    const result = await saveContracts(
      { adapter: storage, project },
      { schemaId: idA, doc: doc(idA), base: { kind: 'absent' } },
      clockAt(LATER_DAY),
    );

    expect(result.ok).toBe(false);
    expect(await inner.readText(contractsPathA)).toBe(contractsText(idA, '-x'));
    expect(await inner.readText('/w/p/project.json')).toBe(projectJson);
    expect((await inner.list('/w/p/schemas')).map((entry) => entry.name).sort()).toEqual([
      'a.contracts.json',
      'a.json',
      'b.json',
    ]);
  });

  it('contracts write fails -> error, project.json unchanged', async () => {
    const { inner, storage, project, idA } = await one();
    const projectJson = await inner.readText('/w/p/project.json');
    const base = await readBase(inner, project, idA);

    storage.failOn('writeText', { match: (target: string) => target.endsWith('a.contracts.json') });
    const result = await saveContracts(
      { adapter: storage, project },
      { schemaId: idA, doc: doc(idA), base },
      clockAt(LATER_DAY),
    );

    expect(result.ok).toBe(false);
    expect(await inner.readText('/w/p/project.json')).toBe(projectJson);
  });

  it('copy name collision → -2 (also against a case variant)', async () => {
    const { inner, storage, project, idA, contractsPathA } = await one();

    await inner.writeText(`/w/p/schemas/A.CONTRACTS.${STAMP}.BAK.JSON`, 'x');
    await inner.writeText(contractsPathA, contractsText(idA));
    const written = unwrap(
      await saveContracts(
        { adapter: storage, project },
        { schemaId: idA, doc: doc(idA), base: { kind: 'absent' } },
        clockAt(LATER_DAY),
      ),
    );

    expect(written.aside).toBe(`/w/p/schemas/a.contracts.${STAMP}-2.bak.json`);
  });

  // A newer file that appeared outranks the absent base: refused, no copy, no write.
  it('absent base, a NEWER-version file appeared → newer_version, no copy, no write', async () => {
    const { inner, storage, project, idA, contractsPathA } = await one();
    const newer = `{"formatVersion":2,"schemaId":${JSON.stringify(idA)},"edges":{}}`;

    await inner.writeText(contractsPathA, newer);
    const projectJson = await inner.readText('/w/p/project.json');
    const listed = (await inner.list('/w/p/schemas')).map((entry) => entry.name).sort();
    const result = await saveContracts(
      { adapter: storage, project },
      { schemaId: idA, doc: doc(idA), base: { kind: 'absent' } },
      clockAt(LATER_DAY),
    );

    expect(error(result).code).toBe('newer_version');
    expect(await inner.readText(contractsPathA)).toBe(newer);
    expect(await inner.readText('/w/p/project.json')).toBe(projectJson);
    expect((await inner.list('/w/p/schemas')).map((entry) => entry.name).sort()).toEqual(listed);
  });
});

describe('setAsideContracts', () => {
  async function one() {
    const inner = new MemoryStorage();
    const storage = new ScriptedStorage(inner);

    await inner.mkdir('/w');
    let project = unwrap(
      await createProject(storage, { root: '/w', name: 'P' }, clockAt(FIRST_DAY)),
    );

    project = unwrap(
      await createSchema({ adapter: storage, project }, 'A', clockAt(FIRST_DAY)),
    ).project;

    return {
      inner,
      storage,
      project,
      id: project.manifest.schemas[0]!.id,
      contractsPathA: '/w/p/schemas/a.contracts.json',
    };
  }

  it('copy, then -2, then -3; the contracts file is the empty one', async () => {
    const { inner, storage, project, id, contractsPathA } = await one();
    const empty = `{\n  "formatVersion": 1,\n  "schemaId": ${JSON.stringify(id)},\n  "edges": {}\n}\n`;
    const asides: string[] = [];

    for (let i = 0; i < 3; i++) {
      await inner.writeText(contractsPathA, `{broken ${i}`);
      const setAside = unwrap(
        await setAsideContracts({ adapter: storage, project }, id, clockAt(LATER_DAY)),
      );

      asides.push(setAside.aside!);
      expect(await inner.readText(setAside.aside!)).toBe(`{broken ${i}`);
      expect(await inner.readText(contractsPathA)).toBe(empty);
      expect(setAside.doc).toEqual({ formatVersion: 1, schemaId: id, edges: {} });
    }

    expect(asides).toEqual([
      `/w/p/schemas/a.contracts.${STAMP}.bak.json`,
      `/w/p/schemas/a.contracts.${STAMP}-2.bak.json`,
      `/w/p/schemas/a.contracts.${STAMP}-3.bak.json`,
    ]);
  });

  it('copy fails → nothing on disk changes', async () => {
    const { inner, storage, project, id, contractsPathA } = await one();

    await inner.writeText(contractsPathA, '{broken');
    const before = (await inner.list('/w/p/schemas')).map((entry) => entry.name).sort();
    const projectJson = await inner.readText('/w/p/project.json');

    storage.failOn('writeText', { match: (path: string) => path.endsWith('.bak.json') });
    // The copy is written as bytes, so either write of the copy has to fail
    storage.failOn('writeBytes', { match: (path: string) => path.endsWith('.bak.json') });
    expect(
      (await setAsideContracts({ adapter: storage, project }, id, clockAt(LATER_DAY))).ok,
    ).toBe(false);
    expect(await inner.readText(contractsPathA)).toBe('{broken');
    expect(await inner.readText('/w/p/project.json')).toBe(projectJson);
    expect((await inner.list('/w/p/schemas')).map((entry) => entry.name).sort()).toEqual(before);
  });

  it('no contracts file → aside null, an empty one written', async () => {
    const { inner, storage, project, id, contractsPathA } = await one();
    const setAside = unwrap(
      await setAsideContracts({ adapter: storage, project }, id, clockAt(LATER_DAY)),
    );

    expect(setAside.aside).toBeNull();
    expect(JSON.parse(await inner.readText(contractsPathA))).toEqual({
      formatVersion: 1,
      schemaId: id,
      edges: {},
    });
  });

  it('newer_version → refused, no copy, no write', async () => {
    const { inner, storage, project, id, contractsPathA } = await one();
    const newer = `{"formatVersion":3,"schemaId":${JSON.stringify(id)},"edges":{}}`;

    await inner.writeText(contractsPathA, newer);
    expect(
      error(await setAsideContracts({ adapter: storage, project }, id, clockAt(LATER_DAY))).code,
    ).toBe('newer_version');
    expect(await inner.readText(contractsPathA)).toBe(newer);
    expect((await inner.list('/w/p/schemas')).map((entry) => entry.name).sort()).toEqual([
      'a.contracts.json',
      'a.json',
    ]);
  });
});
