// Expected names are typed by hand, never taken from the code under test.
// See docs/code/storage.md, "File names and owners".
import { promises as fs } from 'node:fs';
import path from 'node:path';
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
} from '@/storage/projects';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { createBackend, type Backend } from '@tests/storage/support';
import { FIRST_DAY, LATER_DAY, clockAt } from '@/storage/testing/clock';
import { unwrap } from '@/storage/testing/results';
import { readBase, unmarkedBase } from '@/storage/testing/contracts-base';
import { foldsNames, mustFold } from './fs-folds';
import { expectNameKeepsAtDelete, expectNameKeepsAtOpen } from './held-by-name';
import { writeSchemaFile } from './folder-world';
import { createProjectWithFiles } from './support';

const STAMP = '20261218T102030Z';

const NFC = 'café';
const NFD = 'café';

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
  const project = unwrap(
    await createProject(backend.adapter, { root: backend.root, name: 'Proj' }, clockAt(FIRST_DAY)),
  );

  return {
    adapter: backend.adapter,
    dir: project.dir,
    schemas: backend.adapter.join(project.dir, 'schemas'),
  };
}

async function names(world: World) {
  return (await world.adapter.list(world.schemas)).map((entry) => entry.name).sort();
}

describe('deleteSchema: contracts held by a live schema stay', () => {
  for (const kind of ['memory', 'disk'] as const) {
    it(`[${kind}] delete "schemas/foo", live "schemas/foo.json": foo.contracts.json stays, still ours`, async () => {
      const world = await createWorld(kind);
      const project = await createProjectWithFiles(world, ['schemas/foo', 'schemas/foo.json']);
      const live = project.manifest.schemas[1]!.id;

      await writeSchemaFile(world, 'foo.contracts.json', contractsText(live));
      const file = world.adapter.join(world.schemas, 'foo.contracts.json');

      await expectNameKeepsAtDelete(world.adapter, project, {
        schemaId: project.manifest.schemas[0]!.id,
        file,
      });
      const after = unwrap(
        await deleteSchema(
          { adapter: world.adapter, project },
          project.manifest.schemas[0]!.id,
          clockAt(LATER_DAY),
        ),
      );

      expect(await names(world)).toEqual(['foo.contracts.json', 'foo.json']);
      expect(
        unwrap(await loadContracts({ adapter: world.adapter, project: after }, live)).kind,
      ).toBe('ours');
    });

    it(`[${kind}] control: delete "schemas/foo.json" with no other holder removes its contracts`, async () => {
      const world = await createWorld(kind);
      const project = await createProjectWithFiles(world, ['schemas/foo.json', 'schemas/bar.json']);

      await writeSchemaFile(
        world,
        'foo.contracts.json',
        contractsText(project.manifest.schemas[0]!.id),
      );
      unwrap(
        await deleteSchema(
          { adapter: world.adapter, project },
          project.manifest.schemas[0]!.id,
          clockAt(LATER_DAY),
        ),
      );
      expect(await names(world)).toEqual(['bar.json']);
    });
  }

  it('[memory] case of letters: live "schemas/FOO.json", delete "schemas/foo" -> foo.contracts.json stays', async () => {
    const world = await createWorld('memory');
    const project = await createProjectWithFiles(world, ['schemas/foo', 'schemas/FOO.json']);

    await writeSchemaFile(
      world,
      'foo.contracts.json',
      contractsText(project.manifest.schemas[1]!.id),
    );
    const file = world.adapter.join(world.schemas, 'foo.contracts.json');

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
    expect((await names(world)).includes('foo.contracts.json')).toBe(true);
  });

  it('[memory] Unicode: live NFC "schemas/café.json", delete NFD "schemas/café" -> NFD contracts stay', async () => {
    const world = await createWorld('memory');
    const project = await createProjectWithFiles(world, [`schemas/${NFD}`, `schemas/${NFC}.json`]);

    await writeSchemaFile(
      world,
      `${NFD}.contracts.json`,
      contractsText(project.manifest.schemas[1]!.id),
    );
    const file = world.adapter.join(world.schemas, `${NFD}.contracts.json`);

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
    expect((await names(world)).includes(`${NFD}.contracts.json`)).toBe(true);
  });
});

const CAFE = [`${NFC}.contracts.json`, `${NFD}.contracts.json`] as const;
const LONG_ESS = ['ſ.contracts.json', 's.contracts.json'] as const;

describe('the open leaves contracts under any spelling of the name', () => {
  // A store that tells the two spellings apart (ext4; memory always) has no contracts file for the schema,
  // and the file with the other spelling still must not be removed: the key errs to the safe side.
  for (const kind of ['memory', 'disk'] as const) {
    it(`[${kind}] entry NFC, contracts written with an NFD name: ours before and after open (absent where the names differ), never removed`, async () => {
      const world = await createWorld(kind);
      const isFolding = await foldsNames(world.adapter, world.schemas, CAFE);
      const project = await createProjectWithFiles(world, [`schemas/${NFC}.json`]);
      const id = project.manifest.schemas[0]!.id;

      await writeSchemaFile(world, `${NFD}.contracts.json`, contractsText(id));
      expect(unwrap(await loadContracts({ adapter: world.adapter, project }, id)).kind).toBe(
        isFolding ? 'ours' : 'absent',
      );
      unwrap(await openProject(world.adapter, world.dir));
      expect(unwrap(await loadContracts({ adapter: world.adapter, project }, id)).kind).toBe(
        isFolding ? 'ours' : 'absent',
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

    expect(await foldsNames(world.adapter, world.schemas, CAFE)).toBe(
      await mustFold(world.schemas, ...CAFE),
    );
  });

  it('[memory] entry NFC, contracts file named NFD (distinct strings in memory): kept', async () => {
    const world = await createWorld('memory');
    const project = await createProjectWithFiles(world, [`schemas/${NFC}.json`]);

    await writeSchemaFile(
      world,
      `${NFD}.contracts.json`,
      contractsText(project.manifest.schemas[0]!.id),
    );
    unwrap(await openProject(world.adapter, world.dir));
    expect((await names(world)).includes(`${NFD}.contracts.json`)).toBe(true);
    await expectNameKeepsAtOpen(
      world.adapter,
      world.dir,
      world.adapter.join(world.schemas, `${NFD}.contracts.json`),
    );
  });

  for (const kind of ['memory', 'disk'] as const) {
    it(`[${kind}] an NFD-named contracts file with no live entry stays too`, async () => {
      const world = await createWorld(kind);
      const project = await createProjectWithFiles(world, ['schemas/live.json']);

      await writeSchemaFile(world, `${NFD}.contracts.json`, contractsText('gone-id'));
      await writeSchemaFile(
        world,
        'live.contracts.json',
        contractsText(project.manifest.schemas[0]!.id),
      );
      unwrap(await openProject(world.adapter, world.dir));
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

describe('createSchema never takes a name whose contracts a live entry holds', () => {
  for (const held of ['schemas/orders', 'schemas/ORDERS']) {
    it(`entry "${held}" → new "Orders" is not schemas/orders.json`, async () => {
      const world = await createWorld('memory');
      let project = await createProjectWithFiles(world, [held]);

      project = unwrap(
        await createSchema({ adapter: world.adapter, project }, 'Orders', clockAt(LATER_DAY)),
      ).project;
      expect(project.manifest.schemas[1]!.file).toBe('schemas/orders-2.json');
    });
  }

  it('control: unrelated entry → new "Orders" is schemas/orders.json', async () => {
    const world = await createWorld('memory');
    let project = await createProjectWithFiles(world, ['schemas/billing.json']);

    project = unwrap(
      await createSchema({ adapter: world.adapter, project }, 'Orders', clockAt(LATER_DAY)),
    ).project;
    expect(project.manifest.schemas[1]!.file).toBe('schemas/orders.json');
  });
});

async function scripted() {
  const inner = new MemoryStorage();
  const storage = new ScriptedStorage(inner);

  await inner.mkdir('/w');
  let project = unwrap(await createProject(storage, { root: '/w', name: 'P' }, clockAt(FIRST_DAY)));

  project = unwrap(
    await createSchema({ adapter: storage, project }, 'A', clockAt(FIRST_DAY)),
  ).project;
  project = unwrap(
    await createSchema({ adapter: storage, project }, 'B', clockAt(FIRST_DAY)),
  ).project;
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

describe('saveContracts refuses a document of another schema', () => {
  for (const base of [unmarkedBase(docOf('sch_a')), { kind: 'absent' }] as const) {
    it(`base ${base.kind}: schema_mismatch, no read, no write, bytes the same`, async () => {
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
          clockAt(LATER_DAY),
        ),
      );

      expect(failure.code).toBe('schema_mismatch');
      expect(storage.log).toEqual([]);
      expect(await inner.readText(contractsPathA)).toBe(contractsText(firstId));
      expect(await inner.readText(projectJson)).toBe(projectJsonBefore);
    });
  }

  it('control: matching ids write', async () => {
    const { inner, storage, project, a: firstId, contractsPathA } = await scripted();
    const base = await readBase(inner, project, firstId);

    unwrap(
      await saveContracts(
        { adapter: storage, project },
        { schemaId: firstId, doc: docOf(firstId), base },
        clockAt(LATER_DAY),
      ),
    );
    expect(JSON.parse(await inner.readText(contractsPathA)).schemaId).toBe(firstId);
  });
});

describe('a NEWER file that appeared is never copied over nor replaced', () => {
  const cases = [
    { base: { kind: 'absent' } as const, label: 'absent' },
    { base: { kind: 'leftover', ownerId: 'gone' } as const, label: 'leftover' },
  ];

  for (const { base, label } of cases) {
    it(`base ${label}, formatVersion 2 appeared → newer_version; no ".bak"; contracts and project.json the same`, async () => {
      const { inner, storage, project, a: firstId, contractsPathA, projectJson } = await scripted();
      const newer = contractsText(firstId, 2);

      await inner.writeText(contractsPathA, newer);
      const projectJsonBefore = await inner.readText(projectJson);
      const listBefore = (await inner.list('/w/p/schemas')).map((entry) => entry.name).sort();
      const failure = errorOf(
        await saveContracts(
          { adapter: storage, project },
          { schemaId: firstId, doc: docOf(firstId), base },
          clockAt(LATER_DAY),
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

  it('newer file with an otherwise broken body (edges is an array) is still never replaced', async () => {
    const { inner, storage, project, a: firstId, contractsPathA } = await scripted();
    const newer = `{"formatVersion":2,"schemaId":${JSON.stringify(firstId)},"edges":[]}`;

    await inner.writeText(contractsPathA, newer);
    const result = await saveContracts(
      { adapter: storage, project },
      { schemaId: firstId, doc: docOf(firstId), base: { kind: 'absent' } },
      clockAt(LATER_DAY),
    );

    expect(result.ok).toBe(false);
    expect(await inner.readText(contractsPathA)).toBe(newer);
    expect(
      (await inner.list('/w/p/schemas')).some((entry) => entry.name.endsWith('.bak.json')),
    ).toBe(false);
  });

  it('boundary: base absent, own version 1 appeared → copy (byte for byte) at -less name, then write', async () => {
    const { inner, storage, project, a: firstId, contractsPathA } = await scripted();
    const own = contractsText(firstId, 1);

    await inner.writeText(contractsPathA, own);
    const written = unwrap(
      await saveContracts(
        { adapter: storage, project },
        { schemaId: firstId, doc: docOf(firstId), base: { kind: 'absent' } },
        clockAt(LATER_DAY),
      ),
    );

    expect(written.aside).toBe(`/w/p/schemas/a.contracts.${STAMP}.bak.json`);
    expect(await inner.readText(written.aside!)).toBe(own);
    expect(await inner.readText(contractsPathA)).not.toBe(own);
  });

  it('base leftover, a file of ANOTHER (gone) owner at version 1 appeared → copy then write', async () => {
    const { inner, storage, project, a: firstId, contractsPathA } = await scripted();
    const other = contractsText('someone-else', 1);

    await inner.writeText(contractsPathA, other);
    const written = unwrap(
      await saveContracts(
        { adapter: storage, project },
        { schemaId: firstId, doc: docOf(firstId), base: { kind: 'leftover', ownerId: 'gone' } },
        clockAt(LATER_DAY),
      ),
    );

    expect(await inner.readText(written.aside!)).toBe(other);
  });
});

describe('long s: APFS folds U+017F to s, the key NFC+toLowerCase does not', () => {
  it('[disk] probe: entry "schemas/ſ.json", contracts stored as "s.contracts.json" is read as ours (absent where the disk tells the names apart); open must keep it', async () => {
    const world = await createWorld('disk');
    const isFolding = await foldsNames(world.adapter, world.schemas, LONG_ESS);
    const project = await createProjectWithFiles(world, ['schemas/ſ.json']);
    const id = project.manifest.schemas[0]!.id;
    const contractsPath = path.join(world.schemas, 's.contracts.json');

    await fs.writeFile(contractsPath, contractsText(id));
    const before = unwrap(await loadContracts({ adapter: world.adapter, project }, id)).kind;

    unwrap(await openProject(world.adapter, world.dir));
    const after = unwrap(await loadContracts({ adapter: world.adapter, project }, id)).kind;

    expect({ before, after }).toEqual(
      isFolding ? { before: 'ours', after: 'ours' } : { before: 'absent', after: 'absent' },
    );
    expect(await fs.readFile(contractsPath, 'utf8')).toBe(contractsText(id));
  });

  it('[disk] control: the probe of "ſ" and "s" tells what the disk does (macOS default: one name)', async () => {
    const world = await createWorld('disk');

    expect(await foldsNames(world.adapter, world.schemas, LONG_ESS)).toBe(
      await mustFold(world.schemas, ...LONG_ESS),
    );
  });
});
