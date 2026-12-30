// Independent cases for contracts files: expected names are computed by hand, never taken from the code under test.
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import {
  createProject,
  createSchema,
  deleteSchema,
  loadContracts,
  openProject,
} from '@/storage/projects';
import { createBackend, type Backend } from '@tests/storage/support';
import { FIRST_DAY, LATER_DAY, clockAt } from '@/storage/testing/clock';
import { unwrap } from '@/storage/testing/results';
import { foldsNames, mustFold } from './fs-folds';
import { expectNameKeepsAtDelete } from './held-by-name';
import { writeSchemaFile } from './folder-world';
import { createProjectWithFiles } from './support';
import { listNames } from './list-names';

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
  describe(`[${kind}] two entries with one contracts file`, () => {
    it('deleting entry "schemas/foo" must not remove the contracts file that is also contractsFileOf of live "schemas/foo.json"', async () => {
      const world = await createWorld(kind);
      const project = await createProjectWithFiles(world, ['schemas/foo', 'schemas/foo.json']);
      const deadId = project.manifest.schemas[0]!.id;
      const liveId = project.manifest.schemas[1]!.id;

      await writeSchemaFile(world, 'foo.contracts.json', contractsText(liveId));
      await expectNameKeepsAtDelete(world.adapter, project, {
        schemaId: deadId,
        file: world.adapter.join(world.schemas, 'foo.contracts.json'),
      });

      // "foo" and "foo.json" share one contracts file, so neither reads it while both are listed.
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

      const after = unwrap(
        await deleteSchema(
          { adapter: world.adapter, project },
          project.manifest.schemas[0]!.id,
          clockAt(LATER_DAY),
        ),
      );

      // `openProject` keeps this file as the contracts of a live schema; `deleteSchema` must not be less careful
      expect((await listNames(world)).includes('foo.contracts.json')).toBe(true);
      expect(
        unwrap(await loadContracts({ adapter: world.adapter, project: after }, liveId)).kind,
      ).toBe('ours');
    });
  });
}

describe('a new name next to an entry without ".json"', () => {
  it('entry "schemas/orders" (no ".json") has the file orders.contracts.json; a new "Orders" must not share it', async () => {
    const world = await createWorld('memory');
    let project = await createProjectWithFiles(world, ['schemas/orders']);

    project = unwrap(
      await createSchema({ adapter: world.adapter, project }, 'Orders', clockAt(LATER_DAY)),
    ).project;
    expect(project.manifest.schemas[1]!.file).not.toBe('schemas/orders.json');
  });
});

describe('Unicode normalisation on the real disk', () => {
  // The answer is the same before and after even where the disk tells the spellings apart, so the file and the answer
  // are stated for either disk.
  const nfc = 'café';
  const nfd = 'café';
  const pair = [`${nfc}.contracts.json`, `${nfd}.contracts.json`] as const;

  it('entry "schemas/café.json" (NFC); contracts stored with an NFD name are the same file for the reader (absent where the disk tells the names apart) and must survive open', async () => {
    const world = await createWorld('disk');
    const isFolding = await foldsNames(world.adapter, world.schemas, pair);
    const project = await createProjectWithFiles(world, [`schemas/${nfc}.json`]);
    const id = project.manifest.schemas[0]!.id;
    const contractsPath = path.join(world.schemas, `${nfd}.contracts.json`);

    await fs.writeFile(contractsPath, contractsText(id));
    const before = unwrap(await loadContracts({ adapter: world.adapter, project }, id));

    expect(before.kind).toBe(isFolding ? 'ours' : 'absent');
    unwrap(await openProject(world.adapter, world.dir));
    const after = unwrap(await loadContracts({ adapter: world.adapter, project }, id));

    expect(after.kind).toBe(before.kind);
    expect(await fs.readFile(contractsPath, 'utf8')).toBe(contractsText(id));
  });

  it('control: the probe of the NFC and NFD names tells what the disk does (macOS default: one name)', async () => {
    const world = await createWorld('disk');

    expect(await foldsNames(world.adapter, world.schemas, pair)).toBe(
      await mustFold(world.schemas, ...pair),
    );
  });
});
