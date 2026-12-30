// SSD-497 recheck 1 (tester a6bc1b5b84087b005, T-full): cases for return 1 of SSD-465, decisions (A)-(G) of the lead.
// Expectations come from the lead's decisions in the SSD-465 feed, 3.2.2, С-09/С-21 and hand-written names;
// never from the code under test.
import { promises as fs } from 'node:fs';
import path from 'node:path';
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
} from '@/storage/projects';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { createBackend, type Backend } from '@tests/storage/support';
import { foldsNames, mustFold } from './fs-folds';
import { expectNameKeepsAtDelete, expectNameKeepsAtOpen } from './held-by-name';

const T0 = '2026-01-01T00:00:00.000Z';
const T1 = '2026-12-18T10:20:30.456Z';
const STAMP = '20261218T102030Z';

function at(iso: string) {
  return { now: () => new Date(iso) };
}

const NFC = 'café';
const NFD = 'café';

function ok<Value>(result: { ok: true; value: Value } | { ok: false; error: unknown }): Value {
  if (!result.ok) {
    throw new Error(`expected ok, got ${JSON.stringify(result.error)}`);
  }

  return result.value;
}

function errorOf(result: { ok: boolean }): { code: string; path?: string; schemaId?: string } {
  if (result.ok) {
    throw new Error(`expected error, got ${JSON.stringify(result)}`);
  }

  return (result as unknown as { error: { code: string } }).error;
}

function contractsText(schemaId: string, version = 1) {
  return `{\n  "formatVersion": ${version},\n  "schemaId": ${JSON.stringify(schemaId)},\n  "edges": {\n    "e_1": [\n      {\n        "id": "c_1",\n        "form": "http",\n        "method": "GET",\n        "path": "/x"\n      }\n    ]\n  }\n}\n`;
}

function docOf(schemaId: string) {
  return { formatVersion: 1 as const, schemaId, edges: {} };
}

interface World {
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

async function createWorld(kind: 'memory' | 'disk'): Promise<World> {
  const backend = await createBackend(kind);

  worlds.push(backend);
  const project = ok(
    await createProject(backend.adapter, { root: backend.root, name: 'Proj' }, at(T0)),
  );

  return {
    adapter: backend.adapter,
    dir: project.dir,
    schemas: backend.adapter.join(project.dir, 'schemas'),
  };
}

/** Schemas created through the product, then their `file` rewritten by hand (as a person or an agent would). */
async function projectWith(world: World, files: string[]): Promise<Project> {
  let project = ok(await openProject(world.adapter, world.dir));

  for (let i = 0; i < files.length; i++) {
    project = ok(await createSchema({ adapter: world.adapter, project }, `S${i}`, at(T0))).project;
  }

  const manifestPath = world.adapter.join(world.dir, 'project.json');
  const manifest = JSON.parse(await world.adapter.readText(manifestPath));

  for (let i = 0; i < files.length; i++) {
    const old = manifest.schemas[i].file as string;
    const text = await world.adapter.readText(world.adapter.join(world.dir, old));

    await world.adapter.remove(world.adapter.join(world.dir, old));
    manifest.schemas[i].file = files[i];
    await world.adapter.writeText(world.adapter.join(world.dir, ...files[i]!.split('/')), text);
  }

  await world.adapter.writeText(manifestPath, JSON.stringify(manifest, null, 2) + '\n');

  return ok(await openProject(world.adapter, world.dir));
}

async function names(world: World) {
  return (await world.adapter.list(world.schemas)).map((entry) => entry.name).sort();
}

function put(world: World, name: string, text: string) {
  return world.adapter.writeText(world.adapter.join(world.schemas, name), text);
}

describe('R-A deleteSchema: a C held by a live schema stays (A)+(E)', () => {
  for (const kind of ['memory', 'disk'] as const) {
    it(`[${kind}] R-A1 delete "schemas/foo", live "schemas/foo.json": foo.contracts.json stays, still ours`, async () => {
      const world = await createWorld(kind);
      const project = await projectWith(world, ['schemas/foo', 'schemas/foo.json']);
      const live = project.manifest.schemas[1]!.id;

      await put(world, 'foo.contracts.json', contractsText(live));
      const file = world.adapter.join(world.schemas, 'foo.contracts.json');

      await expectNameKeepsAtDelete(world.adapter, project, project.manifest.schemas[0]!.id, file);
      const after = ok(
        await deleteSchema(
          { adapter: world.adapter, project },
          project.manifest.schemas[0]!.id,
          at(T1),
        ),
      );

      expect(await names(world)).toEqual(['foo.contracts.json', 'foo.json']);
      expect(ok(await loadContracts({ adapter: world.adapter, project: after }, live)).kind).toBe(
        'ours',
      );
    });
    it(`[${kind}] R-A1n control: delete "schemas/foo.json" with no other holder removes its C`, async () => {
      const world = await createWorld(kind);
      const project = await projectWith(world, ['schemas/foo.json', 'schemas/bar.json']);

      await put(world, 'foo.contracts.json', contractsText(project.manifest.schemas[0]!.id));
      ok(
        await deleteSchema(
          { adapter: world.adapter, project },
          project.manifest.schemas[0]!.id,
          at(T1),
        ),
      );
      expect(await names(world)).toEqual(['bar.json']);
    });
  }

  it('[memory] R-A2 case: live "schemas/FOO.json", delete "schemas/foo" -> foo.contracts.json stays', async () => {
    const world = await createWorld('memory');
    const project = await projectWith(world, ['schemas/foo', 'schemas/FOO.json']);

    await put(world, 'foo.contracts.json', contractsText(project.manifest.schemas[1]!.id));
    const file = world.adapter.join(world.schemas, 'foo.contracts.json');

    await expectNameKeepsAtDelete(world.adapter, project, project.manifest.schemas[0]!.id, file);
    ok(
      await deleteSchema(
        { adapter: world.adapter, project },
        project.manifest.schemas[0]!.id,
        at(T1),
      ),
    );
    expect((await names(world)).includes('foo.contracts.json')).toBe(true);
  });
  it('[memory] R-A3 Unicode: live NFC "schemas/café.json", delete NFD "schemas/café" -> NFD C stays', async () => {
    const world = await createWorld('memory');
    const project = await projectWith(world, [`schemas/${NFD}`, `schemas/${NFC}.json`]);

    await put(world, `${NFD}.contracts.json`, contractsText(project.manifest.schemas[1]!.id));
    const file = world.adapter.join(world.schemas, `${NFD}.contracts.json`);

    await expectNameKeepsAtDelete(world.adapter, project, project.manifest.schemas[0]!.id, file);
    ok(
      await deleteSchema(
        { adapter: world.adapter, project },
        project.manifest.schemas[0]!.id,
        at(T1),
      ),
    );
    expect((await names(world)).includes(`${NFD}.contracts.json`)).toBe(true);
  });
});

const CAFE = [`${NFC}.contracts.json`, `${NFD}.contracts.json`] as const;
const LONG_ESS = ['ſ.contracts.json', 's.contracts.json'] as const;

describe('R-E the open leaves C under any spelling of the name (E)', () => {
  // SSD-761: a store that tells the two spellings apart (ext4; the memory one always) has no C for the schema, and the
  // file with the other spelling still must not be removed (3.2.2, the safe side of the key).
  for (const kind of ['memory', 'disk'] as const) {
    it(`[${kind}] R-E1 entry NFC, C written with an NFD name: ours before and after open (absent where the names differ), never removed`, async () => {
      const world = await createWorld(kind);
      const folds = await foldsNames(world.adapter, world.schemas, ...CAFE);
      const project = await projectWith(world, [`schemas/${NFC}.json`]);
      const id = project.manifest.schemas[0]!.id;

      await put(world, `${NFD}.contracts.json`, contractsText(id));
      expect(ok(await loadContracts({ adapter: world.adapter, project }, id)).kind).toBe(
        folds ? 'ours' : 'absent',
      );
      ok(await openProject(world.adapter, world.dir));
      expect(ok(await loadContracts({ adapter: world.adapter, project }, id)).kind).toBe(
        folds ? 'ours' : 'absent',
      );
      expect(
        await world.adapter.readText(world.adapter.join(world.schemas, `${NFD}.contracts.json`)),
      ).toBe(contractsText(id));
      await expectNameKeepsAtOpen(
        world.adapter,
        world.dir,
        world.adapter.join(world.schemas, `${NFD}.contracts.json`),
      );
    });
  }

  it('[disk] control: the probe of the NFC and NFD names tells what the disk does (macOS default: one name)', async () => {
    const world = await createWorld('disk');

    expect(await foldsNames(world.adapter, world.schemas, ...CAFE)).toBe(
      await mustFold(world.schemas, ...CAFE),
    );
  });
  it('[memory] R-E2 entry NFC, file C named NFD (distinct strings in memory): kept', async () => {
    const world = await createWorld('memory');
    const project = await projectWith(world, [`schemas/${NFC}.json`]);

    await put(world, `${NFD}.contracts.json`, contractsText(project.manifest.schemas[0]!.id));
    ok(await openProject(world.adapter, world.dir));
    expect((await names(world)).includes(`${NFD}.contracts.json`)).toBe(true);
    await expectNameKeepsAtOpen(
      world.adapter,
      world.dir,
      world.adapter.join(world.schemas, `${NFD}.contracts.json`),
    );
  });

  for (const kind of ['memory', 'disk'] as const) {
    it(`[${kind}] R-E2n an NFD-named C with no live entry stays too (SSD-804)`, async () => {
      const world = await createWorld(kind);
      const project = await projectWith(world, ['schemas/live.json']);

      await put(world, `${NFD}.contracts.json`, contractsText('gone-id'));
      await put(world, 'live.contracts.json', contractsText(project.manifest.schemas[0]!.id));
      ok(await openProject(world.adapter, world.dir));
      expect(await names(world)).toEqual(
        [`${NFD}.contracts.json`, 'live.contracts.json', 'live.json'].sort(),
      );
      expect(
        await world.adapter.readText(world.adapter.join(world.schemas, `${NFD}.contracts.json`)),
      ).toBe(contractsText('gone-id'));
      await expectNameKeepsAtOpen(
        world.adapter,
        world.dir,
        world.adapter.join(world.schemas, 'live.contracts.json'),
      );
    });
  }
});

describe('R-D createSchema never takes a name whose C a live entry holds (D)', () => {
  for (const held of ['schemas/orders', 'schemas/ORDERS']) {
    it(`R-D1 entry "${held}" -> new "Orders" is not schemas/orders.json`, async () => {
      const world = await createWorld('memory');
      let project = await projectWith(world, [held]);

      project = ok(
        await createSchema({ adapter: world.adapter, project }, 'Orders', at(T1)),
      ).project;
      expect(project.manifest.schemas[1]!.file).toBe('schemas/orders-2.json');
    });
  }

  it('R-D1n control: unrelated entry -> new "Orders" is schemas/orders.json', async () => {
    const world = await createWorld('memory');
    let project = await projectWith(world, ['schemas/billing.json']);

    project = ok(await createSchema({ adapter: world.adapter, project }, 'Orders', at(T1))).project;
    expect(project.manifest.schemas[1]!.file).toBe('schemas/orders.json');
  });
});

async function scripted() {
  const inner = new MemoryStorage();
  const storage = new ScriptedStorage(inner);

  await inner.mkdir('/w');
  let project = ok(await createProject(storage, { root: '/w', name: 'P' }, at(T0)));

  project = ok(await createSchema({ adapter: storage, project }, 'A', at(T0))).project;
  project = ok(await createSchema({ adapter: storage, project }, 'B', at(T0))).project;
  const [first, second] = project.manifest.schemas.map((entry) => entry.id) as [string, string];

  return {
    inner,
    storage,
    project,
    a: first,
    secondId: second,
    contractsPathA: '/w/p/schemas/a.contracts.json',
    projectJson: '/w/p/project.json',
  };
}

describe('R-B saveContracts refuses a document of another schema (B)', () => {
  for (const base of [{ kind: 'ours' }, { kind: 'absent' }] as const) {
    it(`R-B1 base ${base.kind}: schema_mismatch, no read, no write, bytes the same`, async () => {
      const {
        inner,
        storage,
        project,
        a: firstId,
        secondId,
        contractsPathA,
        projectJson,
      } = await scripted();

      await inner.writeText(contractsPathA, contractsText(firstId));
      const projectJsonBefore = await inner.readText(projectJson);

      storage.log.length = 0;
      const failure = errorOf(
        await saveContracts(
          { adapter: storage, project },
          { schemaId: firstId, doc: docOf(secondId), base },
          at(T1),
        ),
      );

      expect(failure.code).toBe('schema_mismatch');
      expect(storage.log).toEqual([]);
      expect(await inner.readText(contractsPathA)).toBe(contractsText(firstId));
      expect(await inner.readText(projectJson)).toBe(projectJsonBefore);
    });
  }

  it('R-B1n control: matching ids write', async () => {
    const { inner, storage, project, a: firstId, contractsPathA } = await scripted();

    ok(
      await saveContracts(
        { adapter: storage, project },
        { schemaId: firstId, doc: docOf(firstId), base: { kind: 'ours' } },
        at(T1),
      ),
    );
    expect(JSON.parse(await inner.readText(contractsPathA)).schemaId).toBe(firstId);
  });
});

describe('R-C a NEWER file that appeared is never copied over nor replaced (C)+(F)', () => {
  const cases = [
    { base: { kind: 'absent' } as const, label: 'absent' },
    { base: { kind: 'leftover', ownerId: 'gone' } as const, label: 'leftover' },
  ];

  for (const { base, label } of cases) {
    it(`R-C1/C2 base ${label}, formatVersion 2 appeared -> newer_version; no .bak; C and project.json the same`, async () => {
      const { inner, storage, project, a: firstId, contractsPathA, projectJson } = await scripted();
      const newer = contractsText(firstId, 2);

      await inner.writeText(contractsPathA, newer);
      const projectJsonBefore = await inner.readText(projectJson);
      const listBefore = (await inner.list('/w/p/schemas')).map((entry) => entry.name).sort();
      const failure = errorOf(
        await saveContracts(
          { adapter: storage, project },
          { schemaId: firstId, doc: docOf(firstId), base },
          at(T1),
        ),
      );

      expect(failure.code).toBe('newer_version');
      expect(await inner.readText(contractsPathA)).toBe(newer);
      expect(await inner.readText(projectJson)).toBe(projectJsonBefore);
      expect((await inner.list('/w/p/schemas')).map((entry) => entry.name).sort()).toEqual(
        listBefore,
      );
    });
  }

  it('R-C1b newer file with an otherwise broken body (edges is an array) is still never replaced', async () => {
    const { inner, storage, project, a: firstId, contractsPathA } = await scripted();
    const newer = `{"formatVersion":2,"schemaId":${JSON.stringify(firstId)},"edges":[]}`;

    await inner.writeText(contractsPathA, newer);
    const result = await saveContracts(
      { adapter: storage, project },
      { schemaId: firstId, doc: docOf(firstId), base: { kind: 'absent' } },
      at(T1),
    );

    expect(result.ok).toBe(false);
    expect(await inner.readText(contractsPathA)).toBe(newer);
    expect(
      (await inner.list('/w/p/schemas')).some((entry) => entry.name.endsWith('.bak.json')),
    ).toBe(false);
  });
  it('R-C3 boundary: base absent, own version 1 appeared -> copy (byte for byte) at -less name, then write (С-21)', async () => {
    const { inner, storage, project, a: firstId, contractsPathA } = await scripted();
    const own = contractsText(firstId, 1);

    await inner.writeText(contractsPathA, own);
    const written = ok(
      await saveContracts(
        { adapter: storage, project },
        { schemaId: firstId, doc: docOf(firstId), base: { kind: 'absent' } },
        at(T1),
      ),
    );

    expect(written.aside).toBe(`/w/p/schemas/a.contracts.${STAMP}.bak.json`);
    expect(await inner.readText(written.aside!)).toBe(own);
    expect(await inner.readText(contractsPathA)).not.toBe(own);
  });
  it('R-C3b base leftover, a file of ANOTHER (gone) owner at version 1 appeared -> copy then write', async () => {
    const { inner, storage, project, a: firstId, contractsPathA } = await scripted();
    const other = contractsText('someone-else', 1);

    await inner.writeText(contractsPathA, other);
    const written = ok(
      await saveContracts(
        { adapter: storage, project },
        { schemaId: firstId, doc: docOf(firstId), base: { kind: 'leftover', ownerId: 'gone' } },
        at(T1),
      ),
    );

    expect(await inner.readText(written.aside!)).toBe(other);
  });
});

describe('R-S long s (catalog 6): APFS folds U+017F to s, the key NFC+toLowerCase does not', () => {
  it('[disk] probe: entry "schemas/ſ.json", C stored as "s.contracts.json" is read as ours (absent where the disk tells the names apart); open must keep it', async () => {
    const world = await createWorld('disk');
    const folds = await foldsNames(world.adapter, world.schemas, ...LONG_ESS);
    const project = await projectWith(world, ['schemas/ſ.json']);
    const id = project.manifest.schemas[0]!.id;
    const contractsPath = path.join(world.schemas, 's.contracts.json');

    await fs.writeFile(contractsPath, contractsText(id));
    const before = ok(await loadContracts({ adapter: world.adapter, project }, id)).kind;

    ok(await openProject(world.adapter, world.dir));
    const after = ok(await loadContracts({ adapter: world.adapter, project }, id)).kind;

    expect({ before, after }).toEqual(
      folds ? { before: 'ours', after: 'ours' } : { before: 'absent', after: 'absent' },
    );
    expect(await fs.readFile(contractsPath, 'utf8')).toBe(contractsText(id));
  });
  it('[disk] control: the probe of "ſ" and "s" tells what the disk does (macOS default: one name)', async () => {
    const world = await createWorld('disk');

    expect(await foldsNames(world.adapter, world.schemas, ...LONG_ESS)).toBe(
      await mustFold(world.schemas, ...LONG_ESS),
    );
  });
});
