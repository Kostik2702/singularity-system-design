// Independent cases for contracts files: expected names are computed by hand, never taken from the code under test.
import { afterEach, describe, expect, it } from 'vitest';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import type { Project } from '@/common/types/storage/project';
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
import { expectNameKeepsAtDelete, expectNameKeepsAtOpen } from './held-by-name';

const T0 = '2026-01-01T00:00:00.000Z';
const T1 = '2026-12-18T10:20:30.456Z';
// hand-computed from T1 by 3.2.2: <YYYYMMDDTHHmmssZ>, UTC, no colons
const STAMP = '20261218T102030Z';

function at(iso: string) {
  return { now: () => new Date(iso) };
}

function ok<Value>(result: { ok: true; value: Value } | { ok: false; error: unknown }): Value {
  if (!result.ok) {
    throw new Error(`expected ok, got ${JSON.stringify(result.error)}`);
  }

  return result.value;
}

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
  const project = ok(
    await createProject(backend.adapter, { root: backend.root, name: 'Proj' }, at(T0)),
  );

  return {
    backend,
    adapter: backend.adapter,
    dir: project.dir,
    schemas: backend.adapter.join(project.dir, 'schemas'),
  };
}

async function readManifest(
  world: World,
): Promise<{ schemas: Array<Record<string, unknown>> } & Record<string, unknown>> {
  return JSON.parse(await world.adapter.readText(world.adapter.join(world.dir, 'project.json')));
}

async function writeManifestRaw(world: World, message: unknown): Promise<void> {
  await world.adapter.writeText(
    world.adapter.join(world.dir, 'project.json'),
    JSON.stringify(message, null, 2) + '\n',
  );
}

/** Adds schemas through the product, then rewrites their `file` fields by hand (as a person or agent would). */
async function projectWith(
  world: World,
  files: string[],
  schemaWrites: boolean[] = files.map(() => true),
): Promise<Project> {
  let project = ok(await openProject(world.adapter, world.dir));

  for (let i = 0; i < files.length; i++) {
    project = ok(await createSchema({ adapter: world.adapter, project }, `S${i}`, at(T0))).project;
  }

  const manifest = await readManifest(world);

  for (let i = 0; i < files.length; i++) {
    const old = manifest.schemas[i]!.file as string;
    const text = await world.adapter.readText(world.adapter.join(world.dir, old));

    await world.adapter.remove(world.adapter.join(world.dir, old));
    manifest.schemas[i]!.file = files[i];

    if (schemaWrites[i]) {
      const segs = files[i]!.split('/');

      if (segs.length > 2) {
        await world.adapter.mkdir(world.adapter.join(world.dir, ...segs.slice(0, -1)));
      }

      await world.adapter.writeText(world.adapter.join(world.dir, ...segs), text);
    }
  }

  await writeManifestRaw(world, manifest);

  return ok(await openProject(world.adapter, world.dir));
}

async function names(world: World, dir = world.schemas) {
  return (await world.adapter.list(dir)).map((entry) => entry.name).sort();
}

function put(world: World, name: string, text: string) {
  return world.adapter.writeText(world.adapter.join(world.schemas, name), text);
}

for (const kind of ['memory', 'disk'] as const) {
  describe(`[${kind}] K6 openProject leaves every contracts file (3.2.2, SSD-804)`, () => {
    it('K6.1 C of a schema that is not in the project (no entry, no X.json) stays whole, live schema C too', async () => {
      const world = await createWorld(kind);
      const project = await projectWith(world, ['schemas/live.json']);

      await put(world, 'gone.contracts.json', contractsText('sch_gone'));
      await put(world, 'live.contracts.json', contractsText(project.manifest.schemas[0]!.id));
      ok(await openProject(world.adapter, world.dir));
      expect(await names(world)).toEqual([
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
    it('K6.2 (a) only the exact suffix: .bak.json copies and look-alikes stay', async () => {
      const world = await createWorld(kind);

      await projectWith(world, []);
      const keep = [
        `x.contracts.${STAMP}.bak.json`,
        `x.contracts.${STAMP}-2.bak.json`,
        'x.contracts.json.bak',
        'x.contracts.jsonx',
        'x.contract.json',
      ];

      for (const name of keep) {
        await put(world, name, 'k');
      }

      ok(await openProject(world.adapter, world.dir));
      expect(await names(world)).toEqual([...keep].sort());
    });
    it('K6.3 (b) a file an entry points at stays, also in another case (Gherkin 2)', async () => {
      const world = await createWorld(kind);

      await projectWith(
        world,
        ['schemas/foo.contracts.json', 'schemas/BAR.Contracts.json'],
        [true, false],
      );
      await put(world, 'bar.contracts.json', contractsText('sch_x'));
      ok(await openProject(world.adapter, world.dir));
      expect(await names(world)).toEqual(['bar.contracts.json', 'foo.contracts.json']);
    });
    it('K6.4 (c) contractsFileOf of an entry: entry "schemas/foo" (no .json) and "schemas/Baz" keep their C', async () => {
      const world = await createWorld(kind);

      await projectWith(world, ['schemas/foo', 'schemas/Baz']);
      await put(world, 'foo.contracts.json', contractsText('sch_foo'));
      await put(world, 'baz.contracts.json', contractsText('sch_baz'));
      ok(await openProject(world.adapter, world.dir));
      expect(await names(world)).toEqual([
        'Baz',
        'baz.contracts.json',
        'foo',
        'foo.contracts.json',
      ]);
    });
    it('K6.5 (d) an entry points at X.json whose file is missing: C stays', async () => {
      const world = await createWorld(kind);

      await projectWith(world, ['schemas/lost.json'], [false]);
      await put(world, 'lost.contracts.json', contractsText('sch_lost'));
      ok(await openProject(world.adapter, world.dir));
      expect(await names(world)).toEqual(['lost.contracts.json']);
    });
    it('K6.6 (e) X.json on disk without an entry: both stay', async () => {
      const world = await createWorld(kind);

      await projectWith(world, []);
      await put(world, 'stray.json', '{}');
      await put(world, 'stray.contracts.json', contractsText('sch_stray'));
      ok(await openProject(world.adapter, world.dir));
      expect(await names(world)).toEqual(['stray.contracts.json', 'stray.json']);
    });
    it('K6.9 case: entry "schemas/Foo.json" keeps "foo.contracts.json"; S file "QUX.JSON" without entry keeps "qux.contracts.json"', async () => {
      const world = await createWorld(kind);

      await projectWith(world, ['schemas/Foo.json'], [false]);
      await put(world, 'foo.contracts.json', contractsText('sch_foo'));
      await put(world, 'QUX.JSON', '{}');
      await put(world, 'qux.contracts.json', contractsText('sch_q'));
      ok(await openProject(world.adapter, world.dir));
      expect(await names(world)).toEqual(['QUX.JSON', 'foo.contracts.json', 'qux.contracts.json']);
    });
    it('K6.10 prototype names: nothing is removed, no throw', async () => {
      const world = await createWorld(kind);

      await projectWith(world, ['schemas/constructor.json']);
      await put(world, 'constructor.contracts.json', contractsText('sch_c'));
      await put(world, '__proto__.contracts.json', contractsText('sch_p'));
      await put(world, 'toString.contracts.json', contractsText('sch_t'));
      ok(await openProject(world.adapter, world.dir));
      expect(await names(world)).toEqual([
        '__proto__.contracts.json',
        'constructor.contracts.json',
        'constructor.json',
        'toString.contracts.json',
      ]);
    });
    it('K6.7 nested: C of a live nested schema stays; C of a deleted nested schema is not touched by the top-level rule', async () => {
      const world = await createWorld(kind);

      await projectWith(world, ['schemas/sub/foo.json']);
      await world.adapter.writeText(
        world.adapter.join(world.schemas, 'sub', 'foo.contracts.json'),
        contractsText('sch_f'),
      );
      await world.adapter.writeText(
        world.adapter.join(world.schemas, 'sub', 'bar.contracts.json'),
        contractsText('sch_b'),
      );
      ok(await openProject(world.adapter, world.dir));
      expect(await names(world, world.adapter.join(world.schemas, 'sub'))).toEqual([
        'bar.contracts.json',
        'foo.contracts.json',
        'foo.json',
      ]);
    });
    it('K6.12 temp file of a C write is removed on open (С-02)', async () => {
      const world = await createWorld(kind);

      await projectWith(world, ['schemas/a.json']);
      await put(world, '.a.contracts.json.abc123.tmp', 'partial');
      ok(await openProject(world.adapter, world.dir));
      expect(await names(world)).toEqual(['a.json']);
    });
  });

  describe(`[${kind}] K8 deleteSchema`, () => {
    it('K8.1 removes S and C; other files stay', async () => {
      const world = await createWorld(kind);
      const project = await projectWith(world, ['schemas/a.json', 'schemas/b.json']);

      await put(world, 'a.contracts.json', contractsText(project.manifest.schemas[0]!.id));
      await put(world, 'b.contracts.json', contractsText(project.manifest.schemas[1]!.id));
      await put(world, `a.contracts.${STAMP}.bak.json`, 'copy');
      ok(
        await deleteSchema(
          { adapter: world.adapter, project },
          project.manifest.schemas[0]!.id,
          at(T1),
        ),
      );
      expect(await names(world)).toEqual([
        `a.contracts.${STAMP}.bak.json`,
        'b.contracts.json',
        'b.json',
      ]);
    });
    it('K8.3 С-20: deleting schema "a" never removes "a.contracts.json" that is the file of schema "c"', async () => {
      const world = await createWorld(kind);
      const project = await projectWith(world, ['schemas/a.json', 'schemas/a.contracts.json']);
      const file = world.adapter.join(world.schemas, 'a.contracts.json');

      await expectNameKeepsAtDelete(world.adapter, project, {
        schemaId: project.manifest.schemas[0]!.id,
        file,
      });
      ok(
        await deleteSchema(
          { adapter: world.adapter, project },
          project.manifest.schemas[0]!.id,
          at(T1),
        ),
      );
      expect(await names(world)).toEqual(['a.contracts.json']);
    });
  });
}

describe('K8.2 deleteSchema: a failed C removal does not fail the delete; C stays for good', () => {
  it('memory, ScriptedStorage fails remove of *.contracts.json', async () => {
    const inner = new MemoryStorage();
    const storage = new ScriptedStorage(inner);

    await inner.mkdir('/w');
    let project = ok(await createProject(storage, { root: '/w', name: 'P' }, at(T0)));

    project = ok(await createSchema({ adapter: storage, project }, 'A', at(T0))).project;
    const id = project.manifest.schemas[0]!.id;

    await inner.writeText('/w/p/schemas/a.contracts.json', contractsText(id));
    storage.failOn('remove', { match: (target: string) => target.endsWith('.contracts.json') });
    const result = await deleteSchema({ adapter: storage, project }, id, at(T1));

    expect(result.ok).toBe(true);
    expect((await inner.list('/w/p/schemas')).map((entry) => entry.name)).toEqual([
      'a.contracts.json',
    ]);
    const projectManifest = JSON.parse(await inner.readText('/w/p/project.json'));

    expect(projectManifest.schemas).toEqual([]);
    ok(await openProject(inner, '/w/p'));
    expect((await inner.list('/w/p/schemas')).map((entry) => entry.name)).toEqual([
      'a.contracts.json',
    ]);
    expect(await inner.readText('/w/p/schemas/a.contracts.json')).toBe(contractsText(id));
  });
});

describe('K7 createSchema does not hand out a name taken by a C or an entry', () => {
  it('K7.1 C on disk (written after open) blocks "untitled"-like name; K7.3 case-insensitive', async () => {
    const world = await createWorld('memory');
    let project = await projectWith(world, []);

    await put(world, 'orders.contracts.json', contractsText('sch_x'));
    await put(world, 'Billing.Contracts.JSON', contractsText('sch_y'));
    project = ok(await createSchema({ adapter: world.adapter, project }, 'Orders', at(T1))).project;
    project = ok(
      await createSchema({ adapter: world.adapter, project }, 'Billing', at(T1)),
    ).project;
    expect(project.manifest.schemas.map((entry) => entry.file)).toEqual([
      'schemas/orders-2.json',
      'schemas/billing-2.json',
    ]);
  });
  it('K7.2 an entry pointing at schemas/orders.contracts.json blocks "orders"', async () => {
    const world = await createWorld('memory');
    let project = await projectWith(world, ['schemas/orders.contracts.json']);

    project = ok(await createSchema({ adapter: world.adapter, project }, 'Orders', at(T1))).project;
    expect(project.manifest.schemas[1]!.file).toBe('schemas/orders-2.json');
  });
  it('K7.4 / K10.1 creating and saving a schema writes no contracts file (FR-96, В-2)', async () => {
    const world = await createWorld('memory');
    let project = await projectWith(world, []);
    const created = ok(await createSchema({ adapter: world.adapter, project }, 'Orders', at(T1)));

    project = created.project;
    ok(await saveSchema({ adapter: world.adapter, project }, created.schema, at(T1)));
    expect(await names(world)).toEqual(['orders.json']);
  });
});

describe('K3 loadContracts outcomes and file untouched', () => {
  async function one() {
    const world = await createWorld('memory');
    const project = await projectWith(world, ['schemas/a.json', 'schemas/b.json']);

    return {
      world,
      project,
      idA: project.manifest.schemas[0]!.id,
      idB: project.manifest.schemas[1]!.id,
      contractsPathA: world.adapter.join(world.schemas, 'a.contracts.json'),
    };
  }

  it('K3.1–K3.4 ours / absent / leftover / foreign', async () => {
    const { world, project, idA, idB, contractsPathA } = await one();

    expect(ok(await loadContracts({ adapter: world.adapter, project }, idA))).toEqual({
      kind: 'absent',
    });
    await world.adapter.writeText(contractsPathA, contractsText(idA));
    const loaded = ok(await loadContracts({ adapter: world.adapter, project }, idA));

    expect(loaded.kind).toBe('ours');
    await world.adapter.writeText(contractsPathA, contractsText('sch_gone'));
    expect(ok(await loadContracts({ adapter: world.adapter, project }, idA))).toEqual({
      kind: 'leftover',
      ownerId: 'sch_gone',
    });
    await world.adapter.writeText(contractsPathA, contractsText(idB));
    expect(ok(await loadContracts({ adapter: world.adapter, project }, idA))).toEqual({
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
    it(`K3.5 corrupt: ${label} -> corrupt with the path; bytes unchanged`, async () => {
      const { world, project, idA, contractsPathA } = await one();
      const content = text.replace(/"X"/g, JSON.stringify(idA));

      await world.adapter.writeText(contractsPathA, content);
      const failure = error(await loadContracts({ adapter: world.adapter, project }, idA));

      expect(failure.code).toBe('corrupt');
      expect(failure.path).toBe(contractsPathA);
      expect(await world.adapter.readText(contractsPathA)).toBe(content);
    });
  }

  it('K3.6 newer_version at 2; boundary: 1 is ours', async () => {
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
    expect(ok(await loadContracts({ adapter: world.adapter, project }, idA)).kind).toBe('ours');
  });
  it('K3.8 conflict (case variant entry) -> contracts_path_conflict with ownerName, no read at all', async () => {
    const inner = new MemoryStorage();
    const storage = new ScriptedStorage(inner);

    await inner.mkdir('/w');
    let project = ok(await createProject(storage, { root: '/w', name: 'P' }, at(T0)));

    project = ok(await createSchema({ adapter: storage, project }, 'A', at(T0))).project;
    ok(await createSchema({ adapter: storage, project }, 'Holder', at(T0)));
    const manifest = JSON.parse(await inner.readText('/w/p/project.json'));

    manifest.schemas[1].file = 'schemas/A.Contracts.JSON';
    await inner.writeText('/w/p/schemas/A.Contracts.JSON', '{}');
    await inner.writeText('/w/p/project.json', JSON.stringify(manifest));
    project = ok(await openProject(storage, '/w/p'));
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
        at(T1),
      ),
    );
    const asideFailure = error(await setAsideContracts({ adapter: storage, project }, id, at(T1)));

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

describe('K4 saveContracts base and copy (С-21)', () => {
  async function one() {
    const inner = new MemoryStorage();
    const storage = new ScriptedStorage(inner);

    await inner.mkdir('/w');
    let project = ok(await createProject(storage, { root: '/w', name: 'P' }, at(T0)));

    project = ok(await createSchema({ adapter: storage, project }, 'A', at(T0))).project;
    project = ok(await createSchema({ adapter: storage, project }, 'B', at(T0))).project;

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

  it('Gherkin 3: absent base, file appeared -> copy with old text, aside = copy path, C written, updatedAt', async () => {
    const { inner, storage, project, idA, contractsPathA } = await one();
    const old = contractsText(idA, '-appeared');

    await inner.writeText(contractsPathA, old);
    const written = ok(
      await saveContracts(
        { adapter: storage, project },
        { schemaId: idA, doc: doc(idA), base: { kind: 'absent' } },
        at(T1),
      ),
    );
    const copy = `/w/p/schemas/a.contracts.${STAMP}.bak.json`;

    expect(written.aside).toBe(copy);
    expect(await inner.readText(copy)).toBe(old);
    expect(await inner.readText(contractsPathA)).toContain('"c_9"');
    const manifest = JSON.parse(await inner.readText('/w/p/project.json'));

    expect(manifest.updatedAt).toBe(T1);
    expect(manifest.schemas[0].updatedAt).toBe(T1);
    expect(manifest.schemas[1].updatedAt).not.toBe(T1);
  });
  it('absent base and still absent -> no copy, aside null', async () => {
    const { inner, storage, project, idA } = await one();
    const written = ok(
      await saveContracts(
        { adapter: storage, project },
        { schemaId: idA, doc: doc(idA), base: { kind: 'absent' } },
        at(T1),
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
    const firstSave = ok(
      await saveContracts(
        { adapter: storage, project },
        { schemaId: idA, doc: doc(idA), base: { kind: 'leftover', ownerId: 'sch_gone' } },
        at(T1),
      ),
    );

    expect(firstSave.aside).toBe(`/w/p/schemas/a.contracts.${STAMP}.bak.json`);
    expect(await inner.readText(firstSave.aside!)).toBe(contractsText('sch_gone'));
    await inner.writeText(contractsPathA, contractsText(idB));
    const secondSave = ok(
      await saveContracts(
        { adapter: storage, project },
        { schemaId: idA, doc: doc(idA), base: { kind: 'leftover', ownerId: 'sch_gone' } },
        at(T1),
      ),
    );

    expect(secondSave.aside).toBe(`/w/p/schemas/a.contracts.${STAMP}-2.bak.json`);
    expect(await inner.readText(secondSave.aside!)).toBe(contractsText(idB));
    expect(await inner.readText(firstSave.aside!)).toBe(contractsText('sch_gone'));
  });
  it('absent base, a corrupt file appeared -> copy keeps its bytes before C is written', async () => {
    const { inner, storage, project, idA, contractsPathA } = await one();

    await inner.writeText(contractsPathA, '{не json');
    const written = ok(
      await saveContracts(
        { adapter: storage, project },
        { schemaId: idA, doc: doc(idA), base: { kind: 'absent' } },
        at(T1),
      ),
    );

    expect(await inner.readText(written.aside!)).toBe('{не json');
  });
  it('copy write fails -> error, C and project.json unchanged', async () => {
    const { inner, storage, project, idA, contractsPathA } = await one();

    await inner.writeText(contractsPathA, contractsText(idA, '-x'));
    const projectJson = await inner.readText('/w/p/project.json');

    storage.failOn('writeText', { match: (target: string) => target.endsWith('.bak.json') });
    // the copy is written as bytes, so either write of the copy has to fail
    storage.failOn('writeBytes', { match: (target: string) => target.endsWith('.bak.json') });
    const result = await saveContracts(
      { adapter: storage, project },
      { schemaId: idA, doc: doc(idA), base: { kind: 'absent' } },
      at(T1),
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
  it('C write fails -> error, project.json unchanged', async () => {
    const { inner, storage, project, idA } = await one();
    const projectJson = await inner.readText('/w/p/project.json');

    storage.failOn('writeText', { match: (target: string) => target.endsWith('a.contracts.json') });
    const result = await saveContracts(
      { adapter: storage, project },
      { schemaId: idA, doc: doc(idA), base: { kind: 'ours' } },
      at(T1),
    );

    expect(result.ok).toBe(false);
    expect(await inner.readText('/w/p/project.json')).toBe(projectJson);
  });
  it('K4.10 copy name collision -> -2 (also against a case variant)', async () => {
    const { inner, storage, project, idA, contractsPathA } = await one();

    await inner.writeText(`/w/p/schemas/A.CONTRACTS.${STAMP}.BAK.JSON`, 'x');
    await inner.writeText(contractsPathA, contractsText(idA));
    const written = ok(
      await saveContracts(
        { adapter: storage, project },
        { schemaId: idA, doc: doc(idA), base: { kind: 'absent' } },
        at(T1),
      ),
    );

    expect(written.aside).toBe(`/w/p/schemas/a.contracts.${STAMP}-2.bak.json`);
  });
  // A newer file that appeared outranks the absent base: refused, no copy, no write.
  it('K4.11 absent base, a NEWER-version file appeared -> newer_version, no copy, no write', async () => {
    const { inner, storage, project, idA, contractsPathA } = await one();
    const newer = `{"formatVersion":2,"schemaId":${JSON.stringify(idA)},"edges":{}}`;

    await inner.writeText(contractsPathA, newer);
    const projectJson = await inner.readText('/w/p/project.json');
    const listed = (await inner.list('/w/p/schemas')).map((entry) => entry.name).sort();
    const result = await saveContracts(
      { adapter: storage, project },
      { schemaId: idA, doc: doc(idA), base: { kind: 'absent' } },
      at(T1),
    );

    expect(error(result).code).toBe('newer_version');
    expect(await inner.readText(contractsPathA)).toBe(newer);
    expect(await inner.readText('/w/p/project.json')).toBe(projectJson);
    expect((await inner.list('/w/p/schemas')).map((entry) => entry.name).sort()).toEqual(listed);
  });
});

describe('K5 setAsideContracts', () => {
  async function one() {
    const inner = new MemoryStorage();
    const storage = new ScriptedStorage(inner);

    await inner.mkdir('/w');
    let project = ok(await createProject(storage, { root: '/w', name: 'P' }, at(T0)));

    project = ok(await createSchema({ adapter: storage, project }, 'A', at(T0))).project;

    return {
      inner,
      storage,
      project,
      id: project.manifest.schemas[0]!.id,
      contractsPathA: '/w/p/schemas/a.contracts.json',
    };
  }

  it('K5.1/K5.2 copy, then -2, then -3; C is the empty file', async () => {
    const { inner, storage, project, id, contractsPathA } = await one();
    const empty = `{\n  "formatVersion": 1,\n  "schemaId": ${JSON.stringify(id)},\n  "edges": {}\n}\n`;
    const asides: string[] = [];

    for (let i = 0; i < 3; i++) {
      await inner.writeText(contractsPathA, `{broken ${i}`);
      const setAside = ok(await setAsideContracts({ adapter: storage, project }, id, at(T1)));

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
  it('K5.3 copy fails -> nothing on disk changes', async () => {
    const { inner, storage, project, id, contractsPathA } = await one();

    await inner.writeText(contractsPathA, '{broken');
    const before = (await inner.list('/w/p/schemas')).map((entry) => entry.name).sort();
    const projectJson = await inner.readText('/w/p/project.json');

    storage.failOn('writeText', { match: (path: string) => path.endsWith('.bak.json') });
    // the copy is written as bytes, so either write of the copy has to fail
    storage.failOn('writeBytes', { match: (path: string) => path.endsWith('.bak.json') });
    expect((await setAsideContracts({ adapter: storage, project }, id, at(T1))).ok).toBe(false);
    expect(await inner.readText(contractsPathA)).toBe('{broken');
    expect(await inner.readText('/w/p/project.json')).toBe(projectJson);
    expect((await inner.list('/w/p/schemas')).map((entry) => entry.name).sort()).toEqual(before);
  });
  it('K5.4 no C -> aside null, empty C written', async () => {
    const { inner, storage, project, id, contractsPathA } = await one();
    const setAside = ok(await setAsideContracts({ adapter: storage, project }, id, at(T1)));

    expect(setAside.aside).toBeNull();
    expect(JSON.parse(await inner.readText(contractsPathA))).toEqual({
      formatVersion: 1,
      schemaId: id,
      edges: {},
    });
  });
  it('K5.5 newer_version -> refused, no copy, no write', async () => {
    const { inner, storage, project, id, contractsPathA } = await one();
    const newer = `{"formatVersion":3,"schemaId":${JSON.stringify(id)},"edges":{}}`;

    await inner.writeText(contractsPathA, newer);
    expect(error(await setAsideContracts({ adapter: storage, project }, id, at(T1))).code).toBe(
      'newer_version',
    );
    expect(await inner.readText(contractsPathA)).toBe(newer);
    expect((await inner.list('/w/p/schemas')).map((entry) => entry.name).sort()).toEqual([
      'a.contracts.json',
      'a.json',
    ]);
  });
});
