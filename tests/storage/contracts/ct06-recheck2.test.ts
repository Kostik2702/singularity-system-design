// Schema and contracts paths are compared by one key that folds like APFS; every pair here is one name there.
// A disk that tells them apart (ext4) has no contracts for the schema, and the other file stays all the same.
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import {
  createProject,
  createSchema,
  deleteSchema,
  loadContracts,
  openProject,
} from '@/storage/projects';
import { createBackend, type Backend } from '@tests/storage/support';
import { FIRST_DAY, LATER_DAY, clockAt } from '@/storage/testing/clock';
import { unwrap } from '@/storage/testing/results';
import { foldsNames, mustFold } from './fs-folds';
import { expectNameKeepsAtDelete, expectNameKeepsAtOpen } from './held-by-name';
import { writeSchemaFile } from './folder-world';
import { createProjectWithFiles } from './support';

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
  const project = unwrap(
    await createProject(backend.adapter, { root: backend.root, name: 'Proj' }, clockAt(FIRST_DAY)),
  );

  return {
    adapter: backend.adapter,
    dir: project.dir,
    schemas: backend.adapter.join(project.dir, 'schemas'),
  };
}

async function names(world: World) {
  return (await world.adapter.list(world.schemas)).map((entry) => entry.name);
}

// [label, spelling in project.json, spelling on disk]: one name on APFS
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
      const project = await createProjectWithFiles(world, [`schemas/a${entry}.json`]);

      await writeSchemaFile(
        world,
        `a${onDisk}.contracts.json`,
        contractsText(project.manifest.schemas[0]!.id),
      );
      unwrap(await openProject(world.adapter, world.dir));
      expect(await names(world)).toContain(`a${onDisk}.contracts.json`);
      await expectNameKeepsAtOpen(
        world.adapter,
        world.dir,
        world.adapter.join(world.schemas, `a${onDisk}.contracts.json`),
      );
    });

    it(`[disk] entry "schemas/a${entry}.json", C "a${onDisk}.contracts.json": ours before and after open (absent where the disk tells the names apart), never removed`, async () => {
      const world = await createWorld('disk');
      const isFolding = await foldsNames(world.adapter, world.schemas, [
        `a${entry}.contracts.json`,
        `a${onDisk}.contracts.json`,
      ]);
      const project = await createProjectWithFiles(world, [`schemas/a${entry}.json`]);
      const id = project.manifest.schemas[0]!.id;
      const contractsPath = path.join(world.schemas, `a${onDisk}.contracts.json`);

      await fs.writeFile(contractsPath, contractsText(id));
      const before = unwrap(await loadContracts({ adapter: world.adapter, project }, id)).kind;
      const reopened = unwrap(await openProject(world.adapter, world.dir));
      const after = unwrap(
        await loadContracts({ adapter: world.adapter, project: reopened }, id),
      ).kind;

      expect({ before, after }).toEqual(
        isFolding ? { before: 'ours', after: 'ours' } : { before: 'absent', after: 'absent' },
      );
      expect(await fs.readFile(contractsPath, 'utf8')).toBe(contractsText(id));
      await expectNameKeepsAtOpen(world.adapter, world.dir, contractsPath);
    });

    it(`[disk] control: the probe of "a${entry}" and "a${onDisk}" tells what the disk does (macOS default: one name)`, async () => {
      const world = await createWorld('disk');
      const pair = [`a${entry}.contracts.json`, `a${onDisk}.contracts.json`] as const;

      expect(await foldsNames(world.adapter, world.schemas, pair)).toBe(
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
      const project = await createProjectWithFiles(world, [
        `schemas/b${gone}`,
        `schemas/b${live}.json`,
      ]);

      await writeSchemaFile(
        world,
        `b${gone}.contracts.json`,
        contractsText(project.manifest.schemas[1]!.id),
      );
      const file = world.adapter.join(world.schemas, `b${gone}.contracts.json`);

      await expectNameKeepsAtDelete(world.adapter, project, {
        schemaId: project.manifest.schemas[0]!.id,
        file,
      });
      unwrap(
        await deleteSchema(
          { adapter: world.adapter, project },
          project.manifest.schemas[0]!.id,
          clockAt(LATER_DAY),
        ),
      );
      expect(await names(world)).toContain(`b${gone}.contracts.json`);
    });
  }
});

describe('R2-D control: a name that does not fold is removed with its schema', () => {
  it('[memory] delete "schemas/bq", live "schemas/bz.json": bq.contracts.json is removed', async () => {
    const world = await createWorld('memory');
    const project = await createProjectWithFiles(world, ['schemas/bq', 'schemas/bz.json']);

    await writeSchemaFile(
      world,
      'bq.contracts.json',
      contractsText(project.manifest.schemas[0]!.id),
    );
    await writeSchemaFile(
      world,
      'bz.contracts.json',
      contractsText(project.manifest.schemas[1]!.id),
    );
    unwrap(
      await deleteSchema(
        { adapter: world.adapter, project },
        project.manifest.schemas[0]!.id,
        clockAt(LATER_DAY),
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
    const project = await createProjectWithFiles(world, [`schemas/${entryStem}.json`]);
    const made = unwrap(
      await createSchema({ adapter: world.adapter, project }, title, clockAt(LATER_DAY)),
    ).project;

    expect(made.manifest.schemas[1]!.file).not.toBe(`schemas/${title}.json`);
  });

  it(`[disk] entry "schemas/${entryStem}.json": creating "${title}" leaves the first schema's file as it was`, async () => {
    const world = await createWorld('disk');
    const project = await createProjectWithFiles(world, [`schemas/${entryStem}.json`]);
    const first = path.join(world.schemas, `${entryStem}.json`);
    const textBefore = await fs.readFile(first, 'utf8');
    const made = unwrap(
      await createSchema({ adapter: world.adapter, project }, title, clockAt(LATER_DAY)),
    ).project;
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
    const project = await createProjectWithFiles(world, [
      'schemas/di',
      'schemas/dı.json',
      'schemas/dz.json',
    ]);
    const [idI, , idZ] = project.manifest.schemas.map((entry) => entry.id) as [
      string,
      string,
      string,
    ];

    await writeSchemaFile(world, 'di.contracts.json', contractsText(idI));
    await writeSchemaFile(world, 'dz.contracts.json', contractsText(idZ));
    await expectNameKeepsAtDelete(world.adapter, project, {
      schemaId: idI,
      file: world.adapter.join(world.schemas, 'di.contracts.json'),
    });
    const next = unwrap(
      await deleteSchema({ adapter: world.adapter, project }, idI, clockAt(LATER_DAY)),
    );

    // control: a name that folds onto nothing goes with its schema
    unwrap(await deleteSchema({ adapter: world.adapter, project: next }, idZ, clockAt(LATER_DAY)));
    expect((await names(world)).filter((name) => name.includes('.contracts.'))).toEqual([
      'di.contracts.json',
    ]);
  });
});

// Cases where only one place of the rule can save the file.
describe.each([
  ['sharp s', 'ß', 'ss'],
  ['long s', 'ſ', 's'],
] as const)('R2-P single place of the rule, %s', (_label, letter, folded) => {
  it(`[memory] freeSchemaStem: schema file "schemas/e${letter}.json" on disk, no entry: "e${folded}" gets another file`, async () => {
    const world = await createWorld('memory');
    const project = await createProjectWithFiles(world, []);

    await writeSchemaFile(world, `e${letter}.json`, '{}');
    const made = unwrap(
      await createSchema({ adapter: world.adapter, project }, `e${folded}`, clockAt(LATER_DAY)),
    ).project;

    expect(made.manifest.schemas[0]!.file).not.toBe(`schemas/e${folded}.json`);
  });

  it(`[memory] the open: "schemas/f${letter}.json" on disk, no entry: "f${folded}.contracts.json" is kept (3.2.2 X.json exists)`, async () => {
    const world = await createWorld('memory');

    await createProjectWithFiles(world, []);
    await writeSchemaFile(world, `f${letter}.json`, '{}');
    await writeSchemaFile(world, `f${folded}.contracts.json`, contractsText('gone'));
    unwrap(await openProject(world.adapter, world.dir));
    expect(await names(world)).toContain(`f${folded}.contracts.json`);
  });

  it(`[memory] placeOf: entry "schemas/g${letter}.contracts.json" is a schema file; C of "schemas/g${folded}.json" is refused`, async () => {
    const world = await createWorld('memory');
    const project = await createProjectWithFiles(world, [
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
