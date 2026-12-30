// SSD-497 re-check 2 (tester, T-full): decision (H) of the lead — every comparison of schema/C paths goes through one
// key that folds as APFS does. Expectations come from (H), 3.2.2 and an on-disk APFS probe made in this run
// ($S/probe.log, $S/apfs-all.log: every pair below is ONE name on this APFS volume, both directions), never from the
// code under test. The disk cases run on the real file system under the OS temp dir: 'ours' is the answer of APFS
// (case-insensitive, normalization-insensitive). SSD-761: a disk that tells the two spellings apart (ext4, case-sensitive
// APFS) has no C for the schema ('absent'), and the other file must stay all the same (3.2.2, the safe side of the key).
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
import { expectNameKeepsAtDelete, expectNameKeepsAtOpen } from './held-by-name';

const T0 = '2026-01-01T00:00:00.000Z';
const T1 = '2026-12-18T10:20:30.456Z';

function at(iso: string) {
  return { now: () => new Date(iso) };
}

function ok<Value>(result: { ok: true; value: Value } | { ok: false; error: unknown }): Value {
  if (!result.ok) {
    throw new Error(`expected ok, got ${JSON.stringify(result.error)}`);
  }

  return result.value;
}

function contractsText(id: string) {
  return `{\n  "formatVersion": 1,\n  "schemaId": ${JSON.stringify(id)},\n  "edges": {}\n}\n`;
}

interface World {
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

async function createWorld(kind: 'memory' | 'disk'): Promise<World> {
  const backend = await createBackend(kind);

  worlds.push(backend);
  const project = ok(
    await createProject(backend.adapter, { root: backend.root, name: 'Proj' }, at(T0)),
  );

  return {
    adapter: backend.adapter,
    dir: project.dir,
    schemas: backend.adapter.join(project.dir, 'schemas'),
  };
}

async function projectWith(world: World, files: string[]): Promise<Project> {
  let project = ok(await openProject(world.adapter, world.dir));

  for (let i = 0; i < files.length; i++) {
    project = ok(await createSchema({ adapter: world.adapter, project }, `S${i}`, at(T0))).project;
  }

  const manifestPath = world.adapter.join(world.dir, 'project.json');
  const manifest = JSON.parse(await world.adapter.readText(manifestPath));

  for (let i = 0; i < files.length; i++) {
    const old = manifest.schemas[i].file as string;
    const text = await world.adapter.readText(world.adapter.join(world.dir, old));

    await world.adapter.remove(world.adapter.join(world.dir, old));
    manifest.schemas[i].file = files[i];
    await world.adapter.writeText(world.adapter.join(world.dir, ...files[i]!.split('/')), text);
  }

  await world.adapter.writeText(manifestPath, JSON.stringify(manifest, null, 2) + '\n');

  return ok(await openProject(world.adapter, world.dir));
}

async function names(world: World) {
  return (await world.adapter.list(world.schemas)).map((entry) => entry.name);
}

function put(world: World, name: string, text: string) {
  return world.adapter.writeText(world.adapter.join(world.schemas, name), text);
}

// [label, spelling in project.json, spelling on disk] — one name on APFS (probe in this run).
const FOLDS = [
  ['sharp s', 'ß', 'ss'],
  ['long s', 'ſ', 's'],
  ['final sigma', 'ς', 'σ'],
  ['micro sign', 'µ', 'μ'],
  ['kelvin sign', 'K', 'k'],
  // the fold of U+0390 decomposes (ι U+0308 U+0301), the fold of U+03AA U+0301 keeps ϊ U+03CA: one name only after NFC
  ['iota dialytika tonos', 'ΐ', 'Ϊ́'],
  ['dotted capital I', 'İ', 'i̇'],
  ['capital sharp s / ss', 'ẞ', 'ss'],
  ['capital sharp s / ß', 'ẞ', 'ß'],
] as const;

describe.each(FOLDS)('R2-C the open, %s', (_label, letter, folded) => {
  for (const [entry, onDisk] of [
    [letter, folded],
    [folded, letter],
  ] as const) {
    it(`[memory] entry "schemas/a${entry}.json", C "a${onDisk}.contracts.json" survives the open`, async () => {
      const world = await createWorld('memory');
      const project = await projectWith(world, [`schemas/a${entry}.json`]);

      await put(world, `a${onDisk}.contracts.json`, contractsText(project.manifest.schemas[0]!.id));
      ok(await openProject(world.adapter, world.dir));
      expect(await names(world)).toContain(`a${onDisk}.contracts.json`);
      await expectNameKeepsAtOpen(
        world.adapter,
        world.dir,
        world.adapter.join(world.schemas, `a${onDisk}.contracts.json`),
      );
    });
    it(`[disk] entry "schemas/a${entry}.json", C "a${onDisk}.contracts.json": ours before and after open (absent where the disk tells the names apart), never removed`, async () => {
      const world = await createWorld('disk');
      const folds = await foldsNames(
        world.adapter,
        world.schemas,
        `a${entry}.contracts.json`,
        `a${onDisk}.contracts.json`,
      );
      const project = await projectWith(world, [`schemas/a${entry}.json`]);
      const id = project.manifest.schemas[0]!.id;
      const contractsPath = path.join(world.schemas, `a${onDisk}.contracts.json`);

      await fs.writeFile(contractsPath, contractsText(id));
      const before = ok(await loadContracts({ adapter: world.adapter, project }, id)).kind;
      const reopened = ok(await openProject(world.adapter, world.dir));
      const after = ok(await loadContracts({ adapter: world.adapter, project: reopened }, id)).kind;

      expect({ before, after }).toEqual(
        folds ? { before: 'ours', after: 'ours' } : { before: 'absent', after: 'absent' },
      );
      expect(await fs.readFile(contractsPath, 'utf8')).toBe(contractsText(id));
      await expectNameKeepsAtOpen(world.adapter, world.dir, contractsPath);
    });
    it(`[disk] control: the probe of "a${entry}" and "a${onDisk}" tells what the disk does (macOS default: one name)`, async () => {
      const world = await createWorld('disk');
      const pair = [`a${entry}.contracts.json`, `a${onDisk}.contracts.json`] as const;

      expect(await foldsNames(world.adapter, world.schemas, ...pair)).toBe(
        await mustFold(world.schemas, ...pair),
      );
    });
  }
});

describe.each(FOLDS)('R2-D deleteSchema, %s', (_label, letter, folded) => {
  for (const [live, gone] of [
    [letter, folded],
    [folded, letter],
  ] as const) {
    it(`[memory] delete "schemas/b${gone}" (no .json), live "schemas/b${live}.json": b${gone}.contracts.json stays`, async () => {
      const world = await createWorld('memory');
      const project = await projectWith(world, [`schemas/b${gone}`, `schemas/b${live}.json`]);

      await put(world, `b${gone}.contracts.json`, contractsText(project.manifest.schemas[1]!.id));
      const file = world.adapter.join(world.schemas, `b${gone}.contracts.json`);

      await expectNameKeepsAtDelete(world.adapter, project, project.manifest.schemas[0]!.id, file);
      ok(
        await deleteSchema(
          { adapter: world.adapter, project },
          project.manifest.schemas[0]!.id,
          at(T1),
        ),
      );
      expect(await names(world)).toContain(`b${gone}.contracts.json`);
    });
  }
});

describe('R2-D control: a name that does not fold is removed with its schema', () => {
  it('[memory] delete "schemas/bq", live "schemas/bz.json": bq.contracts.json is removed', async () => {
    const world = await createWorld('memory');
    const project = await projectWith(world, ['schemas/bq', 'schemas/bz.json']);

    await put(world, 'bq.contracts.json', contractsText(project.manifest.schemas[0]!.id));
    await put(world, 'bz.contracts.json', contractsText(project.manifest.schemas[1]!.id));
    ok(
      await deleteSchema(
        { adapter: world.adapter, project },
        project.manifest.schemas[0]!.id,
        at(T1),
      ),
    );
    const left = await names(world);

    expect({
      gone: left.includes('bq.contracts.json'),
      kept: left.includes('bz.contracts.json'),
    }).toEqual({
      gone: false,
      kept: true,
    });
  });
});

// Slugs are latin [a-z0-9-], so only folds onto ASCII reach createSchema.
const ASCII_FOLDS = [
  ['sharp s', 'cß', 'css'],
  ['long s', 'ſchema', 'schema'],
  ['kelvin sign', 'Key', 'key'],
  ['capital sharp s', 'cẞ', 'css'],
] as const;

describe.each(ASCII_FOLDS)('R2-N createSchema, %s', (_label, entryStem, title) => {
  it(`[memory] entry "schemas/${entryStem}.json": a new schema "${title}" gets neither ${title}.json nor its C`, async () => {
    const world = await createWorld('memory');
    const project = await projectWith(world, [`schemas/${entryStem}.json`]);
    const made = ok(await createSchema({ adapter: world.adapter, project }, title, at(T1))).project;

    expect(made.manifest.schemas[1]!.file).not.toBe(`schemas/${title}.json`);
  });
  it(`[disk] entry "schemas/${entryStem}.json": creating "${title}" leaves the first schema's file as it was`, async () => {
    const world = await createWorld('disk');
    const project = await projectWith(world, [`schemas/${entryStem}.json`]);
    const first = path.join(world.schemas, `${entryStem}.json`);
    const textBefore = await fs.readFile(first, 'utf8');
    const made = ok(await createSchema({ adapter: world.adapter, project }, title, at(T1))).project;
    const textAfter = await fs.readFile(first, 'utf8');

    expect({
      file: made.manifest.schemas[1]!.file === `schemas/${title}.json`,
      same: textAfter === textBefore,
    }).toEqual({ file: false, same: true });
  });
});

describe('R2-O observation (safe side of (H)): dotless i folds in the key, not on APFS', () => {
  it('[memory] live "schemas/dı.json", delete "schemas/di": di.contracts.json is kept (removes less)', async () => {
    const world = await createWorld('memory');
    const project = await projectWith(world, ['schemas/di', 'schemas/dı.json', 'schemas/dz.json']);
    const [idI, , idZ] = project.manifest.schemas.map((entry) => entry.id) as [
      string,
      string,
      string,
    ];

    await put(world, 'di.contracts.json', contractsText(idI));
    await put(world, 'dz.contracts.json', contractsText(idZ));
    await expectNameKeepsAtDelete(
      world.adapter,
      project,
      idI,
      world.adapter.join(world.schemas, 'di.contracts.json'),
    );
    const next = ok(await deleteSchema({ adapter: world.adapter, project }, idI, at(T1)));

    // control: a name that folds onto nothing goes with its schema
    ok(await deleteSchema({ adapter: world.adapter, project: next }, idZ, at(T1)));
    expect((await names(world)).filter((name) => name.includes('.contracts.'))).toEqual([
      'di.contracts.json',
    ]);
  });
});

// Cases where only one place of the rule can save the file (added after plants p4-p6 stayed green on the cases above).
describe.each([
  ['sharp s', 'ß', 'ss'],
  ['long s', 'ſ', 's'],
] as const)('R2-P single place of the rule, %s', (_label, letter, folded) => {
  it(`[memory] freeSchemaStem: schema file "schemas/e${letter}.json" on disk, no entry: "e${folded}" gets another file`, async () => {
    const world = await createWorld('memory');
    const project = await projectWith(world, []);

    await put(world, `e${letter}.json`, '{}');
    const made = ok(
      await createSchema({ adapter: world.adapter, project }, `e${folded}`, at(T1)),
    ).project;

    expect(made.manifest.schemas[0]!.file).not.toBe(`schemas/e${folded}.json`);
  });
  it(`[memory] the open: "schemas/f${letter}.json" on disk, no entry: "f${folded}.contracts.json" is kept (3.2.2 X.json exists)`, async () => {
    const world = await createWorld('memory');

    await projectWith(world, []);
    await put(world, `f${letter}.json`, '{}');
    await put(world, `f${folded}.contracts.json`, contractsText('gone'));
    ok(await openProject(world.adapter, world.dir));
    expect(await names(world)).toContain(`f${folded}.contracts.json`);
  });
  it(`[memory] placeOf: entry "schemas/g${letter}.contracts.json" is a schema file; C of "schemas/g${folded}.json" is refused`, async () => {
    const world = await createWorld('memory');
    const project = await projectWith(world, [
      `schemas/g${letter}.contracts.json`,
      `schemas/g${folded}.json`,
    ]);
    const result = await loadContracts(
      { adapter: world.adapter, project },
      project.manifest.schemas[1]!.id,
    );

    expect(result.ok ? 'ok' : (result.error as { code: string }).code).toBe(
      'contracts_path_conflict',
    );
  });
});
