// SSD-497 (tester, T-full): independent cases for CT-06 (SSD-465). Expectations come from epic-plan ## CT-06,
// architecture 3.2.2 / 3.2.5 / 3.2.6 / 7.6 and hand-computed names; never from the code under test.
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import type { Project } from '@/common/types/storage/project';
import {
  createProject,
  createSchema,
  deleteSchema,
  loadContracts,
  openProject,
} from '@/storage/projects';
import { createBackend, type Backend } from '@tests/storage/support';
import { foldsNames, mustFold } from './fs-folds';
import { expectNameKeepsAtDelete } from './held-by-name';

const T0 = '2026-01-01T00:00:00.000Z';
const T1 = '2026-12-18T10:20:30.456Z';

function at(iso: string) {
  return { now: () => new Date(iso) };
}

function ok<Value>(result: { ok: true; value: Value } | { ok: false; error: unknown }): Value {
  if (!result.ok) {
    throw new Error(`expected ok, got ${JSON.stringify(result.error)}`);
  }

  return result.value;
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
  describe(`[${kind}] witness K8.5`, () => {
    it('K8.5 Q: deleting entry "schemas/foo" must not remove the C that is also contractsFileOf of live "schemas/foo.json"', async () => {
      const world = await createWorld(kind);
      const project = await projectWith(world, ['schemas/foo', 'schemas/foo.json']);
      const deadId = project.manifest.schemas[0]!.id;
      const liveId = project.manifest.schemas[1]!.id;

      await put(world, 'foo.contracts.json', contractsText(liveId));
      await expectNameKeepsAtDelete(
        world.adapter,
        project,
        deadId,
        world.adapter.join(world.schemas, 'foo.contracts.json'),
      );

      // SSD-509: "foo" and "foo.json" share one C, so neither reads it while both are listed
      for (const [own, other] of [
        [liveId, deadId],
        [deadId, liveId],
      ] as const) {
        const refused = await loadContracts({ adapter: world.adapter, project }, own);

        expect(refused.ok).toBe(false);
        expect(!refused.ok && refused.error).toMatchObject({
          code: 'contracts_path_conflict',
          ownerId: other,
          clash: 'contracts',
        });
      }

      const after = ok(
        await deleteSchema(
          { adapter: world.adapter, project },
          project.manifest.schemas[0]!.id,
          at(T1),
        ),
      );

      // openProject keeps this file (condition c); deleteSchema should not be less careful than the cleanup
      expect((await names(world)).includes('foo.contracts.json')).toBe(true);
      expect(ok(await loadContracts({ adapter: world.adapter, project: after }, liveId)).kind).toBe(
        'ours',
      );
    });
  });
}

describe('witness K7.5', () => {
  it('K7.5 Q: entry "schemas/orders" (no .json) has C orders.contracts.json; a new "Orders" must not share it', async () => {
    const world = await createWorld('memory');
    let project = await projectWith(world, ['schemas/orders']);

    project = ok(await createSchema({ adapter: world.adapter, project }, 'Orders', at(T1))).project;
    expect(project.manifest.schemas[1]!.file).not.toBe('schemas/orders.json');
  });
});

describe('K6.8 Unicode normalisation on the real disk', () => {
  // SSD-761: "the same answer before and after" also held where the disk tells the spellings apart (ext4: absent twice),
  // even with the file removed; the answer itself and the file are stated for either disk.
  const nfc = 'café';
  const nfd = 'café';
  const pair = [`${nfc}.contracts.json`, `${nfd}.contracts.json`] as const;

  it('entry "schemas/café.json" (NFC); C stored with an NFD name is the same file for the reader (absent where the disk tells the names apart) and must survive open', async () => {
    const world = await createWorld('disk');
    const folds = await foldsNames(world.adapter, world.schemas, ...pair);
    const project = await projectWith(world, [`schemas/${nfc}.json`]);
    const id = project.manifest.schemas[0]!.id;
    const contractsPath = path.join(world.schemas, `${nfd}.contracts.json`);

    await fs.writeFile(contractsPath, contractsText(id));
    const before = ok(await loadContracts({ adapter: world.adapter, project }, id));

    expect(before.kind).toBe(folds ? 'ours' : 'absent');
    ok(await openProject(world.adapter, world.dir));
    const after = ok(await loadContracts({ adapter: world.adapter, project }, id));

    expect(after.kind).toBe(before.kind);
    expect(await fs.readFile(contractsPath, 'utf8')).toBe(contractsText(id));
  });
  it('control: the probe of the NFC and NFD names tells what the disk does (macOS default: one name)', async () => {
    const world = await createWorld('disk');

    expect(await foldsNames(world.adapter, world.schemas, ...pair)).toBe(
      await mustFold(world.schemas, ...pair),
    );
  });
});
