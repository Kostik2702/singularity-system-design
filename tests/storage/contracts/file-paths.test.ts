// Expected names are computed by hand, never taken from the code under test. NFC/NFD cases run on the real disk.
// See docs/code/storage.md, "File names and owners".
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import type { Project } from '@/common/types/storage/projects/project';
import {
  createSchema,
  createProject,
  deleteSchema,
  loadContracts,
  openProject,
  saveContracts,
  setAsideContracts,
} from '@/storage/projects';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { createBackend, type Backend } from '@tests/storage/support';
import { FIRST_DAY, LATER_DAY, clockAt } from '@/storage/testing/clock';
import { unwrap } from '@/storage/testing/results';
import { unmarkedBase } from '@/storage/testing/contracts-base';
import { foldsNames, mustFold } from './fs-folds';
import { expectNameKeepsAtDelete, expectNameKeepsAtOpen } from './held-by-name';
import { createHttpDoc } from './support';
import { writeSchemaFile } from './folder-world';
import { listNames } from './list-names';

const STAMP = '20261218T102030Z'; // Typed by hand from the time of the test clock

const NFC = 'café';
const NFD = 'café';

function error(result: { ok: boolean }): { code: string; path?: string; schemaId?: string } {
  if (result.ok) {
    throw new Error(`expected error, got ${JSON.stringify(result)}`);
  }

  return (result as unknown as { error: { code: string; path?: string; schemaId?: string } }).error;
}

function contractsText(schemaId: string, tag = '') {
  return `{\n  "formatVersion": 1,\n  "schemaId": ${JSON.stringify(schemaId)},\n  "edges": {\n    "e_1": [\n      {\n        "id": "c_1",\n        "form": "http",\n        "method": "GET",\n        "path": "/x${tag}"\n      }\n    ]\n  }\n}\n`;
}

interface World {
  adapter: StorageAdapter;
  storage: ScriptedStorage;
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
  let scriptedStorage!: ScriptedStorage;
  const backend = await createBackend(kind, (storage) => {
    scriptedStorage = new ScriptedStorage(storage);

    return scriptedStorage;
  });

  worlds.push(backend);
  const project = unwrap(
    await createProject(backend.adapter, { root: backend.root, name: 'Proj' }, clockAt(FIRST_DAY)),
  );

  return {
    adapter: backend.adapter,
    storage: scriptedStorage,
    dir: project.dir,
    schemas: backend.adapter.join(project.dir, 'schemas'),
  };
}

function projectJsonPath(world: World) {
  return world.adapter.join(world.dir, 'project.json');
}

/** Schemas made through the product, then their `file` fields rewritten by hand (a person or an agent). */
async function projectWith(world: World, files: string[]): Promise<Project> {
  let project = unwrap(await openProject(world.adapter, world.dir));

  for (let i = 0; i < files.length; i++) {
    project = unwrap(
      await createSchema({ adapter: world.adapter, project }, `S${i}`, clockAt(FIRST_DAY)),
    ).project;
  }

  const manifest = JSON.parse(await world.adapter.readText(projectJsonPath(world)));

  for (let i = 0; i < files.length; i++) {
    const old = manifest.schemas[i].file as string;
    const text = await world.adapter.readText(world.adapter.join(world.dir, old));

    await world.adapter.remove(world.adapter.join(world.dir, old));
    manifest.schemas[i].file = files[i];
    const segs = files[i]!.split('/');

    if (segs.length > 2) {
      await world.adapter.mkdir(world.adapter.join(world.dir, ...segs.slice(0, -1)));
    }

    await world.adapter.writeText(world.adapter.join(world.dir, ...segs), text);
  }

  await world.adapter.writeText(projectJsonPath(world), `${JSON.stringify(manifest, null, 2)}\n`);

  return unwrap(await openProject(world.adapter, world.dir));
}

async function has(world: World, name: string) {
  return (await listNames(world)).some(
    (fileName) => fileName.normalize('NFC').toLowerCase() === name.normalize('NFC').toLowerCase(),
  );
}

const CAFE = [`${NFC}.contracts.json`, `${NFD}.contracts.json`] as const;

function raw(world: World, name: string) {
  return fs.writeFile(path.join(world.schemas, name), '');
}

// `deleteSchema` never removes a path that a live schema holds, its file or its contracts file
for (const kind of ['memory', 'disk'] as const) {
  describe(`[${kind}] (A) deleteSchema`, () => {
    it('entries a.json + a: the contracts file belongs to "a" (no ".json"); both refused while paired, deleting a.json keeps it', async () => {
      const world = await createWorld(kind);
      const project = await projectWith(world, ['schemas/a.json', 'schemas/a']);
      const dead = project.manifest.schemas[0]!.id;
      const live = project.manifest.schemas[1]!.id;

      await writeSchemaFile(world, 'a.contracts.json', contractsText(live));

      // Two entries share one contracts file, so neither reads it: the deletion goes without loading by the pair.
      for (const [own, other] of [
        [live, dead],
        [dead, live],
      ] as const) {
        expect(error(await loadContracts({ adapter: world.adapter, project }, own))).toMatchObject({
          code: 'contracts_path_conflict',
          ownerId: other,
          clash: 'contracts',
        });
      }

      await expectNameKeepsAtDelete(world.adapter, project, {
        schemaId: dead,
        file: world.adapter.join(world.schemas, 'a.contracts.json'),
      });
      const after = unwrap(
        await deleteSchema(
          { adapter: world.adapter, project },
          project.manifest.schemas[0]!.id,
          clockAt(LATER_DAY),
        ),
      );

      expect(await listNames(world)).toEqual(['a', 'a.contracts.json']);
      expect(
        unwrap(await loadContracts({ adapter: world.adapter, project: after }, live)).kind,
      ).toBe('ours');
    });

    it('entries a.json + a: the contracts file belongs to a.json; deleting "a" keeps it', async () => {
      const world = await createWorld(kind);
      const project = await projectWith(world, ['schemas/a.json', 'schemas/a']);
      const live = project.manifest.schemas[0]!.id;

      await writeSchemaFile(world, 'a.contracts.json', contractsText(live));
      const file = world.adapter.join(world.schemas, 'a.contracts.json');

      await expectNameKeepsAtDelete(world.adapter, project, {
        schemaId: project.manifest.schemas[1]!.id,
        file,
      });
      const after = unwrap(
        await deleteSchema(
          { adapter: world.adapter, project },
          project.manifest.schemas[1]!.id,
          clockAt(LATER_DAY),
        ),
      );

      expect(await listNames(world)).toEqual(['a.contracts.json', 'a.json']);
      expect(
        unwrap(await loadContracts({ adapter: world.adapter, project: after }, live)).kind,
      ).toBe('ours');
    });

    it('control: the only schema a.json, its contracts file is removed with it', async () => {
      const world = await createWorld(kind);
      const project = await projectWith(world, ['schemas/a.json']);

      await writeSchemaFile(
        world,
        'a.contracts.json',
        contractsText(project.manifest.schemas[0]!.id),
      );
      unwrap(
        await deleteSchema(
          { adapter: world.adapter, project },
          project.manifest.schemas[0]!.id,
          clockAt(LATER_DAY),
        ),
      );
      expect(await listNames(world)).toEqual([]);
    });

    it('control: a neighbour "b" that does not share the path does not keep a.contracts.json', async () => {
      const world = await createWorld(kind);
      const project = await projectWith(world, ['schemas/a.json', 'schemas/b']);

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
      unwrap(
        await deleteSchema(
          { adapter: world.adapter, project },
          project.manifest.schemas[0]!.id,
          clockAt(LATER_DAY),
        ),
      );
      expect(await listNames(world)).toEqual(['b', 'b.contracts.json']);
    });
  });
}

describe('[disk APFS] (A/E) deleteSchema by the NFC + case key', () => {
  it('entries "schemas/A" + "schemas/a.json": deleting a.json keeps A.contracts.json (same file)', async () => {
    const world = await createWorld('disk');
    const project = await projectWith(world, ['schemas/a.json', 'schemas/A']);
    const live = project.manifest.schemas[1]!.id;

    await writeSchemaFile(world, 'A.contracts.json', contractsText(live));
    const file = world.adapter.join(world.schemas, 'A.contracts.json');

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

    expect(await has(world, 'a.contracts.json')).toBe(true);
    expect(unwrap(await loadContracts({ adapter: world.adapter, project: after }, live)).kind).toBe(
      'ours',
    );
  });

  it('entries café.json (NFC) + café (NFD): both refused while paired, deleting the NFC one keeps the contracts of the NFD one', async () => {
    const world = await createWorld('disk');
    const project = await projectWith(world, [`schemas/${NFC}.json`, `schemas/${NFD}`]);
    const dead = project.manifest.schemas[0]!.id;
    const live = project.manifest.schemas[1]!.id;

    await fs.writeFile(path.join(world.schemas, `${NFD}.contracts.json`), contractsText(live));

    // One contracts file for the NFC and the NFD entry, so neither reads it.
    for (const [own, other] of [
      [live, dead],
      [dead, live],
    ] as const) {
      expect(error(await loadContracts({ adapter: world.adapter, project }, own))).toMatchObject({
        code: 'contracts_path_conflict',
        ownerId: other,
        clash: 'contracts',
      });
    }

    const file = world.adapter.join(world.schemas, `${NFD}.contracts.json`);

    await expectNameKeepsAtDelete(world.adapter, project, { schemaId: dead, file });
    const after = unwrap(
      await deleteSchema(
        { adapter: world.adapter, project },
        project.manifest.schemas[0]!.id,
        clockAt(LATER_DAY),
      ),
    );

    expect(await has(world, `${NFC}.contracts.json`)).toBe(true);
    expect(unwrap(await loadContracts({ adapter: world.adapter, project: after }, live)).kind).toBe(
      'ours',
    );
  });
});

// Where the store tells the two spellings apart (ext4; memory always) the NFD file is not the contracts of the NFC
// entry. The deletion removes only the paths of the schema, so that file stays byte for byte, after the next open too.
for (const kind of ['memory', 'disk'] as const) {
  describe(`[${kind}] NFC entry, NFD-named contracts file`, () => {
    it("control: café.json alone (NFC entry, NFD-named contracts): deletion removes them (another name's file stays, after open too)", async () => {
      const world = await createWorld(kind);
      const isFolding = await foldsNames(world.adapter, world.schemas, CAFE);
      const project = await projectWith(world, [`schemas/${NFC}.json`]);
      const text = contractsText(project.manifest.schemas[0]!.id);

      await writeSchemaFile(world, `${NFD}.contracts.json`, text);
      unwrap(
        await deleteSchema(
          { adapter: world.adapter, project },
          project.manifest.schemas[0]!.id,
          clockAt(LATER_DAY),
        ),
      );
      const left = await Promise.all(
        (await listNames(world)).map(async (fileName) => [
          fileName,
          await world.adapter.readText(world.adapter.join(world.schemas, fileName)),
        ]),
      );

      expect(left).toEqual(isFolding ? [] : [[`${NFD}.contracts.json`, text]]);
      unwrap(await openProject(world.adapter, world.dir));
      expect(await listNames(world)).toEqual(left.map(([fileName]) => fileName));
    });
  });
}

describe('[disk] control of the probe', () => {
  it('foldsNames of the NFC and NFD names tells what the disk does (macOS default: one name)', async () => {
    const world = await createWorld('disk');

    expect(await foldsNames(world.adapter, world.schemas, CAFE)).toBe(
      await mustFold(world.schemas, ...CAFE),
    );
  });
});

describe('[disk APFS] openProject', () => {
  it('entry NFD, contracts stored NFC: survives open (ours; absent where the disk tells the names apart)', async () => {
    const world = await createWorld('disk');
    const isFolding = await foldsNames(world.adapter, world.schemas, CAFE);
    const kind = isFolding ? 'ours' : 'absent';
    const project = await projectWith(world, [`schemas/${NFD}.json`]);
    const id = project.manifest.schemas[0]!.id;
    const contractsPath = path.join(world.schemas, `${NFC}.contracts.json`);

    await fs.writeFile(contractsPath, contractsText(id));
    expect(unwrap(await loadContracts({ adapter: world.adapter, project }, id)).kind).toBe(kind);
    const reopened = unwrap(await openProject(world.adapter, world.dir));

    expect(
      unwrap(await loadContracts({ adapter: world.adapter, project: reopened }, id)).kind,
    ).toBe(kind);
    expect(await fs.readFile(contractsPath, 'utf8')).toBe(contractsText(id));
    await expectNameKeepsAtOpen(world.adapter, world.dir, contractsPath);
  });

  it('contracts of a non-ASCII schema that is not in the project (no entry, no schema file) stay', async () => {
    const world = await createWorld('disk');

    await projectWith(world, ['schemas/keep.json']);
    await fs.writeFile(
      path.join(world.schemas, `${NFD}.contracts.json`),
      contractsText('sch_gone'),
    );
    unwrap(await openProject(world.adapter, world.dir));
    expect(await has(world, `${NFC}.contracts.json`)).toBe(true);
    expect(await listNames(world)).toHaveLength(2);
    const contractsPath = path.join(world.schemas, `${NFD}.contracts.json`);

    expect(await fs.readFile(contractsPath, 'utf8')).toBe(contractsText('sch_gone'));
  });

  it('schema file "café.json" on disk in NFD (no entry), contracts named NFC → kept', async () => {
    const world = await createWorld('disk');

    await projectWith(world, ['schemas/keep.json']);
    await raw(world, `${NFD}.json`);
    await fs.writeFile(path.join(world.schemas, `${NFC}.contracts.json`), contractsText('sch_x'));
    unwrap(await openProject(world.adapter, world.dir));
    expect(await has(world, `${NFC}.contracts.json`)).toBe(true);
  });

  it('entry at "schemas/café.json" (NFD), the contracts file is NFC "café.contracts.json" of another id → kept', async () => {
    const world = await createWorld('disk');

    await projectWith(world, [`schemas/${NFD}.json`]);
    // The schema file was written under NFD; the contracts belong to someone else and are still not removed.
    await fs.writeFile(
      path.join(world.schemas, `${NFC}.contracts.json`),
      contractsText('sch_other'),
    );
    unwrap(await openProject(world.adapter, world.dir));
    expect(await has(world, `${NFC}.contracts.json`)).toBe(true);
  });
});

for (const kind of ['memory', 'disk'] as const) {
  describe(`[${kind}] createSchema`, () => {
    for (const entry of ['schemas/orders', 'schemas/ORDERS', 'schemas/Orders.json']) {
      it(`entry "${entry}": new "Orders" does not get orders.json`, async () => {
        const world = await createWorld(kind);
        let project = await projectWith(world, [entry]);

        project = unwrap(
          await createSchema({ adapter: world.adapter, project }, 'Orders', clockAt(LATER_DAY)),
        ).project;
        const file = project.manifest.schemas[1]!.file;

        expect(file.toLowerCase()).not.toBe('schemas/orders.json');
        expect(file).toMatch(/^schemas\/orders-\d+\.json$/);
      });
    }

    it('control: entry "schemas/other" → new "Orders" gets schemas/orders.json', async () => {
      const world = await createWorld(kind);
      let project = await projectWith(world, ['schemas/other']);

      project = unwrap(
        await createSchema({ adapter: world.adapter, project }, 'Orders', clockAt(LATER_DAY)),
      ).project;
      expect(project.manifest.schemas[1]!.file).toBe('schemas/orders.json');
    });
  });
}

for (const kind of ['memory', 'disk'] as const) {
  describe(`[${kind}] nested entry "schemas/sub/orders" vs new top-level "orders.json"`, () => {
    it('both contracts files live side by side through save, open, delete of either', async () => {
      const world = await createWorld(kind);
      let project = await projectWith(world, ['schemas/sub/orders']);
      const nested = project.manifest.schemas[0]!.id;

      await world.adapter.writeText(
        world.adapter.join(world.schemas, 'sub', 'orders.contracts.json'),
        contractsText(nested, 'N'),
      );
      project = unwrap(
        await createSchema({ adapter: world.adapter, project }, 'Orders', clockAt(LATER_DAY)),
      ).project;
      const top = project.manifest.schemas[1]!;

      expect(top.file).toBe('schemas/orders.json');
      unwrap(
        await saveContracts(
          { adapter: world.adapter, project },
          { schemaId: top.id, doc: createHttpDoc(top.id, 'T'), base: { kind: 'absent' } },
          clockAt(LATER_DAY),
        ),
      );
      project = unwrap(await openProject(world.adapter, world.dir));
      const loaded = unwrap(await loadContracts({ adapter: world.adapter, project }, nested));
      const loadedTop = unwrap(await loadContracts({ adapter: world.adapter, project }, top.id));

      expect([loaded.kind, loadedTop.kind]).toEqual(['ours', 'ours']);
      expect(
        (loaded as unknown as { doc: { edges: { e_1: { path: string }[] } } }).doc.edges.e_1[0]!
          .path,
      ).toBe('/xN');
      await expectNameKeepsAtOpen(
        world.adapter,
        world.dir,
        world.adapter.join(world.schemas, 'orders.contracts.json'),
      );
      const projectAfterDelete = unwrap(
        await deleteSchema({ adapter: world.adapter, project }, top.id, clockAt(LATER_DAY)),
      );

      expect(
        unwrap(await loadContracts({ adapter: world.adapter, project: projectAfterDelete }, nested))
          .kind,
      ).toBe('ours');
    });

    it('delete the nested one: the top-level contracts stay', async () => {
      const world = await createWorld(kind);
      let project = await projectWith(world, ['schemas/sub/orders']);
      const nested = project.manifest.schemas[0]!.id;

      project = unwrap(
        await createSchema({ adapter: world.adapter, project }, 'Orders', clockAt(LATER_DAY)),
      ).project;
      const top = project.manifest.schemas[1]!.id;

      project = unwrap(
        await saveContracts(
          { adapter: world.adapter, project },
          { schemaId: top, doc: createHttpDoc(top), base: { kind: 'absent' } },
          clockAt(LATER_DAY),
        ),
      ).project;
      unwrap(await deleteSchema({ adapter: world.adapter, project }, nested, clockAt(LATER_DAY)));
      project = unwrap(await openProject(world.adapter, world.dir));
      expect(unwrap(await loadContracts({ adapter: world.adapter, project }, top)).kind).toBe(
        'ours',
      );
      await expectNameKeepsAtOpen(
        world.adapter,
        world.dir,
        world.adapter.join(world.schemas, 'orders.contracts.json'),
      );
    });
  });
}

describe('saveContracts schema_mismatch', () => {
  for (const base of [
    unmarkedBase(createHttpDoc('sch_a')),
    { kind: 'absent' },
    { kind: 'leftover', ownerId: 'sch_gone' },
  ] as const) {
    it(`base ${base.kind}: refused, the adapter log is empty, bytes unchanged`, async () => {
      const world = await createWorld('memory');
      const project = await projectWith(world, ['schemas/a.json', 'schemas/b.json']);
      const [first, second] = [project.manifest.schemas[0]!.id, project.manifest.schemas[1]!.id];

      await writeSchemaFile(world, 'a.contracts.json', contractsText(first));
      const projectJson = await world.adapter.readText(projectJsonPath(world));

      world.storage.log.length = 0;
      const result = await saveContracts(
        { adapter: world.adapter, project },
        { schemaId: first, doc: createHttpDoc(second), base },
        clockAt(LATER_DAY),
      );
      const failure = error(result);

      expect(failure.code).toBe('schema_mismatch');
      expect(world.storage.log).toEqual([]);
      expect(
        await world.adapter.readText(world.adapter.join(world.schemas, 'a.contracts.json')),
      ).toBe(contractsText(first));
      expect(await world.adapter.readText(projectJsonPath(world))).toBe(projectJson);
      expect(await listNames(world)).toEqual(['a.contracts.json', 'a.json', 'b.json']);
    });
  }

  it('control: the same document with the right id is written', async () => {
    const world = await createWorld('memory');
    const project = await projectWith(world, ['schemas/a.json']);
    const schemaId = project.manifest.schemas[0]!.id;

    world.storage.log.length = 0;
    unwrap(
      await saveContracts(
        { adapter: world.adapter, project },
        { schemaId, doc: createHttpDoc(schemaId), base: unmarkedBase(createHttpDoc(schemaId)) },
        clockAt(LATER_DAY),
      ),
    );
    expect(
      world.storage.log.some(
        (call) => call.op === 'writeText' && call.path.endsWith('a.contracts.json'),
      ),
    ).toBe(true);
  });
});

// A newer version that appeared is refused; a file of our version is copied and written over
describe('saveContracts with a file that appeared', () => {
  const newer = (id: string) => `{"formatVersion":2,"schemaId":${JSON.stringify(id)},"edges":{}}`;

  async function setup() {
    const world = await createWorld('memory');
    const project = await projectWith(world, ['schemas/a.json', 'schemas/b.json']);

    return {
      world,
      project,
      firstId: project.manifest.schemas[0]!.id,
      secondId: project.manifest.schemas[1]!.id,
    };
  }

  const cases = [
    ['absent', { kind: 'absent' }, (schemaId: string) => newer(schemaId)],
    [
      'leftover (other owner)',
      { kind: 'leftover', ownerId: 'sch_gone' },
      (schemaId: string) => newer(schemaId),
    ],
    [
      'leftover of the SAME owner in a newer version',
      { kind: 'leftover', ownerId: 'sch_gone' },
      () => newer('sch_gone'),
    ],
    [
      'newer with an unknown body',
      { kind: 'absent' },
      () => '{"formatVersion":3,"whatever":[1,2]}',
    ],
  ] as const;

  for (const [label, base, text] of cases) {
    it(`${label}: newer_version, no copy, no write, project.json unchanged`, async () => {
      const { world, project, firstId } = await setup();
      const content = text(firstId);

      await writeSchemaFile(world, 'a.contracts.json', content);
      const projectJson = await world.adapter.readText(projectJsonPath(world));
      const before = await listNames(world);

      world.storage.log.length = 0;
      const failure = error(
        await saveContracts(
          { adapter: world.adapter, project },
          { schemaId: firstId, doc: createHttpDoc(firstId), base },
          clockAt(LATER_DAY),
        ),
      );

      expect(failure.code).toBe('newer_version');
      expect(world.storage.log.filter((call) => call.op === 'writeText')).toEqual([]);
      expect(
        await world.adapter.readText(world.adapter.join(world.schemas, 'a.contracts.json')),
      ).toBe(content);
      expect(await world.adapter.readText(projectJsonPath(world))).toBe(projectJson);
      expect(await listNames(world)).toEqual(before);
    });
  }

  it('control: absent base, an own-version file of another live schema appeared → copy (-free name) + write', async () => {
    const { world, project, firstId, secondId } = await setup();

    await writeSchemaFile(world, 'a.contracts.json', contractsText(secondId, 'B'));
    const written = unwrap(
      await saveContracts(
        { adapter: world.adapter, project },
        { schemaId: firstId, doc: createHttpDoc(firstId), base: { kind: 'absent' } },
        clockAt(LATER_DAY),
      ),
    );

    expect(written.aside).toBe(world.adapter.join(world.schemas, `a.contracts.${STAMP}.bak.json`));
    expect(await world.adapter.readText(written.aside!)).toBe(contractsText(secondId, 'B'));
    expect(
      unwrap(await loadContracts({ adapter: world.adapter, project: written.project }, firstId))
        .kind,
    ).toBe('ours');
  });

  it('boundary formatVersion 1 with the same owner as leftover → copy, then written', async () => {
    const { world, project, firstId } = await setup();

    await writeSchemaFile(world, 'a.contracts.json', contractsText('sch_gone'));
    const written = unwrap(
      await saveContracts(
        { adapter: world.adapter, project },
        {
          schemaId: firstId,
          doc: createHttpDoc(firstId),
          base: { kind: 'leftover', ownerId: 'sch_gone' },
        },
        clockAt(LATER_DAY),
      ),
    );

    expect(written.aside).toBe(world.adapter.join(world.schemas, `a.contracts.${STAMP}.bak.json`));
    expect(await world.adapter.readText(written.aside!)).toBe(contractsText('sch_gone'));
    expect(
      unwrap(await loadContracts({ adapter: world.adapter, project: written.project }, firstId))
        .kind,
    ).toBe('ours');
  });

  it('setAsideContracts still refuses a newer file (no copy, no write)', async () => {
    const { world, project, firstId } = await setup();

    await writeSchemaFile(world, 'a.contracts.json', newer(firstId));
    const before = await listNames(world);

    expect(
      error(
        await setAsideContracts({ adapter: world.adapter, project }, firstId, clockAt(LATER_DAY)),
      ).code,
    ).toBe('newer_version');
    expect(await listNames(world)).toEqual(before);
  });
});

describe('copy names', () => {
  it('saveContracts: base name taken (only it) → exactly -2', async () => {
    const world = await createWorld('memory');
    const project = await projectWith(world, ['schemas/a.json']);
    const schemaId = project.manifest.schemas[0]!.id;

    await writeSchemaFile(world, `a.contracts.${STAMP}.bak.json`, 'old');
    await writeSchemaFile(world, 'a.contracts.json', '{broken');
    const written = unwrap(
      await saveContracts(
        { adapter: world.adapter, project },
        { schemaId, doc: createHttpDoc(schemaId), base: { kind: 'absent' } },
        clockAt(LATER_DAY),
      ),
    );

    expect(written.aside).toBe(
      world.adapter.join(world.schemas, `a.contracts.${STAMP}-2.bak.json`),
    );
  });
});
