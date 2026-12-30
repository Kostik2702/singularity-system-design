// SSD-678: a write of C after another writer added an entry T to project.json on
// disk. Expectations come from the criteria of SSD-678 and the 3.2.2 rule "a path held by a schema of project.json is
// never overwritten", never from the code under test. Real disk through the Node adapter (APFS on macOS).
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Project } from '@/common/types/storage/project';
import { emptyContractsFile } from '@/model';
import {
  createProject,
  createSchema,
  openProject,
  saveContracts,
  saveSchema,
  setAsideContracts,
  loadSchema,
} from '@/storage/projects';
import { NodeFsAdapter } from '@tests/storage/node-fs-adapter';

const T0 = '2026-01-01T00:00:00.000Z';

function at(iso: string) {
  return { now: () => new Date(iso) };
}

function ok<Value>(result: { ok: true; value: Value } | { ok: false; error: unknown }): Value {
  if (!result.ok) {
    throw new Error(`expected ok, got ${JSON.stringify(result.error)}`);
  }

  return result.value;
}

/** Node adapter that can run a hook after a write of a given path (an outside writer stepping in). */
class Hooked extends NodeFsAdapter {
  readonly writes: string[] = [];
  after: ((filePath: string) => Promise<void>) | null = null;
  override async writeText(filePath: string, text: string): Promise<void> {
    await super.writeText(filePath, text);
    this.writes.push(filePath);

    if (this.after) {
      await this.after(filePath);
    }
  }
}

const roots: string[] = [];

afterEach(async () => {
  for (const root of roots.splice(0)) {
    await fs.rm(root, { recursive: true, force: true });
  }
});

interface World {
  adapter: Hooked;
  dir: string;
  project: Project;
  schemaId: string;
  schemaFile: string; // relative, as in project.json
  contractsFile: string; // relative
  contractsAbsolutePath: string;
  manifestAbsolutePath: string;
}

async function createWorld(name = 'Orders'): Promise<World> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ssd684-'));

  roots.push(root);
  const adapter = new Hooked();
  const p0 = ok(await createProject(adapter, { root, name: 'Proj' }, at(T0)));
  const created = ok(await createSchema({ adapter, project: p0 }, name, at(T0)));
  const project = ok(await openProject(adapter, p0.dir));
  const entry = project.manifest.schemas.find(
    (listedEntry) => listedEntry.id === created.schema.id,
  )!;
  const schemaFile = entry.file;
  // expectation of the C name from the spec (3.2.2): schemas/<stem>.json -> schemas/<stem>.contracts.json
  const contractsFile = schemaFile.replace(/\.json$/, '') + '.contracts.json';

  return {
    adapter,
    dir: project.dir,
    project,
    schemaId: created.schema.id,
    schemaFile,
    contractsFile,
    contractsAbsolutePath: path.join(project.dir, contractsFile),
    manifestAbsolutePath: path.join(project.dir, 'project.json'),
  };
}

/** Another writer appends an entry to project.json on disk (a copy of the first entry with a new id, name, file). */
async function addOnDisk(world: World, id: string, file: string, name = 'Ext'): Promise<void> {
  const manifest = JSON.parse(await fs.readFile(world.manifestAbsolutePath, 'utf8'));

  manifest.schemas.push({ ...manifest.schemas[0], id, file, name });
  await fs.writeFile(world.manifestAbsolutePath, JSON.stringify(manifest, null, 2) + '\n');
}

const CBYTES = '{\n  "formatVersion": 1,\n  "schemaId": "OUTSIDE",\n  "edges": {}\n}\n';

function readOr(file: string) {
  return fs.readFile(file, 'utf8').catch(() => 'MISSING');
}

async function listing(world: World) {
  return (await fs.readdir(path.join(world.dir, 'schemas'))).sort();
}

function writeOurs(world: World, project = world.project) {
  return saveContracts(
    { adapter: world.adapter, project },
    { schemaId: world.schemaId, doc: emptyContractsFile(world.schemaId), base: { kind: 'ours' } },
    at(T0),
  );
}

function writeAbsent(world: World, project = world.project) {
  return saveContracts(
    { adapter: world.adapter, project },
    { schemaId: world.schemaId, doc: emptyContractsFile(world.schemaId), base: { kind: 'absent' } },
    at(T0),
  );
}

function aside(world: World, project = world.project) {
  return setAsideContracts({ adapter: world.adapter, project }, world.schemaId, at(T0));
}

type Run = (world: World) => Promise<{ ok: boolean }>;
const RUNS: [string, Run][] = [
  ['saveContracts base ours', writeOurs],
  ['saveContracts base absent', writeAbsent],
  ['setAsideContracts', aside],
];

describe('N1-N4 refused at the first write, on disk nothing changes (criterion 1)', () => {
  const variants: [string, (world: World) => string, 'contracts' | undefined][] = [
    ['exact path of C', (world) => world.contractsFile, undefined],
    [
      'upper-case spelling of C (one file on APFS)',
      (world) => world.contractsFile.toUpperCase(),
      undefined,
    ],
    [
      'twin: schema file without .json shares C',
      (world) => world.schemaFile.replace(/\.json$/, ''),
      'contracts',
    ],
  ];

  for (const [label, fileOf, clash] of variants) {
    for (const [runName, run] of RUNS) {
      it(`${label} / ${runName}`, async () => {
        const world = await createWorld();

        await fs.writeFile(world.contractsAbsolutePath, CBYTES);
        await addOnDisk(world, 'sch_ext', fileOf(world));
        const manifestBefore = await fs.readFile(world.manifestAbsolutePath, 'utf8');
        const listingBefore = await listing(world);
        const memBefore = JSON.stringify(world.project);

        world.adapter.writes.length = 0;

        const result = (await run(world)) as { ok: boolean; error?: Record<string, unknown> };

        expect(result.ok).toBe(false);
        expect(result.error).toMatchObject({
          code: 'contracts_path_conflict',
          ownerId: 'sch_ext',
          ownerName: 'Ext',
        });

        if (clash) {
          expect(result.error).toHaveProperty('clash', clash);
          expect(result.error).toHaveProperty('ownerFile', fileOf(world));
        } else {
          expect(result.error).not.toHaveProperty('clash');
          expect(result.error).not.toHaveProperty('ownerFile');
        }

        expect(result).toMatchObject({ isWritten: false, aside: null });
        expect(world.adapter.writes).toEqual([]);
        expect(await fs.readFile(world.contractsAbsolutePath, 'utf8')).toBe(CBYTES);
        expect(await fs.readFile(world.manifestAbsolutePath, 'utf8')).toBe(manifestBefore);
        expect(await listing(world)).toEqual(listingBefore);
        expect(JSON.stringify(world.project)).toBe(memBefore);

        // idempotent: a repeated trigger refuses again, still nothing written
        const again = (await run(world)) as { ok: boolean; error?: Record<string, unknown> };

        expect(again.ok).toBe(false);
        expect(again.error).toMatchObject({ code: 'contracts_path_conflict', ownerId: 'sch_ext' });
        expect(world.adapter.writes).toEqual([]);
        expect(await fs.readFile(world.contractsAbsolutePath, 'utf8')).toBe(CBYTES);
      });
    }
  }

  it('NFD spelling of a non-ASCII C path (one file on APFS) / saveContracts base ours', async () => {
    const w0 = await createWorld();
    // createSchema keeps ASCII only, so the entry gets a non-ASCII (NFC) file by an edit of project.json, then a reopen
    const manifest = JSON.parse(await fs.readFile(w0.manifestAbsolutePath, 'utf8'));
    const schemaPathNfc = 'schemas/café.json';

    await fs.rename(path.join(w0.dir, w0.schemaFile), path.join(w0.dir, schemaPathNfc));
    manifest.schemas[0].file = schemaPathNfc;
    await fs.writeFile(w0.manifestAbsolutePath, JSON.stringify(manifest, null, 2) + '\n');
    const project = ok(await openProject(w0.adapter, w0.dir));
    const contractsFile = 'schemas/café.contracts.json';
    const world: World = {
      ...w0,
      project,
      schemaFile: schemaPathNfc,
      contractsFile,
      contractsAbsolutePath: path.join(w0.dir, contractsFile),
    };
    const nfd = world.contractsFile.normalize('NFD');

    expect(nfd).not.toBe(world.contractsFile.normalize('NFC')); // control: the name has a composed letter
    await fs.writeFile(world.contractsAbsolutePath, CBYTES);
    await addOnDisk(world, 'sch_ext', nfd);
    world.adapter.writes.length = 0;
    const ours = (await writeOurs(world)) as { ok: boolean; error?: Record<string, unknown> };

    expect(ours.ok).toBe(false);
    expect(ours.error).toMatchObject({ code: 'contracts_path_conflict', ownerId: 'sch_ext' });
    expect(world.adapter.writes).toEqual([]);
    expect(await fs.readFile(world.contractsAbsolutePath, 'utf8')).toBe(CBYTES);
  });

  it('C absent on disk, T.file = C: the write does not create T`s file (base absent)', async () => {
    const world = await createWorld();

    await addOnDisk(world, 'sch_ext', world.contractsFile);
    world.adapter.writes.length = 0;
    const absent = (await writeAbsent(world)) as { ok: boolean; error?: Record<string, unknown> };

    expect(absent.ok).toBe(false);
    expect(absent.error).toMatchObject({ code: 'contracts_path_conflict', ownerId: 'sch_ext' });
    expect(await readOr(world.contractsAbsolutePath)).toBe('MISSING');
  });
});

describe('P1 controls (positive)', () => {
  it('an added entry with another path: the write passes and project.json keeps T', async () => {
    const world = await createWorld();

    await addOnDisk(world, 'sch_ext', 'schemas/ext.json');
    const result = await writeAbsent(world);

    expect(result.ok).toBe(true);
    expect(JSON.parse(await fs.readFile(world.contractsAbsolutePath, 'utf8')).schemaId).toBe(
      world.schemaId,
    );
    const ids = JSON.parse(await fs.readFile(world.manifestAbsolutePath, 'utf8')).schemas.map(
      (schemaFile: { id: string }) => schemaFile.id,
    );

    expect(ids).toEqual([world.schemaId, 'sch_ext']);
  });

  it('no outside change: the write passes and writes C', async () => {
    const world = await createWorld();
    const result = await writeAbsent(world);

    expect(result.ok).toBe(true);
    expect(JSON.parse(await fs.readFile(world.contractsAbsolutePath, 'utf8')).schemaId).toBe(
      world.schemaId,
    );
  });
});

describe('Q1-Q3 the write queue', () => {
  it('Q1 T added between two queued writes of C: the first passes, the second refuses, C keeps the first', async () => {
    const world = await createWorld();
    let fired = false;

    world.adapter.after = async (filePath) => {
      if (!fired && path.resolve(filePath) === path.resolve(world.contractsAbsolutePath)) {
        fired = true;
        await addOnDisk(world, 'sch_ext', world.contractsFile); // the outside writer steps in right after write 1 of C
      }
    };

    const doc1 = { ...emptyContractsFile(world.schemaId) };
    const p1 = saveContracts(
      { adapter: world.adapter, project: world.project },
      { schemaId: world.schemaId, doc: doc1, base: { kind: 'absent' } },
      at(T0),
    );
    const p2 = writeOurs(world); // queued with the same stale project
    const [r1, r2] = await Promise.all([p1, p2]);

    expect(fired).toBe(true);
    expect(r1.ok).toBe(true);
    expect(r2.ok).toBe(false);
    expect((r2 as { error: unknown }).error).toMatchObject({
      code: 'contracts_path_conflict',
      ownerId: 'sch_ext',
    });
    const contractsWrites = world.adapter.writes.filter(
      (write) => path.resolve(write) === path.resolve(world.contractsAbsolutePath),
    );

    expect(contractsWrites.length).toBe(1);
  });

  it('Q2 saveSchema and saveContracts queued together after an outside add: no deadlock, order kept, C refused', async () => {
    const world = await createWorld();
    const schema = ok(await loadSchema(world.adapter, world.project, world.schemaId));

    await addOnDisk(world, 'sch_ext', world.contractsFile);
    world.adapter.writes.length = 0;
    const schemaFile = saveSchema(
      { adapter: world.adapter, project: world.project },
      schema,
      at(T0),
    );
    const ours = writeOurs(world);
    const s2 = saveSchema({ adapter: world.adapter, project: world.project }, schema, at(T0));
    const [schemaResult, contractsResult, secondSchemaResult] = await Promise.all([
      schemaFile,
      ours,
      s2,
    ]);

    expect(schemaResult.ok).toBe(true);
    expect(contractsResult.ok).toBe(false);
    expect(secondSchemaResult.ok).toBe(true);
    const relativePaths = world.adapter.writes.map((write) => path.relative(world.dir, write));

    expect(relativePaths).toEqual([
      world.schemaFile,
      'project.json',
      world.schemaFile,
      'project.json',
    ]);
    // T survives both manifest writes
    const ids = JSON.parse(await fs.readFile(world.manifestAbsolutePath, 'utf8')).schemas.map(
      (schemaFile: { id: string }) => schemaFile.id,
    );

    expect(ids).toContain('sch_ext');
  });

  it('Q3 the T entry arrives during a queued saveSchema (stamp merges it), the next C write of the stale project refuses', async () => {
    const world = await createWorld();
    const schema = ok(await loadSchema(world.adapter, world.project, world.schemaId));
    let fired = false;

    world.adapter.after = async (filePath) => {
      if (
        !fired &&
        path.resolve(filePath) === path.resolve(path.join(world.dir, world.schemaFile))
      ) {
        fired = true;
        await addOnDisk(world, 'sch_ext', world.contractsFile);
      }
    };

    const schemaFile = saveSchema(
      { adapter: world.adapter, project: world.project },
      schema,
      at(T0),
    );
    const absent = writeAbsent(world);
    const [schemaResult, contractsResult] = await Promise.all([schemaFile, absent]);

    expect(fired).toBe(true);
    expect(schemaResult.ok).toBe(true);
    expect(contractsResult.ok).toBe(false);
    expect(await readOr(world.contractsAbsolutePath)).toBe('MISSING');
  });
});

// Recorded decisions, not criteria of SSD-678 (SSD-678 feed 13:20, concept "Запись манифеста при внешних правках"):
// these paths are NOT stopped, and the tests pin what the owner accepted so that a change of it is noticed.
describe('X accepted behaviour next to the check (decisions of the lead and the owner)', () => {
  const contractsText = async (world: World) =>
    JSON.parse(await fs.readFile(world.contractsAbsolutePath, 'utf8'));

  it('X1 symlink alias: T.file is another string for the same file - paths are compared as strings (SSD-666), the write of C passes', async () => {
    const world = await createWorld();

    await fs.writeFile(world.contractsAbsolutePath, CBYTES);
    await fs.symlink(
      path.basename(world.contractsAbsolutePath),
      path.join(world.dir, 'schemas', 'alias.json'),
    );
    await addOnDisk(world, 'sch_ext', 'schemas/alias.json');
    const result = await writeOurs(world);

    expect(result.ok).toBe(true);
    // C was written (the alias reads the same bytes)
    expect((await contractsText(world)).schemaId).toBe(world.schemaId);
    expect(
      JSON.parse(await fs.readFile(world.manifestAbsolutePath, 'utf8')).schemas.map(
        (entry: { id: string }) => entry.id,
      ),
    ).toEqual([world.schemaId, 'sch_ext']);
  });

  // SSD-710 (owner decision 20.12, variant A): an unreadable project.json is never written over; the write of C is
  // refused before C and its copy (`manifest_unreadable`, reason `corrupt`). Before SSD-710 the check went by memory
  // and the entry on disk was lost.
  it('X2 the added entry has a reserved id (constructor): project.json is invalid, the write of C is refused, nothing on disk changes (SSD-710)', async () => {
    const world = await createWorld();

    await fs.writeFile(world.contractsAbsolutePath, CBYTES);
    await addOnDisk(world, 'constructor', world.contractsFile);
    const manifestBefore = await fs.readFile(world.manifestAbsolutePath, 'utf8');
    const schemasBefore = await listing(world);
    const result = await writeOurs(world);

    expect(result).toEqual({
      ok: false,
      error: { code: 'manifest_unreadable', reason: 'corrupt', path: world.manifestAbsolutePath },
      isWritten: false,
      aside: null,
    });
    expect(await fs.readFile(world.contractsAbsolutePath, 'utf8')).toBe(CBYTES); // C is not written
    // project.json byte for byte, the entry kept
    expect(await fs.readFile(world.manifestAbsolutePath, 'utf8')).toBe(manifestBefore);
    expect(await listing(world)).toEqual(schemasBefore); // no copy of C, no temporary file
    expect(Object.prototype.hasOwnProperty.call(Object.prototype, 'sch_ext')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(Object.prototype, 'file')).toBe(false);
  });

  // SSD-789 (G-10, G-40, 25.12.2026) replaced the decision of SSD-678 "memory wins": `file` is the one on disk.
  it('X3 an entry that memory already has is edited on disk to point at C of another schema: the write is refused, the edit stays', async () => {
    const world = await createWorld();
    const two = ok(
      await createSchema({ adapter: world.adapter, project: world.project }, 'Second', at(T0)),
    );
    const project = two.project;
    const manifest = JSON.parse(await fs.readFile(world.manifestAbsolutePath, 'utf8'));

    manifest.schemas[1].file = world.contractsFile;
    await fs.writeFile(world.manifestAbsolutePath, JSON.stringify(manifest, null, 2) + '\n');
    await fs.writeFile(world.contractsAbsolutePath, CBYTES);
    const manifestBefore = await fs.readFile(world.manifestAbsolutePath, 'utf8');
    const schemasBefore = await listing(world);
    const result = await writeOurs(world, project);

    expect(result).toMatchObject({
      ok: false,
      error: {
        code: 'contracts_path_conflict',
        path: world.contractsAbsolutePath,
        ownerId: two.schema.id,
      },
      isWritten: false,
      aside: null,
    });
    expect(await fs.readFile(world.contractsAbsolutePath, 'utf8')).toBe(CBYTES);
    // the edit of the person is there
    expect(await fs.readFile(world.manifestAbsolutePath, 'utf8')).toBe(manifestBefore);
    expect(await listing(world)).toEqual(schemasBefore);
  });
});
