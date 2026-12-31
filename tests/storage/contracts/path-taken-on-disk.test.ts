// A contracts write after another program added an entry to project.json on disk: a path that an entry of
// project.json holds is never overwritten. See docs/code/storage.md, "Contracts files".
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Project } from '@/common/types/storage/projects/project';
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
import { FIRST_DAY, clockAt } from '@/storage/testing/clock';
import { unwrap } from '@/storage/testing/results';
import { unmarkedBase } from '@/storage/testing/contracts-base';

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
  schemaFile: string;
  contractsFile: string;
  contractsAbsolutePath: string;
  manifestAbsolutePath: string;
}

async function createWorld(name = 'Orders'): Promise<World> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ssd684-'));

  roots.push(root);
  const adapter = new Hooked();
  const emptyProject = unwrap(
    await createProject(adapter, { root, name: 'Proj' }, clockAt(FIRST_DAY)),
  );
  const created = unwrap(
    await createSchema({ adapter, project: emptyProject }, name, clockAt(FIRST_DAY)),
  );
  const project = unwrap(await openProject(adapter, emptyProject.dir));
  const entry = project.manifest.schemas.find(
    (listedEntry) => listedEntry.id === created.schema.id,
  )!;
  const schemaFile = entry.file;
  // The name the contracts file is expected to have, typed from the rule of the format
  const contractsFile = `${schemaFile.replace(/\.json$/, '')}.contracts.json`;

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
async function addOnDisk(
  world: World,
  { id, file, name = 'Ext' }: { id: string; file: string; name?: string },
): Promise<void> {
  const manifest = JSON.parse(await fs.readFile(world.manifestAbsolutePath, 'utf8'));

  manifest.schemas.push({ ...manifest.schemas[0], id, file, name });
  await fs.writeFile(world.manifestAbsolutePath, `${JSON.stringify(manifest, null, 2)}\n`);
}

const CBYTES = '{\n  "formatVersion": 1,\n  "schemaId": "OUTSIDE",\n  "edges": {}\n}\n';

function readOr(file: string) {
  return fs.readFile(file, 'utf8').catch(() => 'MISSING');
}

/** What a refused write must leave as it was: project.json, the list of files and the project in memory. */
async function stateOf(world: World) {
  return {
    manifest: await fs.readFile(world.manifestAbsolutePath, 'utf8'),
    listing: await listing(world),
    memory: JSON.stringify(world.project),
  };
}

function expectClash(failure: unknown, clash: string | undefined, ownerFile: string): void {
  if (clash) {
    expect(failure).toHaveProperty('clash', clash);
    expect(failure).toHaveProperty('ownerFile', ownerFile);
  } else {
    expect(failure).not.toHaveProperty('clash');
    expect(failure).not.toHaveProperty('ownerFile');
  }
}

async function listing(world: World) {
  return (await fs.readdir(path.join(world.dir, 'schemas'))).sort();
}

function writeOurs(world: World, project = world.project) {
  const doc = emptyContractsFile(world.schemaId);

  return saveContracts(
    { adapter: world.adapter, project },
    { schemaId: world.schemaId, doc, base: unmarkedBase(doc) },
    clockAt(FIRST_DAY),
  );
}

function writeAbsent(world: World, project = world.project) {
  return saveContracts(
    { adapter: world.adapter, project },
    { schemaId: world.schemaId, doc: emptyContractsFile(world.schemaId), base: { kind: 'absent' } },
    clockAt(FIRST_DAY),
  );
}

function aside(world: World, project = world.project) {
  return setAsideContracts({ adapter: world.adapter, project }, world.schemaId, clockAt(FIRST_DAY));
}

type Run = (world: World) => Promise<{ ok: boolean }>;
const RUNS: [string, Run][] = [
  ['saveContracts base ours', writeOurs],
  ['saveContracts base absent', writeAbsent],
  ['setAsideContracts', aside],
];

describe('refused at the first write, on disk nothing changes', () => {
  const variants: [string, (world: World) => string, 'contracts' | undefined][] = [
    ['the exact path of the contracts file', (world) => world.contractsFile, undefined],
    [
      'upper-case spelling of the contracts file (one file on APFS)',
      (world) => world.contractsFile.toUpperCase(),
      undefined,
    ],
    [
      'twin: schema file without .json shares the contracts file',
      (world) => world.schemaFile.replace(/\.json$/, ''),
      'contracts',
    ],
  ];

  for (const [label, fileOf, clash] of variants) {
    for (const [runName, run] of RUNS) {
      it(`${label} / ${runName}`, async () => {
        const world = await createWorld();

        await fs.writeFile(world.contractsAbsolutePath, CBYTES);
        await addOnDisk(world, { id: 'sch_ext', file: fileOf(world) });
        const before = await stateOf(world);

        world.adapter.writes.length = 0;

        const result = (await run(world)) as { ok: boolean; error?: Record<string, unknown> };

        expect(result.ok).toBe(false);
        expect(result.error).toMatchObject({
          code: 'contracts_path_conflict',
          ownerId: 'sch_ext',
          ownerName: 'Ext',
        });

        expectClash(result.error, clash, fileOf(world));

        expect(result).toMatchObject({ isWritten: false, aside: null });
        expect(world.adapter.writes).toEqual([]);
        expect(await fs.readFile(world.contractsAbsolutePath, 'utf8')).toBe(CBYTES);
        expect(await stateOf(world)).toEqual(before);

        // Idempotent: a repeated trigger refuses again, still nothing written
        const again = (await run(world)) as { ok: boolean; error?: Record<string, unknown> };

        expect(again.ok).toBe(false);
        expect(again.error).toMatchObject({ code: 'contracts_path_conflict', ownerId: 'sch_ext' });
        expect(world.adapter.writes).toEqual([]);
        expect(await fs.readFile(world.contractsAbsolutePath, 'utf8')).toBe(CBYTES);
      });
    }
  }

  it('NFD spelling of a non-ASCII contracts path (one file on APFS) / saveContracts base ours', async () => {
    const renamedWorld = await createWorld();
    // `createSchema` keeps ASCII only, so the entry gets a non-ASCII (NFC) file by an edit of `project.json`, then a
    // reopen
    const manifest = JSON.parse(await fs.readFile(renamedWorld.manifestAbsolutePath, 'utf8'));
    const schemaPathNfc = 'schemas/café.json';

    await fs.rename(
      path.join(renamedWorld.dir, renamedWorld.schemaFile),
      path.join(renamedWorld.dir, schemaPathNfc),
    );
    manifest.schemas[0].file = schemaPathNfc;
    await fs.writeFile(renamedWorld.manifestAbsolutePath, `${JSON.stringify(manifest, null, 2)}\n`);
    const project = unwrap(await openProject(renamedWorld.adapter, renamedWorld.dir));
    const contractsFile = 'schemas/café.contracts.json';
    const world: World = {
      ...renamedWorld,
      project,
      schemaFile: schemaPathNfc,
      contractsFile,
      contractsAbsolutePath: path.join(renamedWorld.dir, contractsFile),
    };
    const nfd = world.contractsFile.normalize('NFD');

    expect(nfd).not.toBe(world.contractsFile.normalize('NFC')); // Control: the name has a composed letter
    await fs.writeFile(world.contractsAbsolutePath, CBYTES);
    await addOnDisk(world, { id: 'sch_ext', file: nfd });
    world.adapter.writes.length = 0;
    const ours = (await writeOurs(world)) as { ok: boolean; error?: Record<string, unknown> };

    expect(ours.ok).toBe(false);
    expect(ours.error).toMatchObject({ code: 'contracts_path_conflict', ownerId: 'sch_ext' });
    expect(world.adapter.writes).toEqual([]);
    expect(await fs.readFile(world.contractsAbsolutePath, 'utf8')).toBe(CBYTES);
  });

  it('contracts absent on disk, `T.file` is their path: the write does not create the file of `T` (base absent)', async () => {
    const world = await createWorld();

    await addOnDisk(world, { id: 'sch_ext', file: world.contractsFile });
    world.adapter.writes.length = 0;
    const absent = (await writeAbsent(world)) as { ok: boolean; error?: Record<string, unknown> };

    expect(absent.ok).toBe(false);
    expect(absent.error).toMatchObject({ code: 'contracts_path_conflict', ownerId: 'sch_ext' });
    expect(await readOr(world.contractsAbsolutePath)).toBe('MISSING');
  });
});

describe('controls (positive)', () => {
  it('an added entry with another path: the write passes and project.json keeps T', async () => {
    const world = await createWorld();

    await addOnDisk(world, { id: 'sch_ext', file: 'schemas/ext.json' });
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

  it('no outside change: the write passes and writes the contracts', async () => {
    const world = await createWorld();
    const result = await writeAbsent(world);

    expect(result.ok).toBe(true);
    expect(JSON.parse(await fs.readFile(world.contractsAbsolutePath, 'utf8')).schemaId).toBe(
      world.schemaId,
    );
  });
});

describe('the write queue', () => {
  it('"T" added between two queued contracts writes: the first passes, the second refuses, the file keeps the first', async () => {
    const world = await createWorld();
    let hasFired = false;

    world.adapter.after = async (filePath) => {
      if (!hasFired && path.resolve(filePath) === path.resolve(world.contractsAbsolutePath)) {
        hasFired = true;
        // The outside writer steps in right after write 1 of the contracts
        await addOnDisk(world, { id: 'sch_ext', file: world.contractsFile });
      }
    };

    const doc1 = { ...emptyContractsFile(world.schemaId) };
    const queuedContracts = saveContracts(
      { adapter: world.adapter, project: world.project },
      { schemaId: world.schemaId, doc: doc1, base: { kind: 'absent' } },
      clockAt(FIRST_DAY),
    );
    const queuedOurs = writeOurs(world); // Queued with the same stale project
    const [contractsResult, oursResult] = await Promise.all([queuedContracts, queuedOurs]);

    expect(hasFired).toBe(true);
    expect(contractsResult.ok).toBe(true);
    expect(oursResult.ok).toBe(false);
    expect((oursResult as { error: unknown }).error).toMatchObject({
      code: 'contracts_path_conflict',
      ownerId: 'sch_ext',
    });
    const contractsWrites = world.adapter.writes.filter(
      (write) => path.resolve(write) === path.resolve(world.contractsAbsolutePath),
    );

    expect(contractsWrites.length).toBe(1);
  });

  it('saveSchema and saveContracts queued together after an outside add: no deadlock, order kept, contracts refused', async () => {
    const world = await createWorld();
    const schema = unwrap(await loadSchema(world.adapter, world.project, world.schemaId));

    await addOnDisk(world, { id: 'sch_ext', file: world.contractsFile });
    world.adapter.writes.length = 0;
    const schemaFile = saveSchema(
      { adapter: world.adapter, project: world.project },
      schema,
      clockAt(FIRST_DAY),
    );
    const ours = writeOurs(world);
    const secondSchemaSave = saveSchema(
      { adapter: world.adapter, project: world.project },
      schema,
      clockAt(FIRST_DAY),
    );
    const [schemaResult, contractsResult, secondSchemaResult] = await Promise.all([
      schemaFile,
      ours,
      secondSchemaSave,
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

  it('the "T" entry arrives during a queued saveSchema (stamp merges it), the next contracts write of the stale project refuses', async () => {
    const world = await createWorld();
    const schema = unwrap(await loadSchema(world.adapter, world.project, world.schemaId));
    let hasFired = false;

    world.adapter.after = async (filePath) => {
      if (
        !hasFired &&
        path.resolve(filePath) === path.resolve(path.join(world.dir, world.schemaFile))
      ) {
        hasFired = true;
        await addOnDisk(world, { id: 'sch_ext', file: world.contractsFile });
      }
    };

    const schemaFile = saveSchema(
      { adapter: world.adapter, project: world.project },
      schema,
      clockAt(FIRST_DAY),
    );
    const absent = writeAbsent(world);
    const [schemaResult, contractsResult] = await Promise.all([schemaFile, absent]);

    expect(hasFired).toBe(true);
    expect(schemaResult.ok).toBe(true);
    expect(contractsResult.ok).toBe(false);
    expect(await readOr(world.contractsAbsolutePath)).toBe('MISSING');
  });
});

// Accepted by the owner, not a requirement: these paths are not stopped, and the tests pin that so a change is noticed.
describe('accepted behaviour next to the check', () => {
  const contractsText = async (world: World) =>
    JSON.parse(await fs.readFile(world.contractsAbsolutePath, 'utf8'));

  it('symlink alias: `T.file` is another string for the same file, paths are compared as strings, the contracts write passes', async () => {
    const world = await createWorld();

    await fs.writeFile(world.contractsAbsolutePath, CBYTES);
    await fs.symlink(
      path.basename(world.contractsAbsolutePath),
      path.join(world.dir, 'schemas', 'alias.json'),
    );
    await addOnDisk(world, { id: 'sch_ext', file: 'schemas/alias.json' });
    const result = await writeOurs(world);

    expect(result.ok).toBe(true);
    // The contracts were written (the alias reads the same bytes)
    expect((await contractsText(world)).schemaId).toBe(world.schemaId);
    expect(
      JSON.parse(await fs.readFile(world.manifestAbsolutePath, 'utf8')).schemas.map(
        (entry: { id: string }) => entry.id,
      ),
    ).toEqual([world.schemaId, 'sch_ext']);
  });

  // An unreadable project.json is never written over: the write of contracts is refused before them and their copy.
  // A check that went by memory lost the entry that was only on disk.
  it('the added entry has a reserved id (constructor): project.json is invalid, contracts are not written, the disk is unchanged', async () => {
    const world = await createWorld();

    await fs.writeFile(world.contractsAbsolutePath, CBYTES);
    await addOnDisk(world, { id: 'constructor', file: world.contractsFile });
    const manifestBefore = await fs.readFile(world.manifestAbsolutePath, 'utf8');
    const schemasBefore = await listing(world);
    const result = await writeOurs(world);

    expect(result).toEqual({
      ok: false,
      error: { code: 'manifest_unreadable', reason: 'corrupt', path: world.manifestAbsolutePath },
      isWritten: false,
      aside: null,
    });
    expect(await fs.readFile(world.contractsAbsolutePath, 'utf8')).toBe(CBYTES); // The contracts are not written
    expect(await fs.readFile(world.manifestAbsolutePath, 'utf8')).toBe(manifestBefore);
    expect(await listing(world)).toEqual(schemasBefore);
    expect(Object.prototype.hasOwnProperty.call(Object.prototype, 'sch_ext')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(Object.prototype, 'file')).toBe(false);
  });

  // `file` of an entry is the one on disk, not the one the memory holds.
  it('an entry that memory already has is edited on disk to point at contracts of another schema: write refused, edit stays', async () => {
    const world = await createWorld();
    const two = unwrap(
      await createSchema(
        { adapter: world.adapter, project: world.project },
        'Second',
        clockAt(FIRST_DAY),
      ),
    );
    const project = two.project;
    const manifest = JSON.parse(await fs.readFile(world.manifestAbsolutePath, 'utf8'));

    manifest.schemas[1].file = world.contractsFile;
    await fs.writeFile(world.manifestAbsolutePath, `${JSON.stringify(manifest, null, 2)}\n`);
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
    // The edit of the person is there
    expect(await fs.readFile(world.manifestAbsolutePath, 'utf8')).toBe(manifestBefore);
    expect(await listing(world)).toEqual(schemasBefore);
  });
});
