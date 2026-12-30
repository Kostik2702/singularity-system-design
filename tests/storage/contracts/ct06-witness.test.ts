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
const at = (iso: string) => ({ now: () => new Date(iso) });

function ok<T>(r: { ok: true; value: T } | { ok: false; error: unknown }): T {
  if (!r.ok) {
    throw new Error(`expected ok, got ${JSON.stringify(r.error)}`);
  }

  return r.value;
}

const cText = (schemaId: string, extra = '') =>
  `{\n  "formatVersion": 1,\n  "schemaId": ${JSON.stringify(schemaId)},\n  "edges": {\n    "e_1": [\n      {\n        "id": "c_1",\n        "form": "http",\n        "method": "GET",\n        "path": "/x${extra}"\n      }\n    ]\n  }\n}\n`;

interface World {
  b: Backend;
  a: StorageAdapter;
  dir: string;
  schemas: string;
}
const worlds: Backend[] = [];

afterEach(async () => {
  for (const b of worlds.splice(0)) {
    await b.cleanup();
  }
});

async function world(
  kind: 'memory' | 'disk',
  wrap?: (s: StorageAdapter) => StorageAdapter,
): Promise<World> {
  const b = await createBackend(kind, wrap);

  worlds.push(b);
  const p = ok(await createProject(b.adapter, { root: b.root, name: 'Proj' }, at(T0)));

  return { b, a: b.adapter, dir: p.dir, schemas: b.adapter.join(p.dir, 'schemas') };
}

async function manifest(
  w: World,
): Promise<{ schemas: Array<Record<string, unknown>> } & Record<string, unknown>> {
  return JSON.parse(await w.a.readText(w.a.join(w.dir, 'project.json')));
}

async function writeManifestRaw(w: World, m: unknown): Promise<void> {
  await w.a.writeText(w.a.join(w.dir, 'project.json'), JSON.stringify(m, null, 2) + '\n');
}

/** Adds schemas through the product, then rewrites their `file` fields by hand (as a person or agent would). */
async function projectWith(
  w: World,
  files: string[],
  writeS: boolean[] = files.map(() => true),
): Promise<Project> {
  let p = ok(await openProject(w.a, w.dir));

  for (let i = 0; i < files.length; i++) {
    p = ok(await createSchema({ adapter: w.a, project: p }, `S${i}`, at(T0))).project;
  }

  const m = await manifest(w);

  for (let i = 0; i < files.length; i++) {
    const old = m.schemas[i]!.file as string;
    const text = await w.a.readText(w.a.join(w.dir, old));

    await w.a.remove(w.a.join(w.dir, old));
    m.schemas[i]!.file = files[i];

    if (writeS[i]) {
      const segs = files[i]!.split('/');

      if (segs.length > 2) {
        await w.a.mkdir(w.a.join(w.dir, ...segs.slice(0, -1)));
      }

      await w.a.writeText(w.a.join(w.dir, ...segs), text);
    }
  }

  await writeManifestRaw(w, m);

  return ok(await openProject(w.a, w.dir));
}

const names = async (w: World, dir = w.schemas) => (await w.a.list(dir)).map((e) => e.name).sort();
const put = (w: World, name: string, text: string) =>
  w.a.writeText(w.a.join(w.schemas, name), text);

for (const kind of ['memory', 'disk'] as const) {
  describe(`[${kind}] witness K8.5`, () => {
    it('K8.5 Q: deleting entry "schemas/foo" must not remove the C that is also contractsFileOf of live "schemas/foo.json"', async () => {
      const w = await world(kind);
      const p = await projectWith(w, ['schemas/foo', 'schemas/foo.json']);
      const deadId = p.manifest.schemas[0]!.id;
      const liveId = p.manifest.schemas[1]!.id;

      await put(w, 'foo.contracts.json', cText(liveId));
      await expectNameKeepsAtDelete(w.a, p, deadId, w.a.join(w.schemas, 'foo.contracts.json'));

      // SSD-509: "foo" and "foo.json" share one C, so neither reads it while both are listed
      for (const [own, other] of [
        [liveId, deadId],
        [deadId, liveId],
      ] as const) {
        const refused = await loadContracts({ adapter: w.a, project: p }, own);

        expect(refused.ok).toBe(false);
        expect(!refused.ok && refused.error).toMatchObject({
          code: 'contracts_path_conflict',
          ownerId: other,
          clash: 'contracts',
        });
      }

      const after = ok(
        await deleteSchema({ adapter: w.a, project: p }, p.manifest.schemas[0]!.id, at(T1)),
      );

      // openProject keeps this file (condition c); deleteSchema should not be less careful than the cleanup
      expect((await names(w)).includes('foo.contracts.json')).toBe(true);
      expect(ok(await loadContracts({ adapter: w.a, project: after }, liveId)).kind).toBe('ours');
    });
  });
}

describe('witness K7.5', () => {
  it('K7.5 Q: entry "schemas/orders" (no .json) has C orders.contracts.json; a new "Orders" must not share it', async () => {
    const w = await world('memory');
    let p = await projectWith(w, ['schemas/orders']);

    p = ok(await createSchema({ adapter: w.a, project: p }, 'Orders', at(T1))).project;
    expect(p.manifest.schemas[1]!.file).not.toBe('schemas/orders.json');
  });
});

describe('K6.8 Unicode normalisation on the real disk', () => {
  // SSD-761: "the same answer before and after" also held where the disk tells the spellings apart (ext4: absent twice),
  // even with the file removed; the answer itself and the file are stated for either disk.
  const nfc = 'café';
  const nfd = 'café';
  const pair = [`${nfc}.contracts.json`, `${nfd}.contracts.json`] as const;

  it('entry "schemas/café.json" (NFC); C stored with an NFD name is the same file for the reader (absent where the disk tells the names apart) and must survive open', async () => {
    const w = await world('disk');
    const folds = await foldsNames(w.a, w.schemas, ...pair);
    const p = await projectWith(w, [`schemas/${nfc}.json`]);
    const id = p.manifest.schemas[0]!.id;
    const c = path.join(w.schemas, `${nfd}.contracts.json`);

    await fs.writeFile(c, cText(id));
    const before = ok(await loadContracts({ adapter: w.a, project: p }, id));

    expect(before.kind).toBe(folds ? 'ours' : 'absent');
    ok(await openProject(w.a, w.dir));
    const after = ok(await loadContracts({ adapter: w.a, project: p }, id));

    expect(after.kind).toBe(before.kind);
    expect(await fs.readFile(c, 'utf8')).toBe(cText(id));
  });
  it('control: the probe of the NFC and NFD names tells what the disk does (macOS default: one name)', async () => {
    const w = await world('disk');

    expect(await foldsNames(w.a, w.schemas, ...pair)).toBe(await mustFold(w.schemas, ...pair));
  });
});
