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
const at = (iso: string) => ({ now: () => new Date(iso) });
const NFC = 'café';
const NFD = 'café';

function ok<T>(r: { ok: true; value: T } | { ok: false; error: unknown }): T {
  if (!r.ok) {
    throw new Error(`expected ok, got ${JSON.stringify(r.error)}`);
  }

  return r.value;
}

type Err = {
  code: string;
  path?: string;
  ownerId?: string;
  ownerName?: string;
  clash?: string;
  ownerFile?: string;
};

function err(r: { ok: boolean }): Err {
  if (r.ok) {
    throw new Error(`expected error, got ${JSON.stringify(r)}`);
  }

  return (r as unknown as { error: Err }).error;
}

const cText = (schemaId: string, tag = '') =>
  `{\n  "formatVersion": 1,\n  "schemaId": ${JSON.stringify(schemaId)},\n  "edges": {\n    "e_1": [\n      {\n        "id": "c_1",\n        "form": "http",\n        "method": "GET",\n        "path": "/x${tag}"\n      }\n    ]\n  }\n}\n`;
const docOf = (schemaId: string, tag = 'n') =>
  ({
    formatVersion: 1,
    schemaId,
    edges: { e_1: [{ id: 'c_1', form: 'http', method: 'GET', path: `/x${tag}` }] },
  }) as never;

interface World {
  b: Backend;
  a: StorageAdapter;
  st: ScriptedStorage;
  dir: string;
  schemas: string;
}
const worlds: Backend[] = [];

afterEach(async () => {
  for (const b of worlds.splice(0)) {
    await b.cleanup();
  }
});

async function world(kind: 'memory' | 'disk'): Promise<World> {
  let st!: ScriptedStorage;
  const b = await createBackend(kind, (s) => (st = new ScriptedStorage(s)));

  worlds.push(b);
  const p = ok(await createProject(b.adapter, { root: b.root, name: 'Proj' }, at(T0)));

  return { b, a: b.adapter, st, dir: p.dir, schemas: b.adapter.join(p.dir, 'schemas') };
}

const pjPath = (w: World) => w.a.join(w.dir, 'project.json');

/** Schemas made through the product (names S0, S1, ...), then their `file` fields rewritten by hand. */
async function projectWith(w: World, files: string[]): Promise<Project> {
  let p = ok(await openProject(w.a, w.dir));

  for (let i = 0; i < files.length; i++) {
    p = ok(await createSchema({ adapter: w.a, project: p }, `S${i}`, at(T0))).project;
  }

  const m = JSON.parse(await w.a.readText(pjPath(w)));

  for (let i = 0; i < files.length; i++) {
    const old = m.schemas[i].file as string;
    const text = await w.a.readText(w.a.join(w.dir, old));

    await w.a.remove(w.a.join(w.dir, old));
    m.schemas[i].file = files[i];
    const segs = files[i]!.split('/');

    if (segs.length > 2 || segs[0] !== 'schemas') {
      await w.a.mkdir(w.a.join(w.dir, ...segs.slice(0, -1)));
    }

    await w.a.writeText(w.a.join(w.dir, ...segs), text);
  }

  await w.a.writeText(pjPath(w), JSON.stringify(m, null, 2) + '\n');

  return ok(await openProject(w.a, w.dir));
}

/** Every file of the project folder with its text: the oracle of "nothing read into a write, nothing new". */
const snapshot = (w: World) => w.b.tree(w.dir);
/** Storage calls that touch the disk (join is not logged). */
const io = (w: World) => w.st.log.map((e) => `${e.op} ${e.path}`);

/** Every operation on C for one id: all must be refused. */
async function allOps(w: World, p: Project, id: string) {
  return [
    await loadContracts({ adapter: w.a, project: p }, id),
    await saveContracts(
      { adapter: w.a, project: p },
      { schemaId: id, doc: docOf(id), base: { kind: 'ours' } },
      at(T1),
    ),
    await saveContracts(
      { adapter: w.a, project: p },
      { schemaId: id, doc: docOf(id), base: { kind: 'absent' } },
      at(T1),
    ),
    await saveContracts(
      { adapter: w.a, project: p },
      { schemaId: id, doc: docOf(id), base: { kind: 'leftover', ownerId: 'sch_gone' } },
      at(T1),
    ),
    await setAsideContracts({ adapter: w.a, project: p }, id, at(T1)),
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
const cOf = (file: string) => file.replace(/\.json$/, '') + '.contracts.json';

for (const [label, fileA, fileB, kinds] of PAIRS) {
  for (const kind of kinds) {
    describe(`[${kind}] ${label}`, () => {
      for (const reversed of [false, true]) {
        it(`both entries refused before any read or write${reversed ? ' (C6 order reversed)' : ''}`, async () => {
          const w = await world(kind);
          const files = reversed ? [fileB, fileA] : [fileA, fileB];
          const p = await projectWith(w, files);
          const [ea, eb] = p.manifest.schemas as [
            { id: string; name: string; file: string },
            { id: string; name: string; file: string },
          ];

          // C lies on disk under the first entry's name and claims the first entry
          await w.a.writeText(w.a.join(w.dir, ...cOf(ea.file).split('/')), cText(ea.id));
          const before = await snapshot(w);

          w.st.log.length = 0;

          for (const [own, other] of [
            [ea, eb],
            [eb, ea],
          ] as const) {
            for (const r of await allOps(w, p, own.id)) {
              expect(err(r)).toEqual({
                code: 'contracts_path_conflict',
                path: w.a.join(w.dir, ...cOf(own.file).split('/')),
                ownerName: other.name,
                ownerId: other.id,
                clash: 'contracts',
                ownerFile: other.file,
              });
            }
          }

          expect(io(w)).toEqual([]);
          expect(await snapshot(w)).toEqual(before);
        });
      }

      for (const gone of [0, 1] as const) {
        it(`R1 after the refusal, deleting entry #${gone} keeps C of the other; it then reads, writes and reloads C`, async () => {
          const w = await world(kind);
          const p = await projectWith(w, [fileA, fileB]);
          const dead = p.manifest.schemas[gone]!;
          const live = p.manifest.schemas[1 - gone]!;
          const cPath = w.a.join(w.dir, ...cOf(live.file).split('/'));

          await w.a.writeText(cPath, cText(live.id, 'live'));
          expect(err(await loadContracts({ adapter: w.a, project: p }, live.id)).clash).toBe(
            'contracts',
          );
          expect(err(await loadContracts({ adapter: w.a, project: p }, dead.id)).clash).toBe(
            'contracts',
          );
          await expectNameKeepsAtDelete(w.a, p, dead.id, cPath);
          const after = ok(await deleteSchema({ adapter: w.a, project: p }, dead.id, at(T1)));

          expect(after.manifest.schemas.map((e) => e.id)).toEqual([live.id]);
          expect(await w.a.readText(cPath)).toBe(cText(live.id, 'live'));
          const read = ok(await loadContracts({ adapter: w.a, project: after }, live.id));

          expect(read.kind).toBe('ours');
          const saved = ok(
            await saveContracts(
              { adapter: w.a, project: after },
              { schemaId: live.id, doc: docOf(live.id, 'new'), base: { kind: 'ours' } },
              at(T1),
            ),
          );
          const reopened = ok(await openProject(w.a, w.dir));
          const again = ok(await loadContracts({ adapter: w.a, project: reopened }, live.id));

          expect(again.kind).toBe('ours');
          expect(again.kind === 'ours' && again.doc.edges).toEqual({
            e_1: [{ id: 'c_1', form: 'http', method: 'GET', path: '/xnew' }],
          });
          expect(saved.aside).toBeNull();
          await expectNameKeepsAtOpen(w.a, w.dir, cPath);
        });
      }
    });
  }
}

for (const kind of ['memory', 'disk'] as const) {
  describe(`[${kind}] SSD-509 neighbours`, () => {
    it('C7 three entries a.json, a, A: each refused, owner is one of the other two', async () => {
      const w = await world(kind);
      // on APFS "a" and "A" are one schema file; the manifest still lists three entries
      const p = await projectWith(w, ['schemas/a.json', 'schemas/a', 'schemas/A']);
      const ids = p.manifest.schemas.map((e) => e.id);

      w.st.log.length = 0;

      for (const id of ids) {
        const e = err(await loadContracts({ adapter: w.a, project: p }, id));

        expect(e.code).toBe('contracts_path_conflict');
        expect(e.clash).toBe('contracts');
        expect(ids.filter((x) => x !== id)).toContain(e.ownerId);
        // ownerFile is the schema file of exactly that owner entry
        expect(e.ownerFile).toBe(p.manifest.schemas.find((x) => x.id === e.ownerId)!.file);
      }

      expect(io(w)).toEqual([]);
    });

    it('N1 a.json + b: no pair, both read and write as before', async () => {
      const w = await world(kind);
      const p = await projectWith(w, ['schemas/a.json', 'schemas/b']);
      const [ea, eb] = p.manifest.schemas;

      await w.a.writeText(w.a.join(w.schemas, 'a.contracts.json'), cText(ea!.id));
      expect(ok(await loadContracts({ adapter: w.a, project: p }, ea!.id)).kind).toBe('ours');
      expect(ok(await loadContracts({ adapter: w.a, project: p }, eb!.id)).kind).toBe('absent');
      ok(
        await saveContracts(
          { adapter: w.a, project: p },
          { schemaId: eb!.id, doc: docOf(eb!.id), base: { kind: 'absent' } },
          at(T1),
        ),
      );
      expect((await w.a.list(w.schemas)).map((e) => e.name).sort()).toEqual([
        'a.contracts.json',
        'a.json',
        'b',
        'b.contracts.json',
      ]);
    });

    it('N2 a single entry a.json is not its own twin', async () => {
      const w = await world(kind);
      const p = await projectWith(w, ['schemas/a.json']);
      const id = p.manifest.schemas[0]!.id;

      await w.a.writeText(w.a.join(w.schemas, 'a.contracts.json'), cText(id));
      expect(ok(await loadContracts({ adapter: w.a, project: p }, id)).kind).toBe('ours');
      ok(await setAsideContracts({ adapter: w.a, project: p }, id, at(T1)));
    });

    it('N3 schemas/a.json + schemas/sub/a: different folders, different C, no conflict', async () => {
      const w = await world(kind);
      const p = await projectWith(w, ['schemas/a.json', 'schemas/sub/a']);

      for (const e of p.manifest.schemas) {
        expect(ok(await loadContracts({ adapter: w.a, project: p }, e.id)).kind).toBe('absent');
      }
    });

    it('N4 old conflict (C is the schema file of another entry) has no clash field', async () => {
      const w = await world(kind);
      const p = await projectWith(w, ['schemas/x.json', 'schemas/x.contracts.json']);
      const [ex, ez] = p.manifest.schemas;
      const e = err(await loadContracts({ adapter: w.a, project: p }, ex!.id));

      expect(e).toEqual({
        code: 'contracts_path_conflict',
        path: w.a.join(w.schemas, 'x.contracts.json'),
        ownerName: ez!.name,
        ownerId: ez!.id,
      });
    });

    it('N5 x.json + x + x.contracts.json: the schema-file clash wins for both twins (no clash field)', async () => {
      const w = await world(kind);
      const p = await projectWith(w, ['schemas/x.json', 'schemas/x', 'schemas/x.contracts.json']);
      const [ex, ey, ez] = p.manifest.schemas;

      for (const id of [ex!.id, ey!.id]) {
        const e = err(await loadContracts({ adapter: w.a, project: p }, id));

        expect(e.ownerId).toBe(ez!.id);
        expect(e).not.toHaveProperty('clash');
        expect(e).not.toHaveProperty('ownerFile');
      }
    });

    it('N6 repeated triggers: the same refusal three times, still no I/O and no new file', async () => {
      const w = await world(kind);
      const p = await projectWith(w, ['schemas/a.json', 'schemas/a']);
      const id = p.manifest.schemas[0]!.id;
      const before = await snapshot(w);

      w.st.log.length = 0;
      const seen = new Set<string>();

      for (let i = 0; i < 3; i++) {
        seen.add(
          JSON.stringify(
            err(
              await saveContracts(
                { adapter: w.a, project: p },
                { schemaId: id, doc: docOf(id), base: { kind: 'absent' } },
                at(T1),
              ),
            ),
          ),
        );
        seen.add(JSON.stringify(err(await loadContracts({ adapter: w.a, project: p }, id))));
      }

      expect(seen.size).toBe(1);
      expect(io(w)).toEqual([]);
      expect(await snapshot(w)).toEqual(before);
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
    async (_label, a, b) => {
      const w = await world('disk');

      await fs.writeFile(path.join(w.schemas, a), 'x');
      const read = await fs.readFile(path.join(w.schemas, b), 'utf8').catch(() => 'MISSING');

      expect(await fs.readdir(w.schemas)).toEqual([a]);
      expect(await fs.readFile(path.join(w.schemas, a), 'utf8')).toBe('x');
      expect(read).toBe((await mustFold(w.schemas, a, b)) ? 'x' : 'MISSING');
    },
  );
});
