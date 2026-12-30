// SSD-664 (tester, T-full) for SSD-509: two entries of project.json whose contracts files are one file (C).
// Expectations come from the SSD-509 criteria, the lead's decision (both refused, before any read or write, whatever
// the order of schemas[]) and hand-computed paths; never from the code under test. Disk = NodeFsAdapter on APFS.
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
  saveContracts,
  setAsideContracts,
} from '@/storage/projects';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { createBackend, type Backend } from '@tests/storage/support';
import { mustFold } from './fs-folds';
import { expectNameKeepsAtDelete, expectNameKeepsAtOpen } from './held-by-name';

const T0 = '2026-01-01T00:00:00.000Z';
const T1 = '2026-12-18T10:20:30.456Z';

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

type Errors = {
  code: string;
  path?: string;
  ownerId?: string;
  ownerName?: string;
  clash?: string;
  ownerFile?: string;
};

function error(result: { ok: boolean }): Errors {
  if (result.ok) {
    throw new Error(`expected error, got ${JSON.stringify(result)}`);
  }

  return (result as unknown as { error: Errors }).error;
}

function contractsText(schemaId: string, tag = '') {
  return `{\n  "formatVersion": 1,\n  "schemaId": ${JSON.stringify(schemaId)},\n  "edges": {\n    "e_1": [\n      {\n        "id": "c_1",\n        "form": "http",\n        "method": "GET",\n        "path": "/x${tag}"\n      }\n    ]\n  }\n}\n`;
}

function docOf(schemaId: string, tag = 'n') {
  return {
    formatVersion: 1,
    schemaId,
    edges: { e_1: [{ id: 'c_1', form: 'http', method: 'GET', path: `/x${tag}` }] },
  } as never;
}

interface World {
  backend: Backend;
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
  const project = ok(
    await createProject(backend.adapter, { root: backend.root, name: 'Proj' }, at(T0)),
  );

  return {
    backend,
    adapter: backend.adapter,
    storage: scriptedStorage,
    dir: project.dir,
    schemas: backend.adapter.join(project.dir, 'schemas'),
  };
}

function projectJsonPath(world: World) {
  return world.adapter.join(world.dir, 'project.json');
}

/** Schemas made through the product (names S0, S1, ...), then their `file` fields rewritten by hand. */
async function projectWith(world: World, files: string[]): Promise<Project> {
  let project = ok(await openProject(world.adapter, world.dir));

  for (let i = 0; i < files.length; i++) {
    project = ok(await createSchema({ adapter: world.adapter, project }, `S${i}`, at(T0))).project;
  }

  const manifest = JSON.parse(await world.adapter.readText(projectJsonPath(world)));

  for (let i = 0; i < files.length; i++) {
    const old = manifest.schemas[i].file as string;
    const text = await world.adapter.readText(world.adapter.join(world.dir, old));

    await world.adapter.remove(world.adapter.join(world.dir, old));
    manifest.schemas[i].file = files[i];
    const segs = files[i]!.split('/');

    if (segs.length > 2 || segs[0] !== 'schemas') {
      await world.adapter.mkdir(world.adapter.join(world.dir, ...segs.slice(0, -1)));
    }

    await world.adapter.writeText(world.adapter.join(world.dir, ...segs), text);
  }

  await world.adapter.writeText(projectJsonPath(world), JSON.stringify(manifest, null, 2) + '\n');

  return ok(await openProject(world.adapter, world.dir));
}

/** Every file of the project folder with its text: the oracle of "nothing read into a write, nothing new". */
function snapshot(world: World) {
  return world.backend.tree(world.dir);
}

/** Storage calls that touch the disk (join is not logged). */
function io(world: World) {
  return world.storage.log.map((call) => `${call.op} ${call.path}`);
}

/** Every operation on C for one id: all must be refused. */
async function allOps(world: World, project: Project, id: string) {
  return [
    await loadContracts({ adapter: world.adapter, project }, id),
    await saveContracts(
      { adapter: world.adapter, project },
      { schemaId: id, doc: docOf(id), base: { kind: 'ours' } },
      at(T1),
    ),
    await saveContracts(
      { adapter: world.adapter, project },
      { schemaId: id, doc: docOf(id), base: { kind: 'absent' } },
      at(T1),
    ),
    await saveContracts(
      { adapter: world.adapter, project },
      { schemaId: id, doc: docOf(id), base: { kind: 'leftover', ownerId: 'sch_gone' } },
      at(T1),
    ),
    await setAsideContracts({ adapter: world.adapter, project }, id, at(T1)),
  ];
}

// pairs whose contracts files are one name by hand: stem + ".contracts.json", folded NFC + case (ß = ss on APFS)
const PAIRS: Array<[string, string, string, Array<'memory' | 'disk'>]> = [
  ['C1 a.json + a', 'schemas/a.json', 'schemas/a', ['memory', 'disk']],
  ['C2 straße.json + strasse', 'schemas/straße.json', 'schemas/strasse', ['memory', 'disk']],
  ['C3 STRAẞE.json + strasse', 'schemas/STRAẞE.json', 'schemas/strasse', ['memory', 'disk']],
  ['C4 café.json NFC + café NFD', `schemas/${NFC}.json`, `schemas/${NFD}`, ['memory', 'disk']],
  ['C5 A + a.json', 'schemas/A', 'schemas/a.json', ['memory', 'disk']],
];

function contractsPathOf(file: string) {
  return file.replace(/\.json$/, '') + '.contracts.json';
}

for (const [label, fileA, fileB, kinds] of PAIRS) {
  for (const kind of kinds) {
    describe(`[${kind}] ${label}`, () => {
      for (const reversed of [false, true]) {
        it(`both entries refused before any read or write${reversed ? ' (C6 order reversed)' : ''}`, async () => {
          const world = await createWorld(kind);
          const files = reversed ? [fileB, fileA] : [fileA, fileB];
          const project = await projectWith(world, files);
          const [entryA, edgeBox] = project.manifest.schemas as [
            { id: string; name: string; file: string },
            { id: string; name: string; file: string },
          ];

          // C lies on disk under the first entry's name and claims the first entry
          await world.adapter.writeText(
            world.adapter.join(world.dir, ...contractsPathOf(entryA.file).split('/')),
            contractsText(entryA.id),
          );
          const before = await snapshot(world);

          world.storage.log.length = 0;

          for (const [own, other] of [
            [entryA, edgeBox],
            [edgeBox, entryA],
          ] as const) {
            for (const result of await allOps(world, project, own.id)) {
              expect(error(result)).toEqual({
                code: 'contracts_path_conflict',
                path: world.adapter.join(world.dir, ...contractsPathOf(own.file).split('/')),
                ownerName: other.name,
                ownerId: other.id,
                clash: 'contracts',
                ownerFile: other.file,
              });
            }
          }

          expect(io(world)).toEqual([]);
          expect(await snapshot(world)).toEqual(before);
        });
      }

      for (const gone of [0, 1] as const) {
        it(`R1 after the refusal, deleting entry #${gone} keeps C of the other; it then reads, writes and reloads C`, async () => {
          const world = await createWorld(kind);
          const project = await projectWith(world, [fileA, fileB]);
          const dead = project.manifest.schemas[gone]!;
          const live = project.manifest.schemas[1 - gone]!;
          const contractsPath = world.adapter.join(
            world.dir,
            ...contractsPathOf(live.file).split('/'),
          );

          await world.adapter.writeText(contractsPath, contractsText(live.id, 'live'));
          expect(
            error(await loadContracts({ adapter: world.adapter, project }, live.id)).clash,
          ).toBe('contracts');
          expect(
            error(await loadContracts({ adapter: world.adapter, project }, dead.id)).clash,
          ).toBe('contracts');
          await expectNameKeepsAtDelete(world.adapter, project, dead.id, contractsPath);
          const after = ok(
            await deleteSchema({ adapter: world.adapter, project }, dead.id, at(T1)),
          );

          expect(after.manifest.schemas.map((entry) => entry.id)).toEqual([live.id]);
          expect(await world.adapter.readText(contractsPath)).toBe(contractsText(live.id, 'live'));
          const read = ok(await loadContracts({ adapter: world.adapter, project: after }, live.id));

          expect(read.kind).toBe('ours');
          const saved = ok(
            await saveContracts(
              { adapter: world.adapter, project: after },
              { schemaId: live.id, doc: docOf(live.id, 'new'), base: { kind: 'ours' } },
              at(T1),
            ),
          );
          const reopened = ok(await openProject(world.adapter, world.dir));
          const again = ok(
            await loadContracts({ adapter: world.adapter, project: reopened }, live.id),
          );

          expect(again.kind).toBe('ours');
          expect(again.kind === 'ours' && again.doc.edges).toEqual({
            e_1: [{ id: 'c_1', form: 'http', method: 'GET', path: '/xnew' }],
          });
          expect(saved.aside).toBeNull();
          await expectNameKeepsAtOpen(world.adapter, world.dir, contractsPath);
        });
      }
    });
  }
}

for (const kind of ['memory', 'disk'] as const) {
  describe(`[${kind}] SSD-509 neighbours`, () => {
    it('C7 three entries a.json, a, A: each refused, owner is one of the other two', async () => {
      const world = await createWorld(kind);
      // on APFS "a" and "A" are one schema file; the manifest still lists three entries
      const project = await projectWith(world, ['schemas/a.json', 'schemas/a', 'schemas/A']);
      const ids = project.manifest.schemas.map((entry) => entry.id);

      world.storage.log.length = 0;

      for (const id of ids) {
        const failure = error(await loadContracts({ adapter: world.adapter, project }, id));

        expect(failure.code).toBe('contracts_path_conflict');
        expect(failure.clash).toBe('contracts');
        expect(ids.filter((schemaId) => schemaId !== id)).toContain(failure.ownerId);
        // ownerFile is the schema file of exactly that owner entry
        expect(failure.ownerFile).toBe(
          project.manifest.schemas.find((entry) => entry.id === failure.ownerId)!.file,
        );
      }

      expect(io(world)).toEqual([]);
    });

    it('N1 a.json + b: no pair, both read and write as before', async () => {
      const world = await createWorld(kind);
      const project = await projectWith(world, ['schemas/a.json', 'schemas/b']);
      const [entryA, edgeBox] = project.manifest.schemas;

      await world.adapter.writeText(
        world.adapter.join(world.schemas, 'a.contracts.json'),
        contractsText(entryA!.id),
      );
      expect(ok(await loadContracts({ adapter: world.adapter, project }, entryA!.id)).kind).toBe(
        'ours',
      );
      expect(ok(await loadContracts({ adapter: world.adapter, project }, edgeBox!.id)).kind).toBe(
        'absent',
      );
      ok(
        await saveContracts(
          { adapter: world.adapter, project },
          { schemaId: edgeBox!.id, doc: docOf(edgeBox!.id), base: { kind: 'absent' } },
          at(T1),
        ),
      );
      expect((await world.adapter.list(world.schemas)).map((entry) => entry.name).sort()).toEqual([
        'a.contracts.json',
        'a.json',
        'b',
        'b.contracts.json',
      ]);
    });

    it('N2 a single entry a.json is not its own twin', async () => {
      const world = await createWorld(kind);
      const project = await projectWith(world, ['schemas/a.json']);
      const id = project.manifest.schemas[0]!.id;

      await world.adapter.writeText(
        world.adapter.join(world.schemas, 'a.contracts.json'),
        contractsText(id),
      );
      expect(ok(await loadContracts({ adapter: world.adapter, project }, id)).kind).toBe('ours');
      ok(await setAsideContracts({ adapter: world.adapter, project }, id, at(T1)));
    });

    it('N3 schemas/a.json + schemas/sub/a: different folders, different C, no conflict', async () => {
      const world = await createWorld(kind);
      const project = await projectWith(world, ['schemas/a.json', 'schemas/sub/a']);

      for (const entry of project.manifest.schemas) {
        expect(ok(await loadContracts({ adapter: world.adapter, project }, entry.id)).kind).toBe(
          'absent',
        );
      }
    });

    it('N4 old conflict (C is the schema file of another entry) has no clash field', async () => {
      const world = await createWorld(kind);
      const project = await projectWith(world, ['schemas/x.json', 'schemas/x.contracts.json']);
      const [schemaX, schemaZ] = project.manifest.schemas;
      const failure = error(await loadContracts({ adapter: world.adapter, project }, schemaX!.id));

      expect(failure).toEqual({
        code: 'contracts_path_conflict',
        path: world.adapter.join(world.schemas, 'x.contracts.json'),
        ownerName: schemaZ!.name,
        ownerId: schemaZ!.id,
      });
    });

    it('N5 x.json + x + x.contracts.json: the schema-file clash wins for both twins (no clash field)', async () => {
      const world = await createWorld(kind);
      const project = await projectWith(world, [
        'schemas/x.json',
        'schemas/x',
        'schemas/x.contracts.json',
      ]);
      const [schemaX, entryY, schemaZ] = project.manifest.schemas;

      for (const id of [schemaX!.id, entryY!.id]) {
        const failure = error(await loadContracts({ adapter: world.adapter, project }, id));

        expect(failure.ownerId).toBe(schemaZ!.id);
        expect(failure).not.toHaveProperty('clash');
        expect(failure).not.toHaveProperty('ownerFile');
      }
    });

    it('N6 repeated triggers: the same refusal three times, still no I/O and no new file', async () => {
      const world = await createWorld(kind);
      const project = await projectWith(world, ['schemas/a.json', 'schemas/a']);
      const id = project.manifest.schemas[0]!.id;
      const before = await snapshot(world);

      world.storage.log.length = 0;
      const seen = new Set<string>();

      for (let i = 0; i < 3; i++) {
        seen.add(
          JSON.stringify(
            error(
              await saveContracts(
                { adapter: world.adapter, project },
                { schemaId: id, doc: docOf(id), base: { kind: 'absent' } },
                at(T1),
              ),
            ),
          ),
        );
        seen.add(
          JSON.stringify(error(await loadContracts({ adapter: world.adapter, project }, id))),
        );
      }

      expect(seen.size).toBe(1);
      expect(io(world)).toEqual([]);
      expect(await snapshot(world)).toEqual(before);
    });
  });
}

describe('[disk] exploratory: what the disk itself folds', () => {
  // SSD-761: one file on APFS; on a disk that tells the names apart (ext4) nothing is there under the other name. On
  // either disk the file written stays, byte for byte, under its own name and is the only entry.
  it.each([
    ['X1 case', 'A.contracts.json', 'a.contracts.json'],
    ['X1 NFD / NFC', `${NFD}.contracts.json`, `${NFC}.contracts.json`],
  ])(
    '%s: a file written under one name is read under the other as the disk folds them, and stays as it was',
    async (_label, left, right) => {
      const world = await createWorld('disk');

      await fs.writeFile(path.join(world.schemas, left), 'x');
      const read = await fs
        .readFile(path.join(world.schemas, right), 'utf8')
        .catch(() => 'MISSING');

      expect(await fs.readdir(world.schemas)).toEqual([left]);
      expect(await fs.readFile(path.join(world.schemas, left), 'utf8')).toBe('x');
      expect(read).toBe((await mustFold(world.schemas, left, right)) ? 'x' : 'MISSING');
    },
  );
});
