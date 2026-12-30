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

type Err = {
  code: string;
  path?: string;
  ownerId?: string;
  ownerName?: string;
  clash?: string;
  ownerFile?: string;
};

function err(result: { ok: boolean }): Err {
  if (result.ok) {
    throw new Error(`expected error, got ${JSON.stringify(result)}`);
  }

  return (result as unknown as { error: Err }).error;
}

function cText(schemaId: string, tag = '') {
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
  b: Backend;
  a: StorageAdapter;
  st: ScriptedStorage;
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
  let st!: ScriptedStorage;
  const backend = await createBackend(kind, (storage) => {
    st = new ScriptedStorage(storage);

    return st;
  });

  worlds.push(backend);
  const project = ok(
    await createProject(backend.adapter, { root: backend.root, name: 'Proj' }, at(T0)),
  );

  return {
    b: backend,
    a: backend.adapter,
    st,
    dir: project.dir,
    schemas: backend.adapter.join(project.dir, 'schemas'),
  };
}

function pjPath(world: World) {
  return world.a.join(world.dir, 'project.json');
}

/** Schemas made through the product (names S0, S1, ...), then their `file` fields rewritten by hand. */
async function projectWith(world: World, files: string[]): Promise<Project> {
  let project = ok(await openProject(world.a, world.dir));

  for (let i = 0; i < files.length; i++) {
    project = ok(await createSchema({ adapter: world.a, project }, `S${i}`, at(T0))).project;
  }

  const manifest = JSON.parse(await world.a.readText(pjPath(world)));

  for (let i = 0; i < files.length; i++) {
    const old = manifest.schemas[i].file as string;
    const text = await world.a.readText(world.a.join(world.dir, old));

    await world.a.remove(world.a.join(world.dir, old));
    manifest.schemas[i].file = files[i];
    const segs = files[i]!.split('/');

    if (segs.length > 2 || segs[0] !== 'schemas') {
      await world.a.mkdir(world.a.join(world.dir, ...segs.slice(0, -1)));
    }

    await world.a.writeText(world.a.join(world.dir, ...segs), text);
  }

  await world.a.writeText(pjPath(world), JSON.stringify(manifest, null, 2) + '\n');

  return ok(await openProject(world.a, world.dir));
}

/** Every file of the project folder with its text: the oracle of "nothing read into a write, nothing new". */
function snapshot(world: World) {
  return world.b.tree(world.dir);
}

/** Storage calls that touch the disk (join is not logged). */
function io(world: World) {
  return world.st.log.map((call) => `${call.op} ${call.path}`);
}

/** Every operation on C for one id: all must be refused. */
async function allOps(world: World, project: Project, id: string) {
  return [
    await loadContracts({ adapter: world.a, project }, id),
    await saveContracts(
      { adapter: world.a, project },
      { schemaId: id, doc: docOf(id), base: { kind: 'ours' } },
      at(T1),
    ),
    await saveContracts(
      { adapter: world.a, project },
      { schemaId: id, doc: docOf(id), base: { kind: 'absent' } },
      at(T1),
    ),
    await saveContracts(
      { adapter: world.a, project },
      { schemaId: id, doc: docOf(id), base: { kind: 'leftover', ownerId: 'sch_gone' } },
      at(T1),
    ),
    await setAsideContracts({ adapter: world.a, project }, id, at(T1)),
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

function cOf(file: string) {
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
          const [ea, eb] = project.manifest.schemas as [
            { id: string; name: string; file: string },
            { id: string; name: string; file: string },
          ];

          // C lies on disk under the first entry's name and claims the first entry
          await world.a.writeText(
            world.a.join(world.dir, ...cOf(ea.file).split('/')),
            cText(ea.id),
          );
          const before = await snapshot(world);

          world.st.log.length = 0;

          for (const [own, other] of [
            [ea, eb],
            [eb, ea],
          ] as const) {
            for (const result of await allOps(world, project, own.id)) {
              expect(err(result)).toEqual({
                code: 'contracts_path_conflict',
                path: world.a.join(world.dir, ...cOf(own.file).split('/')),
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
          const cPath = world.a.join(world.dir, ...cOf(live.file).split('/'));

          await world.a.writeText(cPath, cText(live.id, 'live'));
          expect(err(await loadContracts({ adapter: world.a, project }, live.id)).clash).toBe(
            'contracts',
          );
          expect(err(await loadContracts({ adapter: world.a, project }, dead.id)).clash).toBe(
            'contracts',
          );
          await expectNameKeepsAtDelete(world.a, project, dead.id, cPath);
          const after = ok(await deleteSchema({ adapter: world.a, project }, dead.id, at(T1)));

          expect(after.manifest.schemas.map((entry) => entry.id)).toEqual([live.id]);
          expect(await world.a.readText(cPath)).toBe(cText(live.id, 'live'));
          const read = ok(await loadContracts({ adapter: world.a, project: after }, live.id));

          expect(read.kind).toBe('ours');
          const saved = ok(
            await saveContracts(
              { adapter: world.a, project: after },
              { schemaId: live.id, doc: docOf(live.id, 'new'), base: { kind: 'ours' } },
              at(T1),
            ),
          );
          const reopened = ok(await openProject(world.a, world.dir));
          const again = ok(await loadContracts({ adapter: world.a, project: reopened }, live.id));

          expect(again.kind).toBe('ours');
          expect(again.kind === 'ours' && again.doc.edges).toEqual({
            e_1: [{ id: 'c_1', form: 'http', method: 'GET', path: '/xnew' }],
          });
          expect(saved.aside).toBeNull();
          await expectNameKeepsAtOpen(world.a, world.dir, cPath);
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

      world.st.log.length = 0;

      for (const id of ids) {
        const failure = err(await loadContracts({ adapter: world.a, project }, id));

        expect(failure.code).toBe('contracts_path_conflict');
        expect(failure.clash).toBe('contracts');
        expect(ids.filter((x) => x !== id)).toContain(failure.ownerId);
        // ownerFile is the schema file of exactly that owner entry
        expect(failure.ownerFile).toBe(
          project.manifest.schemas.find((x) => x.id === failure.ownerId)!.file,
        );
      }

      expect(io(world)).toEqual([]);
    });

    it('N1 a.json + b: no pair, both read and write as before', async () => {
      const world = await createWorld(kind);
      const project = await projectWith(world, ['schemas/a.json', 'schemas/b']);
      const [ea, eb] = project.manifest.schemas;

      await world.a.writeText(world.a.join(world.schemas, 'a.contracts.json'), cText(ea!.id));
      expect(ok(await loadContracts({ adapter: world.a, project }, ea!.id)).kind).toBe('ours');
      expect(ok(await loadContracts({ adapter: world.a, project }, eb!.id)).kind).toBe('absent');
      ok(
        await saveContracts(
          { adapter: world.a, project },
          { schemaId: eb!.id, doc: docOf(eb!.id), base: { kind: 'absent' } },
          at(T1),
        ),
      );
      expect((await world.a.list(world.schemas)).map((entry) => entry.name).sort()).toEqual([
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

      await world.a.writeText(world.a.join(world.schemas, 'a.contracts.json'), cText(id));
      expect(ok(await loadContracts({ adapter: world.a, project }, id)).kind).toBe('ours');
      ok(await setAsideContracts({ adapter: world.a, project }, id, at(T1)));
    });

    it('N3 schemas/a.json + schemas/sub/a: different folders, different C, no conflict', async () => {
      const world = await createWorld(kind);
      const project = await projectWith(world, ['schemas/a.json', 'schemas/sub/a']);

      for (const entry of project.manifest.schemas) {
        expect(ok(await loadContracts({ adapter: world.a, project }, entry.id)).kind).toBe(
          'absent',
        );
      }
    });

    it('N4 old conflict (C is the schema file of another entry) has no clash field', async () => {
      const world = await createWorld(kind);
      const project = await projectWith(world, ['schemas/x.json', 'schemas/x.contracts.json']);
      const [ex, ez] = project.manifest.schemas;
      const failure = err(await loadContracts({ adapter: world.a, project }, ex!.id));

      expect(failure).toEqual({
        code: 'contracts_path_conflict',
        path: world.a.join(world.schemas, 'x.contracts.json'),
        ownerName: ez!.name,
        ownerId: ez!.id,
      });
    });

    it('N5 x.json + x + x.contracts.json: the schema-file clash wins for both twins (no clash field)', async () => {
      const world = await createWorld(kind);
      const project = await projectWith(world, [
        'schemas/x.json',
        'schemas/x',
        'schemas/x.contracts.json',
      ]);
      const [ex, ey, ez] = project.manifest.schemas;

      for (const id of [ex!.id, ey!.id]) {
        const failure = err(await loadContracts({ adapter: world.a, project }, id));

        expect(failure.ownerId).toBe(ez!.id);
        expect(failure).not.toHaveProperty('clash');
        expect(failure).not.toHaveProperty('ownerFile');
      }
    });

    it('N6 repeated triggers: the same refusal three times, still no I/O and no new file', async () => {
      const world = await createWorld(kind);
      const project = await projectWith(world, ['schemas/a.json', 'schemas/a']);
      const id = project.manifest.schemas[0]!.id;
      const before = await snapshot(world);

      world.st.log.length = 0;
      const seen = new Set<string>();

      for (let i = 0; i < 3; i++) {
        seen.add(
          JSON.stringify(
            err(
              await saveContracts(
                { adapter: world.a, project },
                { schemaId: id, doc: docOf(id), base: { kind: 'absent' } },
                at(T1),
              ),
            ),
          ),
        );
        seen.add(JSON.stringify(err(await loadContracts({ adapter: world.a, project }, id))));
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
