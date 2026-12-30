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

function at(iso: string) {
  return { now: () => new Date(iso) };
}

function ok<Value>(result: { ok: true; value: Value } | { ok: false; error: unknown }): Value {
  if (!result.ok) {
    throw new Error(`expected ok, got ${JSON.stringify(result.error)}`);
  }

  return result.value;
}

function err<Value>(result: { ok: true; value: Value } | { ok: false; error: unknown }): {
  code: string;
  path?: string;
  ownerName?: string;
} {
  if (result.ok) {
    throw new Error(`expected an error, got ${JSON.stringify(result.value)}`);
  }

  return result.error as { code: string; path?: string; ownerName?: string };
}

/** A contracts file text written by hand (not by the serializer under test). */
function cText(schemaId: string, path = '/v1', formatVersion = 1) {
  return `{\n  "formatVersion": ${formatVersion},\n  "schemaId": ${JSON.stringify(schemaId)},\n  "edges": {\n    "e_1": [\n      {\n        "id": "c_1",\n        "form": "http",\n        "method": "GET",\n        "path": ${JSON.stringify(path)}\n      }\n    ]\n  }\n}\n`;
}

function doc(schemaId: string, path = '/v1'): ContractsFile {
  return {
    formatVersion: 1,
    schemaId,
    edges: { e_1: [{ id: 'c_1', form: 'http', method: 'GET', path }] },
  } as unknown as ContractsFile;
}

/** The schema with two services and one http edge; `count` is the index `contractCount` (FR-95). */
function withEdge(schema: SchemaFile, count?: number): SchemaFile {
  return {
    ...schema,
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
  } as unknown as SchemaFile;
}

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
  for (const backend of backends.splice(0)) {
    await backend.cleanup();
  }
});

async function createWorld(kind: 'memory' | 'disk'): Promise<World> {
  const backend = await createBackend(kind, (inner) => new ScriptedStorage(inner));

  backends.push(backend);
  const st = backend.adapter as ScriptedStorage;
  let project = ok(await createProject(st, { root: backend.root, name: 'Proj' }, at(T0)));
  const made = ok(await createSchema({ adapter: st, project }, 'A', at(T0)));

  project = made.project;
  const schemas = st.join(project.dir, 'schemas');

  return {
    b: backend,
    st,
    dir: project.dir,
    schemas,
    p: project,
    idA: made.schema.id,
    schemaA: made.schema,
    cA: st.join(schemas, 'a.contracts.json'),
  };
}

/** Writes past the scripted layer, as another program (git, a sync client) would. */
function putRaw(world: World, path: string, text: string) {
  return world.st.inner.writeText(path, text);
}

function readRaw(world: World, path: string) {
  return world.st.inner.readText(path);
}

async function namesIn(world: World) {
  return (await world.st.inner.list(world.schemas)).map((entry) => entry.name).sort();
}

function key(path: string) {
  return path.normalize('NFC').toLowerCase();
}

/** Calls logged from `from` on that path (case-insensitive), any operation. */
function callsOn(world: World, path: string, from: number) {
  return world.st.log.slice(from).filter((call) => key(call.path) === key(path));
}

for (const kind of ['memory', 'disk'] as const) {
  describe(`[${kind}] С-01 a failed write of S keeps the schema before it, index included`, () => {
    it('С-01: S with contractCount 1; the next write (count 2) fails and leaves a temp file; open removes the temp, S is the old one', async () => {
      const world = await createWorld(kind);
      const project = ok(
        await saveSchema(
          { adapter: world.st, project: world.p },
          withEdge(world.schemaA, 1),
          at(T0),
        ),
      );
      const sPath = world.st.join(world.schemas, 'a.json');
      const before = await readRaw(world, sPath);

      world.st.failOn('writeText', { match: sPath });
      expect(
        err(await saveSchema({ adapter: world.st, project }, withEdge(world.schemaA, 2), at(T1)))
          .code,
      ).toBeTruthy();
      const temp = '.a.json.k3x9.tmp';

      expect(isTempFileName(temp)).toBe(true);
      await putRaw(world, world.st.join(world.schemas, temp), '{"half":');
      const reopened = ok(await openProject(world.st, world.dir));

      expect(await namesIn(world)).toEqual(['a.json']);
      expect(await readRaw(world, sPath)).toBe(before);
      const schema = ok(await loadSchema(world.st, reopened, world.idA));

      expect((schema.edges[0] as { contractCount?: number }).contractCount).toBe(1);
    });
  });

  describe(`[${kind}] С-02 a failed write of C keeps the contracts before it`, () => {
    it('С-02: C written once; the next write fails and leaves ".a.contracts.json.<nonce>.tmp"; open removes it, C is the old one', async () => {
      const world = await createWorld(kind);

      ok(
        await saveContracts(
          { adapter: world.st, project: world.p },
          { schemaId: world.idA, doc: doc(world.idA, '/v1'), base: { kind: 'absent' } },
          at(T0),
        ),
      );
      const before = await readRaw(world, world.cA);

      world.st.failOn('writeText', { match: world.cA });
      expect(
        err(
          await saveContracts(
            { adapter: world.st, project: world.p },
            { schemaId: world.idA, doc: doc(world.idA, '/v2'), base: { kind: 'ours' } },
            at(T1),
          ),
        ).code,
      ).toBeTruthy();
      const temp = '.a.contracts.json.0p7q.tmp';

      // the temp name of a C write fits the pattern 0.1.0 and this version clean up
      expect(isTempFileName(temp)).toBe(true);
      await putRaw(world, world.st.join(world.schemas, temp), '{"formatVersion":1,"sch');
      const reopened = ok(await openProject(world.st, world.dir));

      expect(await namesIn(world)).toEqual(['a.contracts.json', 'a.json']);
      expect(await readRaw(world, world.cA)).toBe(before);
      const load = ok(await loadContracts({ adapter: world.st, project: reopened }, world.idA));

      expect(load.kind).toBe('ours');
      expect(JSON.stringify(load)).toContain('"/v1"');
      await expectNameKeepsAtOpen(world.st, world.dir, world.cA);
    });
  });

  describe(`[${kind}] С-03 a failed C after a written S of one cycle`, () => {
    it('С-03 (Gherkin): S is new after reopen, C is the last good one; the index may disagree with C until loaded', async () => {
      const world = await createWorld(kind);
      let project = ok(
        await saveSchema(
          { adapter: world.st, project: world.p },
          withEdge(world.schemaA, 1),
          at(T0),
        ),
      );

      project = ok(
        await saveContracts(
          { adapter: world.st, project },
          { schemaId: world.idA, doc: doc(world.idA, '/v1'), base: { kind: 'absent' } },
          at(T0),
        ),
      ).project;
      const goodC = await readRaw(world, world.cA);

      // the cycle: S with two contracts on e_1, then C with two
      project = ok(
        await saveSchema({ adapter: world.st, project }, withEdge(world.schemaA, 2), at(T1)),
      );
      world.st.failOn('writeText', { match: world.cA });
      const two = doc(world.idA, '/v1') as unknown as { edges: Record<string, unknown[]> };

      two.edges['e_1']!.push({ id: 'c_2', form: 'http', method: 'POST', path: '/v2' });
      expect(
        err(
          await saveContracts(
            { adapter: world.st, project },
            { schemaId: world.idA, doc: two as unknown as ContractsFile, base: { kind: 'ours' } },
            at(T1),
          ),
        ).code,
      ).toBeTruthy();
      const reopened = ok(await openProject(world.st, world.dir));
      const schema = ok(await loadSchema(world.st, reopened, world.idA));

      expect((schema.edges[0] as { contractCount?: number }).contractCount).toBe(2);
      expect(await readRaw(world, world.cA)).toBe(goodC);
      const load = ok(await loadContracts({ adapter: world.st, project: reopened }, world.idA));

      if (load.kind !== 'ours') {
        throw new Error(load.kind);
      }

      expect(load.doc.edges['e_1']).toHaveLength(1);
      await expectNameKeepsAtOpen(world.st, world.dir, world.cA);
    });
  });

  describe(`[${kind}] С-06 no C, empty index`, () => {
    it('С-06: loadContracts is absent and writes nothing; the first write creates the file without a copy', async () => {
      const world = await createWorld(kind);
      const project = ok(
        await saveSchema({ adapter: world.st, project: world.p }, withEdge(world.schemaA), at(T0)),
      );
      const mark = world.st.log.length;

      expect(ok(await loadContracts({ adapter: world.st, project }, world.idA))).toEqual({
        kind: 'absent',
      });
      expect(callsOn(world, world.cA, mark).map((call) => call.op)).toEqual(['readText']);
      expect(await namesIn(world)).toEqual(['a.json']);
      const written = ok(
        await saveContracts(
          { adapter: world.st, project },
          { schemaId: world.idA, doc: doc(world.idA), base: { kind: 'absent' } },
          at(T1),
        ),
      );

      expect(written.aside).toBeNull();
      expect(await namesIn(world)).toEqual(['a.contracts.json', 'a.json']);
      const parsed = parseContractsFile(await readRaw(world, world.cA));

      expect(parsed.ok && parsed.data.schemaId).toBe(world.idA);
    });
  });

  describe(`[${kind}] С-08 a damaged C is never overwritten; "Start over" copies it first`, () => {
    const VARIANTS: [string, (world: World) => Promise<string>][] = [
      ['not JSON', async () => '{"formatVersion": 1, "schemaId": '],
      [
        'wrong shape',
        async (world) => `{"formatVersion":1,"schemaId":${JSON.stringify(world.idA)},"edges":[]}`,
      ],
      [
        'key __proto__',
        async (world) =>
          `{"formatVersion":1,"schemaId":${JSON.stringify(world.idA)},"edges":{"__proto__":[{"id":"c_1","form":"generic"}]}}`,
      ],
      [
        'a file of another kind (a schema)',
        (world) => readRaw(world, world.st.join(world.schemas, 'a.json')),
      ],
    ];

    for (const [label, text] of VARIANTS) {
      it(`С-08 ${label}: loadContracts -> corrupt with the path, bytes kept; Start over -> copy, then empty C`, async () => {
        const world = await createWorld(kind);
        const bad = await text(world);

        await putRaw(world, world.cA, bad);
        const mark = world.st.log.length;
        const failure = err(
          await loadContracts({ adapter: world.st, project: world.p }, world.idA),
        );

        expect(failure.code).toBe('corrupt');
        expect(key(failure.path ?? '')).toBe(key(world.cA));
        expect(callsOn(world, world.cA, mark).every((call) => call.op === 'readText')).toBe(true);
        expect(await readRaw(world, world.cA)).toBe(bad);
        const setAside = ok(
          await setAsideContracts({ adapter: world.st, project: world.p }, world.idA, at(T1)),
        );
        const copy = world.st.join(world.schemas, `a.contracts.${STAMP}.bak.json`);

        expect(setAside.aside).toBe(copy);
        expect(await readRaw(world, copy)).toBe(bad);
        const fresh = parseContractsFile(await readRaw(world, world.cA));

        expect(fresh.ok && fresh.data).toEqual({
          formatVersion: 1,
          schemaId: world.idA,
          edges: {},
        });
      });
    }

    it('С-08: a failed copy on Start over changes nothing on disk and returns the error', async () => {
      const world = await createWorld(kind);

      await putRaw(world, world.cA, '{broken');
      const pj = await readRaw(world, world.st.join(world.dir, 'project.json'));

      world.st.failOn('writeText', { match: (path) => path.endsWith('.bak.json') });
      // the copy is written as bytes since SSD-577 (R1-1); either write of the copy fails
      world.st.failOn('writeBytes', { match: (path) => path.endsWith('.bak.json') });
      expect(
        err(await setAsideContracts({ adapter: world.st, project: world.p }, world.idA, at(T1)))
          .code,
      ).toBeTruthy();
      expect(await readRaw(world, world.cA)).toBe('{broken');
      expect(await namesIn(world)).toEqual(['a.contracts.json', 'a.json']);
      expect(await readRaw(world, world.st.join(world.dir, 'project.json'))).toBe(pj);
    });
  });

  describe(`[${kind}] С-09 C of a newer version is never written`, () => {
    it('С-09: load -> newer_version; save on any base and Start over refuse; no copy, no write on the path', async () => {
      const world = await createWorld(kind);
      const newer = cText(world.idA, '/future', 2);

      await putRaw(world, world.cA, newer);
      const mark = world.st.log.length;

      expect(
        err(await loadContracts({ adapter: world.st, project: world.p }, world.idA)).code,
      ).toBe('newer_version');

      for (const base of [
        { kind: 'absent' },
        { kind: 'leftover', ownerId: 'sch_gone' },
      ] as ContractsBase[]) {
        expect(
          err(
            await saveContracts(
              { adapter: world.st, project: world.p },
              { schemaId: world.idA, doc: doc(world.idA), base },
              at(T1),
            ),
          ).code,
        ).toBe('newer_version');
      }

      expect(
        err(await setAsideContracts({ adapter: world.st, project: world.p }, world.idA, at(T1)))
          .code,
      ).toBe('newer_version');
      expect(callsOn(world, world.cA, mark).filter((call) => !/^read/.test(call.op))).toEqual([]);
      expect(await readRaw(world, world.cA)).toBe(newer);
      expect(await namesIn(world)).toEqual(['a.contracts.json', 'a.json']);
    });
  });

  describe(`[${kind}] С-10 orphans of C`, () => {
    it('С-10: storage reads the orphan record as it is; dropped in memory, it leaves the disk with the first write of C', async () => {
      const world = await createWorld(kind);
      const project = ok(
        await saveSchema(
          { adapter: world.st, project: world.p },
          withEdge(world.schemaA, 1),
          at(T0),
        ),
      );
      const withOrphan = cText(world.idA).replace(
        '\n  }\n}\n',
        ',\n    "e_gone": [\n      {\n        "id": "c_9",\n        "form": "generic"\n      }\n    ]\n  }\n}\n',
      );

      await putRaw(world, world.cA, withOrphan);
      const load = ok(await loadContracts({ adapter: world.st, project }, world.idA));

      if (load.kind !== 'ours') {
        throw new Error(load.kind);
      }

      expect(Object.keys(load.doc.edges).sort()).toEqual(['e_1', 'e_gone']);
      const kept = dropOrphans(load.doc, new Set(['e_1']));

      ok(
        await saveContracts(
          { adapter: world.st, project },
          { schemaId: world.idA, doc: kept, base: { kind: 'ours' } },
          at(T1),
        ),
      );
      // hand oracle: the file is the same text without the orphan record
      expect(await readRaw(world, world.cA)).toBe(cText(world.idA));
    });
  });

  describe(`[${kind}] С-12 C left by a deleted schema reads as absent`, () => {
    it('С-12 (Gherkin): schemaId of a schema not in project.json -> leftover with its ownerId; the first write copies it, then replaces it (SSD-804)', async () => {
      const world = await createWorld(kind);

      await putRaw(world, world.cA, cText('sch_gone'));
      const mark = world.st.log.length;

      expect(ok(await loadContracts({ adapter: world.st, project: world.p }, world.idA))).toEqual({
        kind: 'leftover',
        ownerId: 'sch_gone',
      });
      expect(callsOn(world, world.cA, mark).map((call) => call.op)).toEqual(['readText']);
      const written = ok(
        await saveContracts(
          { adapter: world.st, project: world.p },
          {
            schemaId: world.idA,
            doc: doc(world.idA, '/mine'),
            base: { kind: 'leftover', ownerId: 'sch_gone' },
          },
          at(T1),
        ),
      );
      const copy = `a.contracts.${STAMP}.bak.json`;

      expect(written.aside).toBe(world.st.join(world.schemas, copy));
      expect(await namesIn(world)).toEqual([copy, 'a.contracts.json', 'a.json'].sort());
      expect(await readRaw(world, written.aside!)).toBe(cText('sch_gone'));
      expect(await readRaw(world, world.cA)).toContain('"/mine"');
    });
  });

  describe(`[${kind}] С-13 C of another live schema`, () => {
    it('С-13: foreign with the owner id, nothing written; Start over copies it aside and writes an own empty C', async () => {
      const world = await createWorld(kind);
      const madeB = ok(await createSchema({ adapter: world.st, project: world.p }, 'B', at(T0)));
      const project = madeB.project;
      const foreign = cText(madeB.schema.id, '/of-b');

      await putRaw(world, world.cA, foreign);
      const bFile = await readRaw(world, world.st.join(world.schemas, 'b.json'));
      const mark = world.st.log.length;

      expect(ok(await loadContracts({ adapter: world.st, project }, world.idA))).toEqual({
        kind: 'foreign',
        ownerId: madeB.schema.id,
      });
      expect(callsOn(world, world.cA, mark).map((call) => call.op)).toEqual(['readText']);
      expect(await readRaw(world, world.cA)).toBe(foreign);
      const setAside = ok(
        await setAsideContracts({ adapter: world.st, project }, world.idA, at(T1)),
      );

      expect(setAside.aside).toBe(world.st.join(world.schemas, `a.contracts.${STAMP}.bak.json`));
      expect(await readRaw(world, setAside.aside!)).toBe(foreign);
      const own = parseContractsFile(await readRaw(world, world.cA));

      expect(own.ok && own.data).toEqual({ formatVersion: 1, schemaId: world.idA, edges: {} });
      expect(await readRaw(world, world.st.join(world.schemas, 'b.json'))).toBe(bFile);
    });
  });

  describe(`[${kind}] С-14 C that a deletion left stays at open`, () => {
    it('С-14: deletion whose C removal failed keeps the delete; the next open leaves C and the live C', async () => {
      const world = await createWorld(kind);
      const madeB = ok(await createSchema({ adapter: world.st, project: world.p }, 'B', at(T0)));
      let project = madeB.project;

      project = ok(
        await saveContracts(
          { adapter: world.st, project },
          { schemaId: world.idA, doc: doc(world.idA), base: { kind: 'absent' } },
          at(T0),
        ),
      ).project;
      project = ok(
        await saveContracts(
          { adapter: world.st, project },
          { schemaId: madeB.schema.id, doc: doc(madeB.schema.id), base: { kind: 'absent' } },
          at(T0),
        ),
      ).project;
      world.st.failOn('remove', { match: (path) => path.endsWith('.contracts.json') });
      ok(await deleteSchema({ adapter: world.st, project }, world.idA, at(T1)));
      expect(await namesIn(world)).toEqual(['a.contracts.json', 'b.contracts.json', 'b.json']);
      ok(await openProject(world.st, world.dir));
      expect(await namesIn(world)).toEqual(['a.contracts.json', 'b.contracts.json', 'b.json']);
      await expectNameKeepsAtOpen(
        world.st,
        world.dir,
        world.st.join(world.schemas, 'b.contracts.json'),
      );
    });
    it('С-14: deleted by 0.1.0 (entry and S gone, C left) -> C stays byte for byte', async () => {
      const world = await createWorld(kind);

      ok(
        await saveContracts(
          { adapter: world.st, project: world.p },
          { schemaId: world.idA, doc: doc(world.idA), base: { kind: 'absent' } },
          at(T0),
        ),
      );
      const pjPath = world.st.join(world.dir, 'project.json');
      const manifest = JSON.parse(await readRaw(world, pjPath));

      manifest.schemas = [];
      await putRaw(world, pjPath, JSON.stringify(manifest, null, 2) + '\n');
      await world.st.inner.remove(world.st.join(world.schemas, 'a.json'));
      const left = await readRaw(world, world.cA);

      ok(await openProject(world.st, world.dir));
      expect(await namesIn(world)).toEqual(['a.contracts.json']);
      expect(await readRaw(world, world.cA)).toBe(left);
    });
  });

  describe(`[${kind}] С-20 the path of C is held by another schema`, () => {
    /** Rewrites project.json by hand: the given files for the schemas, S text copied to each. */
    async function manifestWith(world: World, files: string[]): Promise<Project> {
      let project = world.p;

      for (let i = 1; i < files.length; i++) {
        project = ok(await createSchema({ adapter: world.st, project }, `S${i}`, at(T0))).project;
      }

      const pjPath = world.st.join(world.dir, 'project.json');
      const manifest = JSON.parse(await readRaw(world, pjPath));

      for (let i = 0; i < files.length; i++) {
        const old = world.st.join(world.dir, manifest.schemas[i].file);
        const text = await readRaw(world, old);

        await world.st.inner.remove(old);
        manifest.schemas[i].file = files[i];
        await putRaw(world, world.st.join(world.dir, ...files[i]!.split('/')), text);
      }

      await putRaw(world, pjPath, JSON.stringify(manifest, null, 2) + '\n');

      return ok(await openProject(world.st, world.dir));
    }

    async function threeRefuse(
      world: World,
      project: Project,
      id: string,
      held: string,
      owner: string,
    ) {
      const heldText = await readRaw(world, held);
      const pj = await readRaw(world, world.st.join(world.dir, 'project.json'));
      const mark = world.st.log.length;
      const results = [
        err(await loadContracts({ adapter: world.st, project }, id)),
        err(
          await saveContracts(
            { adapter: world.st, project },
            { schemaId: id, doc: doc(id), base: { kind: 'absent' } },
            at(T1),
          ),
        ),
        err(await setAsideContracts({ adapter: world.st, project }, id, at(T1))),
      ];

      for (const failure of results) {
        expect(failure.code).toBe('contracts_path_conflict');
        expect(failure.ownerName).toBe(owner);
      }

      // the log of ScriptedStorage is empty on this path: no read, no write, no check
      expect(callsOn(world, held, mark)).toEqual([]);
      expect(await readRaw(world, held)).toBe(heldText);
      expect(await readRaw(world, world.st.join(world.dir, 'project.json'))).toBe(pj);
    }

    it('С-20 variant 1: "schemas/a.json" and a schema with file "schemas/a.contracts.json": open keeps both, both load, the three functions of a refuse', async () => {
      const world = await createWorld(kind);
      const p0 = await manifestWith(world, ['schemas/a.json', 'schemas/a.contracts.json']);
      const before = await namesIn(world);
      const mark = world.st.log.length;
      const project = ok(await openProject(world.st, world.dir));

      expect(await namesIn(world)).toEqual(before);
      expect(before).toEqual(['a.contracts.json', 'a.json']);
      expect(callsOn(world, world.cA, mark).filter((call) => !/^read/.test(call.op))).toEqual([]);
      const idHolder = project.manifest.schemas[1]!.id;

      ok(await loadSchema(world.st, project, world.idA));
      ok(await loadSchema(world.st, project, idHolder));
      expect(p0.manifest.schemas[1]!.name).toBe('S1');
      await threeRefuse(world, project, world.idA, world.cA, 'S1');
      await expectNameKeepsAtOpen(world.st, world.dir, world.cA);
    });
    it('С-20 variant 2: a schema with file "schemas/foo.contracts.json" and no "foo.json": open keeps it and it loads', async () => {
      const world = await createWorld(kind);

      await manifestWith(world, ['schemas/foo.contracts.json']);
      const project = ok(await openProject(world.st, world.dir));

      expect(await namesIn(world)).toEqual(['foo.contracts.json']);
      ok(await loadSchema(world.st, project, world.idA));
      await expectNameKeepsAtOpen(
        world.st,
        world.dir,
        world.st.join(world.schemas, 'foo.contracts.json'),
      );
    });
    it('С-20 variant 2b: plus an entry "schemas/foo" whose C path is that file: the three functions of foo refuse', async () => {
      const world = await createWorld(kind);
      const p0 = await manifestWith(world, ['schemas/foo.contracts.json', 'schemas/foo']);
      const project = ok(await openProject(world.st, world.dir));

      expect(await namesIn(world)).toEqual(['foo', 'foo.contracts.json']);
      const held = world.st.join(world.schemas, 'foo.contracts.json');

      await threeRefuse(
        world,
        project,
        p0.manifest.schemas[1]!.id,
        held,
        p0.manifest.schemas[0]!.name,
      );
      await expectNameKeepsAtOpen(world.st, world.dir, held);
    });
  });

  describe(`[${kind}] С-21 a C that appeared before the first write`, () => {
    const copyName = `a.contracts.${STAMP}.bak.json`;
    const appeared = (world: World) => cText(world.idA, '/from-git');

    async function writeOver(world: World, base: ContractsBase) {
      return saveContracts(
        { adapter: world.st, project: world.p },
        { schemaId: world.idA, doc: doc(world.idA, '/from-app'), base },
        at(T1),
      );
    }

    it('С-21 absent: copy with the bytes that appeared, then C; aside is the copy', async () => {
      const world = await createWorld(kind);

      expect(ok(await loadContracts({ adapter: world.st, project: world.p }, world.idA)).kind).toBe(
        'absent',
      );
      await putRaw(world, world.cA, appeared(world));
      const written = ok(await writeOver(world, { kind: 'absent' }));

      expect(written.aside).toBe(world.st.join(world.schemas, copyName));
      expect(await readRaw(world, written.aside!)).toBe(appeared(world));
      expect(await readRaw(world, world.cA)).toContain('"/from-app"');
    });
    it('С-21 leftover: the owner changed -> copy, then C', async () => {
      const world = await createWorld(kind);

      await putRaw(world, world.cA, cText('sch_gone'));
      expect(ok(await loadContracts({ adapter: world.st, project: world.p }, world.idA))).toEqual({
        kind: 'leftover',
        ownerId: 'sch_gone',
      });
      const other = cText('sch_other', '/pulled');

      await putRaw(world, world.cA, other);
      const written = ok(await writeOver(world, { kind: 'leftover', ownerId: 'sch_gone' }));

      expect(written.aside).toBe(world.st.join(world.schemas, copyName));
      expect(await readRaw(world, written.aside!)).toBe(other);
      expect(await readRaw(world, world.cA)).toContain('"/from-app"');
    });
    it('С-21 missing + Start over: the index promised contracts, C was absent, then appeared -> copy, then the empty C', async () => {
      const world = await createWorld(kind);
      const project = ok(
        await saveSchema(
          { adapter: world.st, project: world.p },
          withEdge(world.schemaA, 3),
          at(T0),
        ),
      );

      expect(ok(await loadContracts({ adapter: world.st, project }, world.idA)).kind).toBe(
        'absent',
      );
      await putRaw(world, world.cA, appeared(world));
      const setAside = ok(
        await setAsideContracts({ adapter: world.st, project }, world.idA, at(T1)),
      );

      expect(setAside.aside).toBe(world.st.join(world.schemas, copyName));
      expect(await readRaw(world, setAside.aside!)).toBe(appeared(world));
      const own = parseContractsFile(await readRaw(world, world.cA));

      expect(own.ok && own.data).toEqual({ formatVersion: 1, schemaId: world.idA, edges: {} });
    });
    const failing: [string, (world: World) => Promise<unknown>][] = [
      ['absent', (world) => writeOver(world, { kind: 'absent' })],
      ['leftover', (world) => writeOver(world, { kind: 'leftover', ownerId: 'sch_gone' })],
      [
        'missing + Start over',
        (world) => setAsideContracts({ adapter: world.st, project: world.p }, world.idA, at(T1)),
      ],
    ];

    for (const [label, act] of failing) {
      it(`С-21 ${label}: the copy fails -> C is not written, the error is returned, project.json unchanged`, async () => {
        const world = await createWorld(kind);
        const there = cText('sch_other', '/pulled');

        await putRaw(world, world.cA, there);
        const pj = await readRaw(world, world.st.join(world.dir, 'project.json'));

        world.st.failOn('writeText', { match: (path) => path.endsWith('.bak.json') });
        // the copy is written as bytes since SSD-577 (R1-1); either write of the copy fails
        world.st.failOn('writeBytes', { match: (path) => path.endsWith('.bak.json') });
        const result = (await act(world)) as { ok: boolean };

        expect(result.ok).toBe(false);
        expect(await readRaw(world, world.cA)).toBe(there);
        expect(await namesIn(world)).toEqual(['a.contracts.json', 'a.json']);
        expect(await readRaw(world, world.st.join(world.dir, 'project.json'))).toBe(pj);
      });
    }
  });
}

describe('controls of this file', () => {
  it('the disk backend is a real folder (the disk runs are not a second memory run)', async () => {
    const backend = await createBackend('disk');

    backends.push(backend);
    expect((await fs.stat(backend.root)).isDirectory()).toBe(true);
  });
});
