// The failure table of the contracts files at the storage level, one block per row, on memory and on a real disk.
// See docs/code/storage.md, "Contracts files".
import { promises as fs } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { ContractsBase } from '@/common/types/storage/projects/contracts/contracts';
import type { Project } from '@/common/types/storage/projects/project';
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
import { FIRST_DAY, LATER_DAY, clockAt } from '@/storage/testing/clock';
import { unwrap } from '@/storage/testing/results';
import { learnedBase, readBase, unmarkedBase } from '@/storage/testing/contracts-base';
import { expectNameKeepsAtOpen } from './held-by-name';

// Hand-computed from the time of the test clock: <YYYYMMDDTHHmmssZ>, UTC, no colons
const STAMP = '20261218T102030Z';

function error<Value>(result: { ok: true; value: Value } | { ok: false; error: unknown }): {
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
function contractsText(schemaId: string, path = '/v1', formatVersion = 1) {
  return `{\n  "formatVersion": ${formatVersion},\n  "schemaId": ${JSON.stringify(schemaId)},\n  "edges": {\n    "e_1": [\n      {\n        "id": "c_1",\n        "form": "http",\n        "method": "GET",\n        "path": ${JSON.stringify(path)}\n      }\n    ]\n  }\n}\n`;
}

function doc(schemaId: string, path = '/v1'): ContractsFile {
  return {
    formatVersion: 1,
    schemaId,
    edges: { e_1: [{ id: 'c_1', form: 'http', method: 'GET', path }] },
  } as unknown as ContractsFile;
}

async function saveFirstCycle(world: World) {
  const withSchema = unwrap(
    await saveSchema(
      { adapter: world.storage, project: world.project },
      withEdge(world.schemaA, 1),
      clockAt(FIRST_DAY),
    ),
  );
  const { project } = unwrap(
    await saveContracts(
      { adapter: world.storage, project: withSchema },
      { schemaId: world.idA, doc: doc(world.idA, '/v1'), base: { kind: 'absent' } },
      clockAt(FIRST_DAY),
    ),
  );

  return { project, contracts: await readRaw(world, world.contractsPathA) };
}

async function loadOwnContracts(world: World, project: World['project']) {
  const load = unwrap(await loadContracts({ adapter: world.storage, project }, world.idA));

  if (load.kind !== 'ours') {
    throw new Error(load.kind);
  }

  return load;
}

/** The schema with two services and one http edge; `count` is its index `contractCount`. */
function withEdge(schema: SchemaFile, count?: number): SchemaFile {
  const edge: Record<string, unknown> = {
    id: 'e_1',
    type: 'http',
    from: { node: 'n_a' },
    to: { node: 'n_b' },
  };

  if (count !== undefined) {
    edge.contractCount = count;
  }

  return {
    ...schema,
    nodes: [
      { id: 'n_a', type: 'service', name: 'A' },
      { id: 'n_b', type: 'service', name: 'B' },
    ],
    edges: [edge],
  } as unknown as SchemaFile;
}

interface World {
  backend: Backend;
  storage: ScriptedStorage;
  dir: string;
  schemas: string;
  project: Project;
  idA: string;
  schemaA: SchemaFile;
  contractsPathA: string;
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
  const storage = backend.adapter as ScriptedStorage;
  let project = unwrap(
    await createProject(storage, { root: backend.root, name: 'Proj' }, clockAt(FIRST_DAY)),
  );
  const made = unwrap(await createSchema({ adapter: storage, project }, 'A', clockAt(FIRST_DAY)));

  project = made.project;
  const schemas = storage.join(project.dir, 'schemas');

  return {
    backend,
    storage,
    dir: project.dir,
    schemas,
    project,
    idA: made.schema.id,
    schemaA: made.schema,
    contractsPathA: storage.join(schemas, 'a.contracts.json'),
  };
}

/** Writes past the scripted layer, as another program (git, a sync client) would. */
function putRaw(world: World, path: string, text: string) {
  return world.storage.inner.writeText(path, text);
}

function readRaw(world: World, path: string) {
  return world.storage.inner.readText(path);
}

async function namesIn(world: World) {
  return (await world.storage.inner.list(world.schemas)).map((entry) => entry.name).sort();
}

function key(path: string) {
  return path.normalize('NFC').toLowerCase();
}

/** Calls logged from `from` on that path (case-insensitive), any operation. */
function callsOn(world: World, path: string, from: number) {
  return world.storage.log.slice(from).filter((call) => key(call.path) === key(path));
}

for (const kind of ['memory', 'disk'] as const) {
  describe(`[${kind}] a failed schema write keeps the schema before it, index included`, () => {
    it('a schema with contractCount 1; the next write (count 2) fails and leaves a temp file; open removes the temp, the schema is the old one', async () => {
      const world = await createWorld(kind);
      const project = unwrap(
        await saveSchema(
          { adapter: world.storage, project: world.project },
          withEdge(world.schemaA, 1),
          clockAt(FIRST_DAY),
        ),
      );
      const schemaPath = world.storage.join(world.schemas, 'a.json');
      const before = await readRaw(world, schemaPath);

      world.storage.failOn('writeText', { match: schemaPath });
      expect(
        error(
          await saveSchema(
            { adapter: world.storage, project },
            withEdge(world.schemaA, 2),
            clockAt(LATER_DAY),
          ),
        ).code,
      ).toBeTruthy();
      const temp = '.a.json.k3x9.tmp';

      expect(isTempFileName(temp)).toBe(true);
      await putRaw(world, world.storage.join(world.schemas, temp), '{"half":');
      const reopened = unwrap(await openProject(world.storage, world.dir));

      expect(await namesIn(world)).toEqual(['a.json']);
      expect(await readRaw(world, schemaPath)).toBe(before);
      const schema = unwrap(await loadSchema(world.storage, reopened, world.idA));

      expect((schema.edges[0] as { contractCount?: number }).contractCount).toBe(1);
    });
  });

  describe(`[${kind}] a failed contracts write keeps the previous contracts`, () => {
    it('contracts written once; the next write fails and leaves ".a.contracts.json.<nonce>.tmp"; open removes it, the contracts are the old ones', async () => {
      const world = await createWorld(kind);

      const first = await saveContracts(
        { adapter: world.storage, project: world.project },
        { schemaId: world.idA, doc: doc(world.idA, '/v1'), base: { kind: 'absent' } },
        clockAt(FIRST_DAY),
      );

      unwrap(first);
      const base = learnedBase(first);
      const before = await readRaw(world, world.contractsPathA);

      world.storage.failOn('writeText', { match: world.contractsPathA });
      expect(
        error(
          await saveContracts(
            { adapter: world.storage, project: world.project },
            { schemaId: world.idA, doc: doc(world.idA, '/v2'), base },
            clockAt(LATER_DAY),
          ),
        ).code,
      ).toBeTruthy();
      const temp = '.a.contracts.json.0p7q.tmp';

      // The temp name of a contracts write fits the pattern 0.1.0 and this version clean up
      expect(isTempFileName(temp)).toBe(true);
      await putRaw(world, world.storage.join(world.schemas, temp), '{"formatVersion":1,"sch');
      const reopened = unwrap(await openProject(world.storage, world.dir));

      expect(await namesIn(world)).toEqual(['a.contracts.json', 'a.json']);
      expect(await readRaw(world, world.contractsPathA)).toBe(before);
      const load = unwrap(
        await loadContracts({ adapter: world.storage, project: reopened }, world.idA),
      );

      expect(load.kind).toBe('ours');
      expect(JSON.stringify(load)).toContain('"/v1"');
      await expectNameKeepsAtOpen(world.storage, world.dir, world.contractsPathA);
    });
  });

  describe(`[${kind}] a failed contracts write after a written schema of one cycle`, () => {
    it('the schema is new after reopen, the contracts are the last good ones; the index may disagree until loaded', async () => {
      const world = await createWorld(kind);
      const seeded = await saveFirstCycle(world);
      let { project } = seeded;
      const readGoodContracts = seeded.contracts;
      const base = await readBase(world.storage, project, world.idA);

      // The cycle: the schema with two contracts on e_1, then the contracts file with two
      project = unwrap(
        await saveSchema(
          { adapter: world.storage, project },
          withEdge(world.schemaA, 2),
          clockAt(LATER_DAY),
        ),
      );
      world.storage.failOn('writeText', { match: world.contractsPathA });
      const two = doc(world.idA, '/v1') as unknown as { edges: Record<string, unknown[]> };

      two.edges['e_1']!.push({ id: 'c_2', form: 'http', method: 'POST', path: '/v2' });
      expect(
        error(
          await saveContracts(
            { adapter: world.storage, project },
            { schemaId: world.idA, doc: two as unknown as ContractsFile, base },
            clockAt(LATER_DAY),
          ),
        ).code,
      ).toBeTruthy();
      const reopened = unwrap(await openProject(world.storage, world.dir));
      const schema = unwrap(await loadSchema(world.storage, reopened, world.idA));

      expect((schema.edges[0] as { contractCount?: number }).contractCount).toBe(2);
      expect(await readRaw(world, world.contractsPathA)).toBe(readGoodContracts);
      const load = await loadOwnContracts(world, reopened);

      expect(load.doc.edges['e_1']).toHaveLength(1);
      await expectNameKeepsAtOpen(world.storage, world.dir, world.contractsPathA);
    });
  });

  describe(`[${kind}] no contracts file, empty index`, () => {
    it('loadContracts is absent and writes nothing; the first write creates the file without a copy', async () => {
      const world = await createWorld(kind);
      const project = unwrap(
        await saveSchema(
          { adapter: world.storage, project: world.project },
          withEdge(world.schemaA),
          clockAt(FIRST_DAY),
        ),
      );
      const mark = world.storage.log.length;

      expect(unwrap(await loadContracts({ adapter: world.storage, project }, world.idA))).toEqual({
        kind: 'absent',
      });
      expect(callsOn(world, world.contractsPathA, mark).map((call) => call.op)).toEqual([
        'readText',
      ]);
      expect(await namesIn(world)).toEqual(['a.json']);
      const written = unwrap(
        await saveContracts(
          { adapter: world.storage, project },
          { schemaId: world.idA, doc: doc(world.idA), base: { kind: 'absent' } },
          clockAt(LATER_DAY),
        ),
      );

      expect(written.aside).toBeNull();
      expect(await namesIn(world)).toEqual(['a.contracts.json', 'a.json']);
      const parsed = parseContractsFile(await readRaw(world, world.contractsPathA));

      expect(parsed.ok && parsed.data.schemaId).toBe(world.idA);
    });
  });

  describe(`[${kind}] a damaged contracts file is never overwritten; "Start over" copies it first`, () => {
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
        (world) => readRaw(world, world.storage.join(world.schemas, 'a.json')),
      ],
    ];

    for (const [label, text] of VARIANTS) {
      it(`${label}: loadContracts → corrupt with the path, bytes kept; Start over → copy, then an empty file`, async () => {
        const world = await createWorld(kind);
        const bad = await text(world);

        await putRaw(world, world.contractsPathA, bad);
        const mark = world.storage.log.length;
        const failure = error(
          await loadContracts({ adapter: world.storage, project: world.project }, world.idA),
        );

        expect(failure.code).toBe('corrupt');
        expect(key(failure.path ?? '')).toBe(key(world.contractsPathA));
        expect(
          callsOn(world, world.contractsPathA, mark).every((call) => call.op === 'readText'),
        ).toBe(true);
        expect(await readRaw(world, world.contractsPathA)).toBe(bad);
        const setAside = unwrap(
          await setAsideContracts(
            { adapter: world.storage, project: world.project },
            world.idA,
            clockAt(LATER_DAY),
          ),
        );
        const copy = world.storage.join(world.schemas, `a.contracts.${STAMP}.bak.json`);

        expect(setAside.aside).toBe(copy);
        expect(await readRaw(world, copy)).toBe(bad);
        const fresh = parseContractsFile(await readRaw(world, world.contractsPathA));

        expect(fresh.ok && fresh.data).toEqual({
          formatVersion: 1,
          schemaId: world.idA,
          edges: {},
        });
      });
    }

    it('a failed copy on Start over changes nothing on disk and returns the error', async () => {
      const world = await createWorld(kind);

      await putRaw(world, world.contractsPathA, '{broken');
      const projectJson = await readRaw(world, world.storage.join(world.dir, 'project.json'));

      world.storage.failOn('writeText', { match: (path) => path.endsWith('.bak.json') });
      // The copy is written as bytes, so either write of the copy has to fail
      world.storage.failOn('writeBytes', { match: (path) => path.endsWith('.bak.json') });
      expect(
        error(
          await setAsideContracts(
            { adapter: world.storage, project: world.project },
            world.idA,
            clockAt(LATER_DAY),
          ),
        ).code,
      ).toBeTruthy();
      expect(await readRaw(world, world.contractsPathA)).toBe('{broken');
      expect(await namesIn(world)).toEqual(['a.contracts.json', 'a.json']);
      expect(await readRaw(world, world.storage.join(world.dir, 'project.json'))).toBe(projectJson);
    });
  });

  describe(`[${kind}] contracts of a newer version are never written`, () => {
    it('load → newer_version; save on any base and Start over refuse; no copy, no write on the path', async () => {
      const world = await createWorld(kind);
      const newer = contractsText(world.idA, '/future', 2);

      await putRaw(world, world.contractsPathA, newer);
      const mark = world.storage.log.length;

      expect(
        error(await loadContracts({ adapter: world.storage, project: world.project }, world.idA))
          .code,
      ).toBe('newer_version');

      for (const base of [
        unmarkedBase(doc(world.idA), 'schemas/a.contracts.json'),
        { kind: 'absent' },
        { kind: 'leftover', ownerId: 'sch_gone' },
      ] as ContractsBase[]) {
        expect(
          error(
            await saveContracts(
              { adapter: world.storage, project: world.project },
              { schemaId: world.idA, doc: doc(world.idA), base },
              clockAt(LATER_DAY),
            ),
          ).code,
        ).toBe('newer_version');
      }

      expect(
        error(
          await setAsideContracts(
            { adapter: world.storage, project: world.project },
            world.idA,
            clockAt(LATER_DAY),
          ),
        ).code,
      ).toBe('newer_version');
      // The load, three saves that ask the mark and read, "Start over" that reads: nothing else
      const asked = ['fileMark', 'readBytes'];

      expect(callsOn(world, world.contractsPathA, mark).map((call) => call.op)).toEqual(
        ['readText', asked, asked, asked, 'readBytes'].flat(),
      );
      expect(await readRaw(world, world.contractsPathA)).toBe(newer);
      expect(await namesIn(world)).toEqual(['a.contracts.json', 'a.json']);
    });
  });

  describe(`[${kind}] orphans in the contracts file`, () => {
    it('storage reads the orphan record as it is; dropped in memory, it leaves the disk with the first write of the contracts', async () => {
      const world = await createWorld(kind);
      const project = unwrap(
        await saveSchema(
          { adapter: world.storage, project: world.project },
          withEdge(world.schemaA, 1),
          clockAt(FIRST_DAY),
        ),
      );
      const withOrphan = contractsText(world.idA).replace(
        '\n  }\n}\n',
        ',\n    "e_gone": [\n      {\n        "id": "c_9",\n        "form": "generic"\n      }\n    ]\n  }\n}\n',
      );

      await putRaw(world, world.contractsPathA, withOrphan);
      const load = unwrap(await loadContracts({ adapter: world.storage, project }, world.idA));

      if (load.kind !== 'ours') {
        throw new Error(load.kind);
      }

      expect(Object.keys(load.doc.edges).sort()).toEqual(['e_1', 'e_gone']);
      const kept = dropOrphans(load.doc, new Set(['e_1']));

      const base = await readBase(world.storage, project, world.idA);

      unwrap(
        await saveContracts(
          { adapter: world.storage, project },
          { schemaId: world.idA, doc: kept, base },
          clockAt(LATER_DAY),
        ),
      );
      // The file is the same text without the orphan record, typed by hand
      expect(await readRaw(world, world.contractsPathA)).toBe(contractsText(world.idA));
    });
  });

  describe(`[${kind}] contracts left by a deleted schema read as absent`, () => {
    it('a schemaId not in project.json → leftover with its ownerId; the first write copies, then replaces it', async () => {
      const world = await createWorld(kind);

      await putRaw(world, world.contractsPathA, contractsText('sch_gone'));
      const mark = world.storage.log.length;

      expect(
        unwrap(await loadContracts({ adapter: world.storage, project: world.project }, world.idA)),
      ).toEqual({
        kind: 'leftover',
        ownerId: 'sch_gone',
      });
      expect(callsOn(world, world.contractsPathA, mark).map((call) => call.op)).toEqual([
        'readText',
      ]);
      const written = unwrap(
        await saveContracts(
          { adapter: world.storage, project: world.project },
          {
            schemaId: world.idA,
            doc: doc(world.idA, '/mine'),
            base: { kind: 'leftover', ownerId: 'sch_gone' },
          },
          clockAt(LATER_DAY),
        ),
      );
      const copy = `a.contracts.${STAMP}.bak.json`;

      expect(written.aside).toBe(world.storage.join(world.schemas, copy));
      expect(await namesIn(world)).toEqual([copy, 'a.contracts.json', 'a.json'].sort());
      expect(await readRaw(world, written.aside!)).toBe(contractsText('sch_gone'));
      expect(await readRaw(world, world.contractsPathA)).toContain('"/mine"');
    });
  });

  describe(`[${kind}] contracts of another live schema`, () => {
    it('foreign with the owner id, nothing written; Start over copies it aside and writes its own empty file', async () => {
      const world = await createWorld(kind);
      const madeSchemaB = unwrap(
        await createSchema(
          { adapter: world.storage, project: world.project },
          'B',
          clockAt(FIRST_DAY),
        ),
      );
      const project = madeSchemaB.project;
      const foreign = contractsText(madeSchemaB.schema.id, '/of-b');

      await putRaw(world, world.contractsPathA, foreign);
      const textOfSchemaB = await readRaw(world, world.storage.join(world.schemas, 'b.json'));
      const mark = world.storage.log.length;

      expect(unwrap(await loadContracts({ adapter: world.storage, project }, world.idA))).toEqual({
        kind: 'foreign',
        ownerId: madeSchemaB.schema.id,
      });
      expect(callsOn(world, world.contractsPathA, mark).map((call) => call.op)).toEqual([
        'readText',
      ]);
      expect(await readRaw(world, world.contractsPathA)).toBe(foreign);
      const setAside = unwrap(
        await setAsideContracts({ adapter: world.storage, project }, world.idA, clockAt(LATER_DAY)),
      );

      expect(setAside.aside).toBe(
        world.storage.join(world.schemas, `a.contracts.${STAMP}.bak.json`),
      );
      expect(await readRaw(world, setAside.aside!)).toBe(foreign);
      const own = parseContractsFile(await readRaw(world, world.contractsPathA));

      expect(own.ok && own.data).toEqual({ formatVersion: 1, schemaId: world.idA, edges: {} });
      expect(await readRaw(world, world.storage.join(world.schemas, 'b.json'))).toBe(textOfSchemaB);
    });
  });

  describe(`[${kind}] contracts that a deletion left stay at open`, () => {
    it('deletion whose contracts removal failed keeps the delete; the next open leaves them and the live contracts', async () => {
      const world = await createWorld(kind);
      const madeSchemaB = unwrap(
        await createSchema(
          { adapter: world.storage, project: world.project },
          'B',
          clockAt(FIRST_DAY),
        ),
      );
      let project = madeSchemaB.project;

      project = unwrap(
        await saveContracts(
          { adapter: world.storage, project },
          { schemaId: world.idA, doc: doc(world.idA), base: { kind: 'absent' } },
          clockAt(FIRST_DAY),
        ),
      ).project;
      project = unwrap(
        await saveContracts(
          { adapter: world.storage, project },
          {
            schemaId: madeSchemaB.schema.id,
            doc: doc(madeSchemaB.schema.id),
            base: { kind: 'absent' },
          },
          clockAt(FIRST_DAY),
        ),
      ).project;
      world.storage.failOn('remove', { match: (path) => path.endsWith('.contracts.json') });
      unwrap(
        await deleteSchema({ adapter: world.storage, project }, world.idA, clockAt(LATER_DAY)),
      );
      expect(await namesIn(world)).toEqual(['a.contracts.json', 'b.contracts.json', 'b.json']);
      unwrap(await openProject(world.storage, world.dir));
      expect(await namesIn(world)).toEqual(['a.contracts.json', 'b.contracts.json', 'b.json']);
      await expectNameKeepsAtOpen(
        world.storage,
        world.dir,
        world.storage.join(world.schemas, 'b.contracts.json'),
      );
    });

    it('deleted by 0.1.0 (entry and schema gone, contracts left) → the contracts file stays byte for byte', async () => {
      const world = await createWorld(kind);

      unwrap(
        await saveContracts(
          { adapter: world.storage, project: world.project },
          { schemaId: world.idA, doc: doc(world.idA), base: { kind: 'absent' } },
          clockAt(FIRST_DAY),
        ),
      );
      const projectJsonPath = world.storage.join(world.dir, 'project.json');
      const manifest = JSON.parse(await readRaw(world, projectJsonPath));

      manifest.schemas = [];
      await putRaw(world, projectJsonPath, `${JSON.stringify(manifest, null, 2)}\n`);
      await world.storage.inner.remove(world.storage.join(world.schemas, 'a.json'));
      const left = await readRaw(world, world.contractsPathA);

      unwrap(await openProject(world.storage, world.dir));
      expect(await namesIn(world)).toEqual(['a.contracts.json']);
      expect(await readRaw(world, world.contractsPathA)).toBe(left);
    });
  });

  describe(`[${kind}] the contracts path is held by another schema`, () => {
    /** Rewrites project.json by hand: the given files for the schemas, the schema text copied to each. */
    async function manifestWith(world: World, files: string[]): Promise<Project> {
      let project = world.project;

      for (let i = 1; i < files.length; i++) {
        project = unwrap(
          await createSchema({ adapter: world.storage, project }, `S${i}`, clockAt(FIRST_DAY)),
        ).project;
      }

      const projectJsonPath = world.storage.join(world.dir, 'project.json');
      const manifest = JSON.parse(await readRaw(world, projectJsonPath));

      for (let i = 0; i < files.length; i++) {
        const old = world.storage.join(world.dir, manifest.schemas[i].file);
        const text = await readRaw(world, old);

        await world.storage.inner.remove(old);
        manifest.schemas[i].file = files[i];
        await putRaw(world, world.storage.join(world.dir, ...files[i]!.split('/')), text);
      }

      await putRaw(world, projectJsonPath, `${JSON.stringify(manifest, null, 2)}\n`);

      return unwrap(await openProject(world.storage, world.dir));
    }

    async function threeRefuse(
      world: World,
      project: Project,
      { id, held, owner }: { id: string; held: string; owner: string },
    ) {
      const heldText = await readRaw(world, held);
      const projectJson = await readRaw(world, world.storage.join(world.dir, 'project.json'));
      const mark = world.storage.log.length;
      const results = [
        error(await loadContracts({ adapter: world.storage, project }, id)),
        error(
          await saveContracts(
            { adapter: world.storage, project },
            { schemaId: id, doc: doc(id), base: { kind: 'absent' } },
            clockAt(LATER_DAY),
          ),
        ),
        error(await setAsideContracts({ adapter: world.storage, project }, id, clockAt(LATER_DAY))),
      ];

      for (const failure of results) {
        expect(failure.code).toBe('contracts_path_conflict');
        expect(failure.ownerName).toBe(owner);
      }

      // The log of ScriptedStorage is empty on this path: no read, no write, no check
      expect(callsOn(world, held, mark)).toEqual([]);
      expect(await readRaw(world, held)).toBe(heldText);
      expect(await readRaw(world, world.storage.join(world.dir, 'project.json'))).toBe(projectJson);
    }

    it('"schemas/a.json" and a schema with file "schemas/a.contracts.json": open keeps both, both load, a is refused', async () => {
      const world = await createWorld(kind);
      const seeded = await manifestWith(world, ['schemas/a.json', 'schemas/a.contracts.json']);
      const before = await namesIn(world);
      const mark = world.storage.log.length;
      const project = unwrap(await openProject(world.storage, world.dir));

      expect(await namesIn(world)).toEqual(before);
      expect(before).toEqual(['a.contracts.json', 'a.json']);
      expect(
        callsOn(world, world.contractsPathA, mark).filter((call) => !/^read/.test(call.op)),
      ).toEqual([]);
      const idHolder = project.manifest.schemas[1]!.id;

      unwrap(await loadSchema(world.storage, project, world.idA));
      unwrap(await loadSchema(world.storage, project, idHolder));
      expect(seeded.manifest.schemas[1]!.name).toBe('S1');
      await threeRefuse(world, project, { id: world.idA, held: world.contractsPathA, owner: 'S1' });
      await expectNameKeepsAtOpen(world.storage, world.dir, world.contractsPathA);
    });

    it('a schema with file "schemas/foo.contracts.json" and no "foo.json": open keeps it and it loads', async () => {
      const world = await createWorld(kind);

      await manifestWith(world, ['schemas/foo.contracts.json']);
      const project = unwrap(await openProject(world.storage, world.dir));

      expect(await namesIn(world)).toEqual(['foo.contracts.json']);
      unwrap(await loadSchema(world.storage, project, world.idA));
      await expectNameKeepsAtOpen(
        world.storage,
        world.dir,
        world.storage.join(world.schemas, 'foo.contracts.json'),
      );
    });

    it('plus an entry "schemas/foo" whose contracts path is that file: the three functions of foo refuse', async () => {
      const world = await createWorld(kind);
      const seeded = await manifestWith(world, ['schemas/foo.contracts.json', 'schemas/foo']);
      const project = unwrap(await openProject(world.storage, world.dir));

      expect(await namesIn(world)).toEqual(['foo', 'foo.contracts.json']);
      const held = world.storage.join(world.schemas, 'foo.contracts.json');

      await threeRefuse(world, project, {
        id: seeded.manifest.schemas[1]!.id,
        held,
        owner: seeded.manifest.schemas[0]!.name,
      });
      await expectNameKeepsAtOpen(world.storage, world.dir, held);
    });
  });

  describe(`[${kind}] a contracts file that appeared before the first write`, () => {
    const copyName = `a.contracts.${STAMP}.bak.json`;
    const appeared = (world: World) => contractsText(world.idA, '/from-git');

    async function writeOver(world: World, base: ContractsBase) {
      return saveContracts(
        { adapter: world.storage, project: world.project },
        { schemaId: world.idA, doc: doc(world.idA, '/from-app'), base },
        clockAt(LATER_DAY),
      );
    }

    it('absent: copy with the bytes that appeared, then the contracts; aside is the copy', async () => {
      const world = await createWorld(kind);

      expect(
        unwrap(await loadContracts({ adapter: world.storage, project: world.project }, world.idA))
          .kind,
      ).toBe('absent');
      await putRaw(world, world.contractsPathA, appeared(world));
      const written = unwrap(await writeOver(world, { kind: 'absent' }));

      expect(written.aside).toBe(world.storage.join(world.schemas, copyName));
      expect(await readRaw(world, written.aside!)).toBe(appeared(world));
      expect(await readRaw(world, world.contractsPathA)).toContain('"/from-app"');
    });

    it('leftover: the owner changed → copy, then the contracts', async () => {
      const world = await createWorld(kind);

      await putRaw(world, world.contractsPathA, contractsText('sch_gone'));
      expect(
        unwrap(await loadContracts({ adapter: world.storage, project: world.project }, world.idA)),
      ).toEqual({
        kind: 'leftover',
        ownerId: 'sch_gone',
      });
      const other = contractsText('sch_other', '/pulled');

      await putRaw(world, world.contractsPathA, other);
      const written = unwrap(await writeOver(world, { kind: 'leftover', ownerId: 'sch_gone' }));

      expect(written.aside).toBe(world.storage.join(world.schemas, copyName));
      expect(await readRaw(world, written.aside!)).toBe(other);
      expect(await readRaw(world, world.contractsPathA)).toContain('"/from-app"');
    });

    it('missing + Start over: the index promised contracts, the file was absent, then appeared → copy, then the empty file', async () => {
      const world = await createWorld(kind);
      const project = unwrap(
        await saveSchema(
          { adapter: world.storage, project: world.project },
          withEdge(world.schemaA, 3),
          clockAt(FIRST_DAY),
        ),
      );

      expect(unwrap(await loadContracts({ adapter: world.storage, project }, world.idA)).kind).toBe(
        'absent',
      );
      await putRaw(world, world.contractsPathA, appeared(world));
      const setAside = unwrap(
        await setAsideContracts({ adapter: world.storage, project }, world.idA, clockAt(LATER_DAY)),
      );

      expect(setAside.aside).toBe(world.storage.join(world.schemas, copyName));
      expect(await readRaw(world, setAside.aside!)).toBe(appeared(world));
      const own = parseContractsFile(await readRaw(world, world.contractsPathA));

      expect(own.ok && own.data).toEqual({ formatVersion: 1, schemaId: world.idA, edges: {} });
    });

    const failing: [string, (world: World) => Promise<unknown>][] = [
      ['absent', (world) => writeOver(world, { kind: 'absent' })],
      ['leftover', (world) => writeOver(world, { kind: 'leftover', ownerId: 'sch_gone' })],
      [
        'missing + Start over',
        (world) =>
          setAsideContracts(
            { adapter: world.storage, project: world.project },
            world.idA,
            clockAt(LATER_DAY),
          ),
      ],
    ];

    for (const [label, act] of failing) {
      it(`${label}: the copy fails → the contracts are not written, the error is returned, project.json unchanged`, async () => {
        const world = await createWorld(kind);
        const there = contractsText('sch_other', '/pulled');

        await putRaw(world, world.contractsPathA, there);
        const projectJson = await readRaw(world, world.storage.join(world.dir, 'project.json'));

        world.storage.failOn('writeText', { match: (path) => path.endsWith('.bak.json') });
        // The copy is written as bytes, so either write of the copy has to fail
        world.storage.failOn('writeBytes', { match: (path) => path.endsWith('.bak.json') });
        const result = (await act(world)) as { ok: boolean };

        expect(result.ok).toBe(false);
        expect(await readRaw(world, world.contractsPathA)).toBe(there);
        expect(await namesIn(world)).toEqual(['a.contracts.json', 'a.json']);
        expect(await readRaw(world, world.storage.join(world.dir, 'project.json'))).toBe(
          projectJson,
        );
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
