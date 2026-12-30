// SSD-470 (CT-T2): the rows of the failure table 3.2.6 at the storage level, one block per row, with injected
// failures (ScriptedStorage). Expectations come from architecture 3.2.2, 3.2.5 p. 3, 3.2.6 and 7.6, never from the
// code under test. Every scenario runs on the in-memory storage and on the real disk.
import { promises as fs } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { ContractsBase } from '@/common/types/storage/contracts';
import type { Project } from '@/common/types/storage/project';
import { dropOrphans } from '@/model/contracts';
import { isTempFileName } from '@/storage/adapters/temp-file-name';
import {
  createProject,
  createSchema,
  deleteSchema,
  loadContracts,
  loadSchema,
  openProject,
  saveContracts,
  saveSchema,
  setAsideContracts,
} from '@/storage/projects';
import { parseContractsFile } from '@/storage/serialization';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { createBackend, type Backend } from '@tests/storage/support';
import { expectNameKeepsAtOpen } from './held-by-name';

const T0 = '2026-01-01T00:00:00.000Z';
const T1 = '2026-12-18T10:20:30.456Z';
// hand-computed from T1 by 3.2.2: <YYYYMMDDTHHmmssZ>, UTC, no colons
const STAMP = '20261218T102030Z';
const at = (iso: string) => ({ now: () => new Date(iso) });

function ok<T>(r: { ok: true; value: T } | { ok: false; error: unknown }): T {
  if (!r.ok) {
    throw new Error(`expected ok, got ${JSON.stringify(r.error)}`);
  }

  return r.value;
}

function err<T>(r: { ok: true; value: T } | { ok: false; error: unknown }): {
  code: string;
  path?: string;
  ownerName?: string;
} {
  if (r.ok) {
    throw new Error(`expected an error, got ${JSON.stringify(r.value)}`);
  }

  return r.error as { code: string; path?: string; ownerName?: string };
}

/** A contracts file text written by hand (not by the serializer under test). */
const cText = (schemaId: string, path = '/v1', formatVersion = 1) =>
  `{\n  "formatVersion": ${formatVersion},\n  "schemaId": ${JSON.stringify(schemaId)},\n  "edges": {\n    "e_1": [\n      {\n        "id": "c_1",\n        "form": "http",\n        "method": "GET",\n        "path": ${JSON.stringify(path)}\n      }\n    ]\n  }\n}\n`;
const doc = (schemaId: string, path = '/v1'): ContractsFile =>
  ({
    formatVersion: 1,
    schemaId,
    edges: { e_1: [{ id: 'c_1', form: 'http', method: 'GET', path }] },
  }) as unknown as ContractsFile;
/** The schema with two services and one http edge; `count` is the index `contractCount` (FR-95). */
const withEdge = (s: SchemaFile, count?: number): SchemaFile =>
  ({
    ...s,
    nodes: [
      { id: 'n_a', type: 'service', name: 'A' },
      { id: 'n_b', type: 'service', name: 'B' },
    ],
    edges: [
      {
        id: 'e_1',
        type: 'http',
        from: { node: 'n_a' },
        to: { node: 'n_b' },
        ...(count === undefined ? {} : { contractCount: count }),
      },
    ],
  }) as unknown as SchemaFile;

interface World {
  b: Backend;
  st: ScriptedStorage;
  dir: string;
  schemas: string;
  p: Project;
  idA: string;
  schemaA: SchemaFile;
  /** Absolute path of the contracts file of schema A, `schemas/a.contracts.json`. */
  cA: string;
}
const backends: Backend[] = [];

afterEach(async () => {
  for (const b of backends.splice(0)) {
    await b.cleanup();
  }
});

async function world(kind: 'memory' | 'disk'): Promise<World> {
  const b = await createBackend(kind, (inner) => new ScriptedStorage(inner));

  backends.push(b);
  const st = b.adapter as ScriptedStorage;
  let p = ok(await createProject(st, { root: b.root, name: 'Proj' }, at(T0)));
  const made = ok(await createSchema({ adapter: st, project: p }, 'A', at(T0)));

  p = made.project;
  const schemas = st.join(p.dir, 'schemas');

  return {
    b,
    st,
    dir: p.dir,
    schemas,
    p,
    idA: made.schema.id,
    schemaA: made.schema,
    cA: st.join(schemas, 'a.contracts.json'),
  };
}

/** Writes past the scripted layer, as another program (git, a sync client) would. */
const putRaw = (w: World, path: string, text: string) => w.st.inner.writeText(path, text);
const readRaw = (w: World, path: string) => w.st.inner.readText(path);
const namesIn = async (w: World) => (await w.st.inner.list(w.schemas)).map((e) => e.name).sort();
const key = (path: string) => path.normalize('NFC').toLowerCase();
/** Calls logged from `from` on that path (case-insensitive), any operation. */
const callsOn = (w: World, path: string, from: number) =>
  w.st.log.slice(from).filter((c) => key(c.path) === key(path));

for (const kind of ['memory', 'disk'] as const) {
  describe(`[${kind}] С-01 a failed write of S keeps the schema before it, index included`, () => {
    it('С-01: S with contractCount 1; the next write (count 2) fails and leaves a temp file; open removes the temp, S is the old one', async () => {
      const w = await world(kind);
      const p = ok(
        await saveSchema({ adapter: w.st, project: w.p }, withEdge(w.schemaA, 1), at(T0)),
      );
      const sPath = w.st.join(w.schemas, 'a.json');
      const before = await readRaw(w, sPath);

      w.st.failOn('writeText', { match: sPath });
      expect(
        err(await saveSchema({ adapter: w.st, project: p }, withEdge(w.schemaA, 2), at(T1))).code,
      ).toBeTruthy();
      const temp = '.a.json.k3x9.tmp';

      expect(isTempFileName(temp)).toBe(true);
      await putRaw(w, w.st.join(w.schemas, temp), '{"half":');
      const reopened = ok(await openProject(w.st, w.dir));

      expect(await namesIn(w)).toEqual(['a.json']);
      expect(await readRaw(w, sPath)).toBe(before);
      const s = ok(await loadSchema(w.st, reopened, w.idA));

      expect((s.edges[0] as { contractCount?: number }).contractCount).toBe(1);
    });
  });

  describe(`[${kind}] С-02 a failed write of C keeps the contracts before it`, () => {
    it('С-02: C written once; the next write fails and leaves ".a.contracts.json.<nonce>.tmp"; open removes it, C is the old one', async () => {
      const w = await world(kind);

      ok(
        await saveContracts(
          { adapter: w.st, project: w.p },
          { schemaId: w.idA, doc: doc(w.idA, '/v1'), base: { kind: 'absent' } },
          at(T0),
        ),
      );
      const before = await readRaw(w, w.cA);

      w.st.failOn('writeText', { match: w.cA });
      expect(
        err(
          await saveContracts(
            { adapter: w.st, project: w.p },
            { schemaId: w.idA, doc: doc(w.idA, '/v2'), base: { kind: 'ours' } },
            at(T1),
          ),
        ).code,
      ).toBeTruthy();
      const temp = '.a.contracts.json.0p7q.tmp';

      // the temp name of a C write fits the pattern 0.1.0 and this version clean up
      expect(isTempFileName(temp)).toBe(true);
      await putRaw(w, w.st.join(w.schemas, temp), '{"formatVersion":1,"sch');
      const reopened = ok(await openProject(w.st, w.dir));

      expect(await namesIn(w)).toEqual(['a.contracts.json', 'a.json']);
      expect(await readRaw(w, w.cA)).toBe(before);
      const load = ok(await loadContracts({ adapter: w.st, project: reopened }, w.idA));

      expect(load.kind).toBe('ours');
      expect(JSON.stringify(load)).toContain('"/v1"');
      await expectNameKeepsAtOpen(w.st, w.dir, w.cA);
    });
  });

  describe(`[${kind}] С-03 a failed C after a written S of one cycle`, () => {
    it('С-03 (Gherkin): S is new after reopen, C is the last good one; the index may disagree with C until loaded', async () => {
      const w = await world(kind);
      let p = ok(await saveSchema({ adapter: w.st, project: w.p }, withEdge(w.schemaA, 1), at(T0)));

      p = ok(
        await saveContracts(
          { adapter: w.st, project: p },
          { schemaId: w.idA, doc: doc(w.idA, '/v1'), base: { kind: 'absent' } },
          at(T0),
        ),
      ).project;
      const goodC = await readRaw(w, w.cA);

      // the cycle: S with two contracts on e_1, then C with two
      p = ok(await saveSchema({ adapter: w.st, project: p }, withEdge(w.schemaA, 2), at(T1)));
      w.st.failOn('writeText', { match: w.cA });
      const two = doc(w.idA, '/v1') as unknown as { edges: Record<string, unknown[]> };

      two.edges['e_1']!.push({ id: 'c_2', form: 'http', method: 'POST', path: '/v2' });
      expect(
        err(
          await saveContracts(
            { adapter: w.st, project: p },
            { schemaId: w.idA, doc: two as unknown as ContractsFile, base: { kind: 'ours' } },
            at(T1),
          ),
        ).code,
      ).toBeTruthy();
      const reopened = ok(await openProject(w.st, w.dir));
      const s = ok(await loadSchema(w.st, reopened, w.idA));

      expect((s.edges[0] as { contractCount?: number }).contractCount).toBe(2);
      expect(await readRaw(w, w.cA)).toBe(goodC);
      const load = ok(await loadContracts({ adapter: w.st, project: reopened }, w.idA));

      if (load.kind !== 'ours') {
        throw new Error(load.kind);
      }

      expect(load.doc.edges['e_1']).toHaveLength(1);
      await expectNameKeepsAtOpen(w.st, w.dir, w.cA);
    });
  });

  describe(`[${kind}] С-06 no C, empty index`, () => {
    it('С-06: loadContracts is absent and writes nothing; the first write creates the file without a copy', async () => {
      const w = await world(kind);
      const p = ok(await saveSchema({ adapter: w.st, project: w.p }, withEdge(w.schemaA), at(T0)));
      const mark = w.st.log.length;

      expect(ok(await loadContracts({ adapter: w.st, project: p }, w.idA))).toEqual({
        kind: 'absent',
      });
      expect(callsOn(w, w.cA, mark).map((c) => c.op)).toEqual(['readText']);
      expect(await namesIn(w)).toEqual(['a.json']);
      const r = ok(
        await saveContracts(
          { adapter: w.st, project: p },
          { schemaId: w.idA, doc: doc(w.idA), base: { kind: 'absent' } },
          at(T1),
        ),
      );

      expect(r.aside).toBeNull();
      expect(await namesIn(w)).toEqual(['a.contracts.json', 'a.json']);
      const parsed = parseContractsFile(await readRaw(w, w.cA));

      expect(parsed.ok && parsed.data.schemaId).toBe(w.idA);
    });
  });

  describe(`[${kind}] С-08 a damaged C is never overwritten; "Start over" copies it first`, () => {
    const VARIANTS: [string, (w: World) => Promise<string>][] = [
      ['not JSON', async () => '{"formatVersion": 1, "schemaId": '],
      [
        'wrong shape',
        async (w) => `{"formatVersion":1,"schemaId":${JSON.stringify(w.idA)},"edges":[]}`,
      ],
      [
        'key __proto__',
        async (w) =>
          `{"formatVersion":1,"schemaId":${JSON.stringify(w.idA)},"edges":{"__proto__":[{"id":"c_1","form":"generic"}]}}`,
      ],
      ['a file of another kind (a schema)', (w) => readRaw(w, w.st.join(w.schemas, 'a.json'))],
    ];

    for (const [label, text] of VARIANTS) {
      it(`С-08 ${label}: loadContracts -> corrupt with the path, bytes kept; Start over -> copy, then empty C`, async () => {
        const w = await world(kind);
        const bad = await text(w);

        await putRaw(w, w.cA, bad);
        const mark = w.st.log.length;
        const e = err(await loadContracts({ adapter: w.st, project: w.p }, w.idA));

        expect(e.code).toBe('corrupt');
        expect(key(e.path ?? '')).toBe(key(w.cA));
        expect(callsOn(w, w.cA, mark).every((c) => c.op === 'readText')).toBe(true);
        expect(await readRaw(w, w.cA)).toBe(bad);
        const r = ok(await setAsideContracts({ adapter: w.st, project: w.p }, w.idA, at(T1)));
        const copy = w.st.join(w.schemas, `a.contracts.${STAMP}.bak.json`);

        expect(r.aside).toBe(copy);
        expect(await readRaw(w, copy)).toBe(bad);
        const fresh = parseContractsFile(await readRaw(w, w.cA));

        expect(fresh.ok && fresh.data).toEqual({ formatVersion: 1, schemaId: w.idA, edges: {} });
      });
    }

    it('С-08: a failed copy on Start over changes nothing on disk and returns the error', async () => {
      const w = await world(kind);

      await putRaw(w, w.cA, '{broken');
      const pj = await readRaw(w, w.st.join(w.dir, 'project.json'));

      w.st.failOn('writeText', { match: (path) => path.endsWith('.bak.json') });
      // the copy is written as bytes since SSD-577 (R1-1); either write of the copy fails
      w.st.failOn('writeBytes', { match: (path) => path.endsWith('.bak.json') });
      expect(
        err(await setAsideContracts({ adapter: w.st, project: w.p }, w.idA, at(T1))).code,
      ).toBeTruthy();
      expect(await readRaw(w, w.cA)).toBe('{broken');
      expect(await namesIn(w)).toEqual(['a.contracts.json', 'a.json']);
      expect(await readRaw(w, w.st.join(w.dir, 'project.json'))).toBe(pj);
    });
  });

  describe(`[${kind}] С-09 C of a newer version is never written`, () => {
    it('С-09: load -> newer_version; save on any base and Start over refuse; no copy, no write on the path', async () => {
      const w = await world(kind);
      const newer = cText(w.idA, '/future', 2);

      await putRaw(w, w.cA, newer);
      const mark = w.st.log.length;

      expect(err(await loadContracts({ adapter: w.st, project: w.p }, w.idA)).code).toBe(
        'newer_version',
      );

      for (const base of [
        { kind: 'absent' },
        { kind: 'leftover', ownerId: 'sch_gone' },
      ] as ContractsBase[]) {
        expect(
          err(
            await saveContracts(
              { adapter: w.st, project: w.p },
              { schemaId: w.idA, doc: doc(w.idA), base },
              at(T1),
            ),
          ).code,
        ).toBe('newer_version');
      }

      expect(
        err(await setAsideContracts({ adapter: w.st, project: w.p }, w.idA, at(T1))).code,
      ).toBe('newer_version');
      expect(callsOn(w, w.cA, mark).filter((c) => !/^read/.test(c.op))).toEqual([]);
      expect(await readRaw(w, w.cA)).toBe(newer);
      expect(await namesIn(w)).toEqual(['a.contracts.json', 'a.json']);
    });
  });

  describe(`[${kind}] С-10 orphans of C`, () => {
    it('С-10: storage reads the orphan record as it is; dropped in memory, it leaves the disk with the first write of C', async () => {
      const w = await world(kind);
      const p = ok(
        await saveSchema({ adapter: w.st, project: w.p }, withEdge(w.schemaA, 1), at(T0)),
      );
      const withOrphan = cText(w.idA).replace(
        '\n  }\n}\n',
        ',\n    "e_gone": [\n      {\n        "id": "c_9",\n        "form": "generic"\n      }\n    ]\n  }\n}\n',
      );

      await putRaw(w, w.cA, withOrphan);
      const load = ok(await loadContracts({ adapter: w.st, project: p }, w.idA));

      if (load.kind !== 'ours') {
        throw new Error(load.kind);
      }

      expect(Object.keys(load.doc.edges).sort()).toEqual(['e_1', 'e_gone']);
      const kept = dropOrphans(load.doc, new Set(['e_1']));

      ok(
        await saveContracts(
          { adapter: w.st, project: p },
          { schemaId: w.idA, doc: kept, base: { kind: 'ours' } },
          at(T1),
        ),
      );
      // hand oracle: the file is the same text without the orphan record
      expect(await readRaw(w, w.cA)).toBe(cText(w.idA));
    });
  });

  describe(`[${kind}] С-12 C left by a deleted schema reads as absent`, () => {
    it('С-12 (Gherkin): schemaId of a schema not in project.json -> leftover with its ownerId; the first write copies it, then replaces it (SSD-804)', async () => {
      const w = await world(kind);

      await putRaw(w, w.cA, cText('sch_gone'));
      const mark = w.st.log.length;

      expect(ok(await loadContracts({ adapter: w.st, project: w.p }, w.idA))).toEqual({
        kind: 'leftover',
        ownerId: 'sch_gone',
      });
      expect(callsOn(w, w.cA, mark).map((c) => c.op)).toEqual(['readText']);
      const r = ok(
        await saveContracts(
          { adapter: w.st, project: w.p },
          {
            schemaId: w.idA,
            doc: doc(w.idA, '/mine'),
            base: { kind: 'leftover', ownerId: 'sch_gone' },
          },
          at(T1),
        ),
      );
      const copy = `a.contracts.${STAMP}.bak.json`;

      expect(r.aside).toBe(w.st.join(w.schemas, copy));
      expect(await namesIn(w)).toEqual([copy, 'a.contracts.json', 'a.json'].sort());
      expect(await readRaw(w, r.aside!)).toBe(cText('sch_gone'));
      expect(await readRaw(w, w.cA)).toContain('"/mine"');
    });
  });

  describe(`[${kind}] С-13 C of another live schema`, () => {
    it('С-13: foreign with the owner id, nothing written; Start over copies it aside and writes an own empty C', async () => {
      const w = await world(kind);
      const madeB = ok(await createSchema({ adapter: w.st, project: w.p }, 'B', at(T0)));
      const p = madeB.project;
      const foreign = cText(madeB.schema.id, '/of-b');

      await putRaw(w, w.cA, foreign);
      const bFile = await readRaw(w, w.st.join(w.schemas, 'b.json'));
      const mark = w.st.log.length;

      expect(ok(await loadContracts({ adapter: w.st, project: p }, w.idA))).toEqual({
        kind: 'foreign',
        ownerId: madeB.schema.id,
      });
      expect(callsOn(w, w.cA, mark).map((c) => c.op)).toEqual(['readText']);
      expect(await readRaw(w, w.cA)).toBe(foreign);
      const r = ok(await setAsideContracts({ adapter: w.st, project: p }, w.idA, at(T1)));

      expect(r.aside).toBe(w.st.join(w.schemas, `a.contracts.${STAMP}.bak.json`));
      expect(await readRaw(w, r.aside!)).toBe(foreign);
      const own = parseContractsFile(await readRaw(w, w.cA));

      expect(own.ok && own.data).toEqual({ formatVersion: 1, schemaId: w.idA, edges: {} });
      expect(await readRaw(w, w.st.join(w.schemas, 'b.json'))).toBe(bFile);
    });
  });

  describe(`[${kind}] С-14 C that a deletion left stays at open`, () => {
    it('С-14: deletion whose C removal failed keeps the delete; the next open leaves C and the live C', async () => {
      const w = await world(kind);
      const madeB = ok(await createSchema({ adapter: w.st, project: w.p }, 'B', at(T0)));
      let p = madeB.project;

      p = ok(
        await saveContracts(
          { adapter: w.st, project: p },
          { schemaId: w.idA, doc: doc(w.idA), base: { kind: 'absent' } },
          at(T0),
        ),
      ).project;
      p = ok(
        await saveContracts(
          { adapter: w.st, project: p },
          { schemaId: madeB.schema.id, doc: doc(madeB.schema.id), base: { kind: 'absent' } },
          at(T0),
        ),
      ).project;
      w.st.failOn('remove', { match: (path) => path.endsWith('.contracts.json') });
      ok(await deleteSchema({ adapter: w.st, project: p }, w.idA, at(T1)));
      expect(await namesIn(w)).toEqual(['a.contracts.json', 'b.contracts.json', 'b.json']);
      ok(await openProject(w.st, w.dir));
      expect(await namesIn(w)).toEqual(['a.contracts.json', 'b.contracts.json', 'b.json']);
      await expectNameKeepsAtOpen(w.st, w.dir, w.st.join(w.schemas, 'b.contracts.json'));
    });
    it('С-14: deleted by 0.1.0 (entry and S gone, C left) -> C stays byte for byte', async () => {
      const w = await world(kind);

      ok(
        await saveContracts(
          { adapter: w.st, project: w.p },
          { schemaId: w.idA, doc: doc(w.idA), base: { kind: 'absent' } },
          at(T0),
        ),
      );
      const pjPath = w.st.join(w.dir, 'project.json');
      const m = JSON.parse(await readRaw(w, pjPath));

      m.schemas = [];
      await putRaw(w, pjPath, JSON.stringify(m, null, 2) + '\n');
      await w.st.inner.remove(w.st.join(w.schemas, 'a.json'));
      const left = await readRaw(w, w.cA);

      ok(await openProject(w.st, w.dir));
      expect(await namesIn(w)).toEqual(['a.contracts.json']);
      expect(await readRaw(w, w.cA)).toBe(left);
    });
  });

  describe(`[${kind}] С-20 the path of C is held by another schema`, () => {
    /** Rewrites project.json by hand: the given files for the schemas, S text copied to each. */
    async function manifestWith(w: World, files: string[]): Promise<Project> {
      let p = w.p;

      for (let i = 1; i < files.length; i++) {
        p = ok(await createSchema({ adapter: w.st, project: p }, `S${i}`, at(T0))).project;
      }

      const pjPath = w.st.join(w.dir, 'project.json');
      const m = JSON.parse(await readRaw(w, pjPath));

      for (let i = 0; i < files.length; i++) {
        const old = w.st.join(w.dir, m.schemas[i].file);
        const text = await readRaw(w, old);

        await w.st.inner.remove(old);
        m.schemas[i].file = files[i];
        await putRaw(w, w.st.join(w.dir, ...files[i]!.split('/')), text);
      }

      await putRaw(w, pjPath, JSON.stringify(m, null, 2) + '\n');

      return ok(await openProject(w.st, w.dir));
    }

    async function threeRefuse(w: World, p: Project, id: string, held: string, owner: string) {
      const heldText = await readRaw(w, held);
      const pj = await readRaw(w, w.st.join(w.dir, 'project.json'));
      const mark = w.st.log.length;
      const results = [
        err(await loadContracts({ adapter: w.st, project: p }, id)),
        err(
          await saveContracts(
            { adapter: w.st, project: p },
            { schemaId: id, doc: doc(id), base: { kind: 'absent' } },
            at(T1),
          ),
        ),
        err(await setAsideContracts({ adapter: w.st, project: p }, id, at(T1))),
      ];

      for (const e of results) {
        expect(e.code).toBe('contracts_path_conflict');
        expect(e.ownerName).toBe(owner);
      }

      // the log of ScriptedStorage is empty on this path: no read, no write, no check
      expect(callsOn(w, held, mark)).toEqual([]);
      expect(await readRaw(w, held)).toBe(heldText);
      expect(await readRaw(w, w.st.join(w.dir, 'project.json'))).toBe(pj);
    }

    it('С-20 variant 1: "schemas/a.json" and a schema with file "schemas/a.contracts.json": open keeps both, both load, the three functions of a refuse', async () => {
      const w = await world(kind);
      const p0 = await manifestWith(w, ['schemas/a.json', 'schemas/a.contracts.json']);
      const before = await namesIn(w);
      const mark = w.st.log.length;
      const p = ok(await openProject(w.st, w.dir));

      expect(await namesIn(w)).toEqual(before);
      expect(before).toEqual(['a.contracts.json', 'a.json']);
      expect(callsOn(w, w.cA, mark).filter((c) => !/^read/.test(c.op))).toEqual([]);
      const idHolder = p.manifest.schemas[1]!.id;

      ok(await loadSchema(w.st, p, w.idA));
      ok(await loadSchema(w.st, p, idHolder));
      expect(p0.manifest.schemas[1]!.name).toBe('S1');
      await threeRefuse(w, p, w.idA, w.cA, 'S1');
      await expectNameKeepsAtOpen(w.st, w.dir, w.cA);
    });
    it('С-20 variant 2: a schema with file "schemas/foo.contracts.json" and no "foo.json": open keeps it and it loads', async () => {
      const w = await world(kind);

      await manifestWith(w, ['schemas/foo.contracts.json']);
      const p = ok(await openProject(w.st, w.dir));

      expect(await namesIn(w)).toEqual(['foo.contracts.json']);
      ok(await loadSchema(w.st, p, w.idA));
      await expectNameKeepsAtOpen(w.st, w.dir, w.st.join(w.schemas, 'foo.contracts.json'));
    });
    it('С-20 variant 2b: plus an entry "schemas/foo" whose C path is that file: the three functions of foo refuse', async () => {
      const w = await world(kind);
      const p0 = await manifestWith(w, ['schemas/foo.contracts.json', 'schemas/foo']);
      const p = ok(await openProject(w.st, w.dir));

      expect(await namesIn(w)).toEqual(['foo', 'foo.contracts.json']);
      const held = w.st.join(w.schemas, 'foo.contracts.json');

      await threeRefuse(w, p, p0.manifest.schemas[1]!.id, held, p0.manifest.schemas[0]!.name);
      await expectNameKeepsAtOpen(w.st, w.dir, held);
    });
  });

  describe(`[${kind}] С-21 a C that appeared before the first write`, () => {
    const copyName = `a.contracts.${STAMP}.bak.json`;
    const appeared = (w: World) => cText(w.idA, '/from-git');

    async function writeOver(w: World, base: ContractsBase) {
      return saveContracts(
        { adapter: w.st, project: w.p },
        { schemaId: w.idA, doc: doc(w.idA, '/from-app'), base },
        at(T1),
      );
    }

    it('С-21 absent: copy with the bytes that appeared, then C; aside is the copy', async () => {
      const w = await world(kind);

      expect(ok(await loadContracts({ adapter: w.st, project: w.p }, w.idA)).kind).toBe('absent');
      await putRaw(w, w.cA, appeared(w));
      const r = ok(await writeOver(w, { kind: 'absent' }));

      expect(r.aside).toBe(w.st.join(w.schemas, copyName));
      expect(await readRaw(w, r.aside!)).toBe(appeared(w));
      expect(await readRaw(w, w.cA)).toContain('"/from-app"');
    });
    it('С-21 leftover: the owner changed -> copy, then C', async () => {
      const w = await world(kind);

      await putRaw(w, w.cA, cText('sch_gone'));
      expect(ok(await loadContracts({ adapter: w.st, project: w.p }, w.idA))).toEqual({
        kind: 'leftover',
        ownerId: 'sch_gone',
      });
      const other = cText('sch_other', '/pulled');

      await putRaw(w, w.cA, other);
      const r = ok(await writeOver(w, { kind: 'leftover', ownerId: 'sch_gone' }));

      expect(r.aside).toBe(w.st.join(w.schemas, copyName));
      expect(await readRaw(w, r.aside!)).toBe(other);
      expect(await readRaw(w, w.cA)).toContain('"/from-app"');
    });
    it('С-21 missing + Start over: the index promised contracts, C was absent, then appeared -> copy, then the empty C', async () => {
      const w = await world(kind);
      const p = ok(
        await saveSchema({ adapter: w.st, project: w.p }, withEdge(w.schemaA, 3), at(T0)),
      );

      expect(ok(await loadContracts({ adapter: w.st, project: p }, w.idA)).kind).toBe('absent');
      await putRaw(w, w.cA, appeared(w));
      const r = ok(await setAsideContracts({ adapter: w.st, project: p }, w.idA, at(T1)));

      expect(r.aside).toBe(w.st.join(w.schemas, copyName));
      expect(await readRaw(w, r.aside!)).toBe(appeared(w));
      const own = parseContractsFile(await readRaw(w, w.cA));

      expect(own.ok && own.data).toEqual({ formatVersion: 1, schemaId: w.idA, edges: {} });
    });
    const failing: [string, (w: World) => Promise<unknown>][] = [
      ['absent', (w) => writeOver(w, { kind: 'absent' })],
      ['leftover', (w) => writeOver(w, { kind: 'leftover', ownerId: 'sch_gone' })],
      [
        'missing + Start over',
        (w) => setAsideContracts({ adapter: w.st, project: w.p }, w.idA, at(T1)),
      ],
    ];

    for (const [label, act] of failing) {
      it(`С-21 ${label}: the copy fails -> C is not written, the error is returned, project.json unchanged`, async () => {
        const w = await world(kind);
        const there = cText('sch_other', '/pulled');

        await putRaw(w, w.cA, there);
        const pj = await readRaw(w, w.st.join(w.dir, 'project.json'));

        w.st.failOn('writeText', { match: (path) => path.endsWith('.bak.json') });
        // the copy is written as bytes since SSD-577 (R1-1); either write of the copy fails
        w.st.failOn('writeBytes', { match: (path) => path.endsWith('.bak.json') });
        const r = (await act(w)) as { ok: boolean };

        expect(r.ok).toBe(false);
        expect(await readRaw(w, w.cA)).toBe(there);
        expect(await namesIn(w)).toEqual(['a.contracts.json', 'a.json']);
        expect(await readRaw(w, w.st.join(w.dir, 'project.json'))).toBe(pj);
      });
    }
  });
}

describe('controls of this file', () => {
  it('the disk backend is a real folder (the disk runs are not a second memory run)', async () => {
    const b = await createBackend('disk');

    backends.push(b);
    expect((await fs.stat(b.root)).isDirectory()).toBe(true);
  });
});
