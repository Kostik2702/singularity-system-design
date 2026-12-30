// Before a file is removed the file system has the last word: a file that is one with a live schema or contracts file
// is kept, whatever its spelling. Every Greek pair here is one file on macOS while the string keys differ.
import { promises as fs, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Project } from '@/common/types/storage/projects/project';
import { createProject, createSchema, deleteSchema, openProject } from '@/storage/projects';
import { NodeFsAdapter } from '@tests/storage/node-fs-adapter';
import { FIRST_DAY, clockAt } from '@/storage/testing/clock';
import { unwrap } from '@/storage/testing/results';
import { mustFold } from './fs-folds';
import { GONE_CONTRACTS } from './held-by-name';

function contractsText(tag: string) {
  return `{\n  "formatVersion": 1,\n  "schemaId": "${tag}",\n  "edges": {}\n}\n`;
}

// [label, spelling A, spelling B]: one file on APFS, two strings that fold apart
const GREEK = [
  ['ᾷ U+1FB7 / ᾼ͂ U+1FBC U+0342', 'ᾷ', 'ᾼ͂'],
  ['ῷ U+1FF7 / ῼ͂ U+1FFC U+0342', 'ῷ', 'ῼ͂'],
  ['ᾶι U+1FB6 U+03B9 / ᾼ͂ U+1FBC U+0342', 'ᾶι', 'ᾼ͂'],
] as const;

/** Whether the temp volume takes every Greek pair for one file (APFS: yes; ext4 and other exact file systems: no). */
function isGreekFoldedOnTempVolume(): boolean {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'ssd666-probe-'));

  try {
    return GREEK.every(([, letter, folded]) => {
      const probePath = path.join(dir, `a${letter}`);

      writeFileSync(probePath, 'x');
      let isSame: boolean;

      try {
        const one = statSync(probePath);
        const two = statSync(path.join(dir, `a${folded}`));

        isSame = one.ino === two.ino && one.dev === two.dev;
      } catch {
        isSame = false;
      }

      rmSync(probePath);

      return isSame;
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const IS_GREEK_FOLDED = isGreekFoldedOnTempVolume();

/** The Node adapter with fileId, counting every path asked. */
class Counting extends NodeFsAdapter {
  readonly asked: string[] = [];
  override fileId(filePath: string): Promise<string | null> {
    this.asked.push(filePath);

    return super.fileId(filePath);
  }
}

const roots: string[] = [];

afterEach(async () => {
  for (const root of roots.splice(0)) {
    await fs.rm(root, { recursive: true, force: true });
  }
});

interface World {
  adapter: Counting;
  dir: string;
  schemas: string;
}

async function createWorld(): Promise<World> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ssd666-'));

  roots.push(root);
  const adapter = new Counting();
  const project = unwrap(await createProject(adapter, { root, name: 'Proj' }, clockAt(FIRST_DAY)));

  return { adapter, dir: project.dir, schemas: path.join(project.dir, 'schemas') };
}

/**
 * A project whose entries have `files` under schemas/; those in `write` are on disk, each with the schema of its own
 * entry inside, because the id inside a schema file says whose it is.
 */
async function projectWith(
  world: World,
  files: string[],
  write: string[] = files,
): Promise<Project> {
  let project = unwrap(await openProject(world.adapter, world.dir));

  for (let i = 0; i < files.length; i++) {
    project = unwrap(
      await createSchema({ adapter: world.adapter, project }, `S${i}`, clockAt(FIRST_DAY)),
    ).project;
  }

  const manifestPath = path.join(world.dir, 'project.json');
  const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
  const own = new Map<string, string>();

  for (let i = 0; i < files.length; i++) {
    own.set(files[i]!, await fs.readFile(path.join(world.dir, manifest.schemas[i].file), 'utf8'));
  }

  for (const entry of manifest.schemas) {
    await fs.rm(path.join(world.dir, entry.file));
  }

  for (let i = 0; i < files.length; i++) {
    manifest.schemas[i].file = `schemas/${files[i]}`;
  }

  for (const name of write) {
    await fs.writeFile(path.join(world.schemas, name), own.get(name)!);
  }

  await fs.writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

  return unwrap(await openProject(world.adapter, world.dir));
}

async function listing(world: World) {
  return (await fs.readdir(world.schemas)).sort();
}

function readOrMissing(file: string) {
  return fs.readFile(file, 'utf8').catch(() => 'MISSING');
}

it('precondition: the probe tells what the temp volume does with each Greek pair (macOS default: one file)', async () => {
  // Where the volume tells the names apart (ext4) the Greek cases have no alias to keep; the answer is checked there
  // too, and not taken from the probe itself.
  const world = await createWorld();
  const folded: boolean[] = [];

  for (const [, letter, otherSpelling] of GREEK) {
    folded.push(await mustFold(world.schemas, `a${letter}`, `a${otherSpelling}`));
  }

  expect(IS_GREEK_FOLDED).toBe(folded.every(Boolean));
});

describe.runIf(IS_GREEK_FOLDED)('Greek aliases on APFS', () => {
  describe.each(GREEK)('%s', (_label, letter, folded) => {
    for (const [entry, other] of [
      [letter, folded],
      [folded, letter],
    ] as const) {
      it(`open: contracts written as "a${other}.contracts.json" of the entry "a${entry}.json" stay, also after a reopen`, async () => {
        const world = await createWorld();

        await projectWith(world, [`a${entry}.json`]);
        await fs.writeFile(
          path.join(world.schemas, `a${other}.contracts.json`),
          contractsText('live'),
        );
        const before = await listing(world);

        unwrap(await openProject(world.adapter, world.dir));
        expect(await readOrMissing(path.join(world.schemas, `a${entry}.contracts.json`))).toBe(
          contractsText('live'),
        );
        expect(await listing(world)).toEqual(before);
        unwrap(await openProject(world.adapter, world.dir));
        expect(await listing(world)).toEqual(before);
      });

      it(`deleteSchema of the entry "a${other}.json" keeps both files of the live entry "a${entry}.json"`, async () => {
        const world = await createWorld();
        const project = await projectWith(
          world,
          [`a${entry}.json`, `a${other}.json`],
          [`a${entry}.json`],
        );
        // The id of the deleted schema: only the identity of the file keeps it
        const own = contractsText(project.manifest.schemas[1]!.id);

        await fs.writeFile(path.join(world.schemas, `a${entry}.contracts.json`), own);
        const schemaBefore = await fs.readFile(path.join(world.schemas, `a${entry}.json`), 'utf8');
        const deleted = unwrap(
          await deleteSchema(
            { adapter: world.adapter, project },
            project.manifest.schemas[1]!.id,
            clockAt(FIRST_DAY),
          ),
        );

        expect(deleted.manifest.schemas.map((listedEntry) => listedEntry.file)).toEqual([
          `schemas/a${entry}.json`,
        ]);
        expect(await readOrMissing(path.join(world.schemas, `a${entry}.json`))).toBe(schemaBefore);
        expect(await readOrMissing(path.join(world.schemas, `a${entry}.contracts.json`))).toBe(own);
        unwrap(await openProject(world.adapter, world.dir));
        expect(await readOrMissing(path.join(world.schemas, `a${entry}.contracts.json`))).toBe(own);
      });
    }
  });

  it('open: an alias and the contracts of no schema next to it both stay', async () => {
    const [, letter, folded] = GREEK[0];
    const world = await createWorld();

    await projectWith(world, [`a${letter}.json`]);
    await fs.writeFile(
      path.join(world.schemas, `a${folded}.contracts.json`),
      contractsText('live'),
    );
    await fs.writeFile(path.join(world.schemas, 'gone.contracts.json'), contractsText('gone'));
    unwrap(await openProject(world.adapter, world.dir));
    expect(await listing(world)).toEqual(
      [`a${letter}.json`, `a${folded}.contracts.json`, 'gone.contracts.json'].sort(),
    );
  });
});

describe('identity on any POSIX disk: a hard link is one file with two names', () => {
  it('open: a contracts file that is a hard link of a live contracts file is kept', async () => {
    const world = await createWorld();

    await projectWith(world, ['a.json']);
    await fs.writeFile(path.join(world.schemas, 'a.contracts.json'), contractsText('live'));
    await fs.link(
      path.join(world.schemas, 'a.contracts.json'),
      path.join(world.schemas, 'zz.contracts.json'),
    );
    unwrap(await openProject(world.adapter, world.dir));
    expect(await listing(world)).toEqual(['a.contracts.json', 'a.json', 'zz.contracts.json']);
  });

  it('open: a contracts file that is a hard link of a live schema file is kept', async () => {
    const world = await createWorld();

    await projectWith(world, ['a.json']);
    await fs.link(
      path.join(world.schemas, 'a.json'),
      path.join(world.schemas, 'zz.contracts.json'),
    );
    unwrap(await openProject(world.adapter, world.dir));
    expect(await listing(world)).toEqual(['a.json', 'zz.contracts.json']);
    // Written in place, so it is still one file; its text no longer says that the owner is unknown
    await fs.writeFile(path.join(world.schemas, 'a.json'), GONE_CONTRACTS);
    unwrap(await openProject(world.adapter, world.dir));
    expect(await listing(world)).toEqual(['a.json', 'zz.contracts.json']);
  });

  it('open: contracts of no schema (a file of its own, no entry, no schema file) stay', async () => {
    const world = await createWorld();

    await projectWith(world, ['a.json']);
    await fs.writeFile(path.join(world.schemas, 'a.contracts.json'), contractsText('live'));
    await fs.writeFile(path.join(world.schemas, 'gone.contracts.json'), contractsText('gone'));
    unwrap(await openProject(world.adapter, world.dir));
    expect(await listing(world)).toEqual(['a.contracts.json', 'a.json', 'gone.contracts.json']);
  });

  it('deleteSchema of one of two entries whose files differ in case only keeps that schema file and its contracts (a key holds them)', async () => {
    const world = await createWorld();
    const project = await projectWith(world, ['a.json', 'A.json'], ['a.json']);
    const own = contractsText(project.manifest.schemas[1]!.id);

    await fs.writeFile(path.join(world.schemas, 'a.contracts.json'), own);
    const schemaBefore = await fs.readFile(path.join(world.schemas, 'a.json'), 'utf8');

    unwrap(
      await deleteSchema(
        { adapter: world.adapter, project },
        project.manifest.schemas[1]!.id,
        clockAt(FIRST_DAY),
      ),
    );
    expect(await readOrMissing(path.join(world.schemas, 'a.json'))).toBe(schemaBefore);
    expect(await readOrMissing(path.join(world.schemas, 'a.contracts.json'))).toBe(own);
  });

  it.each(['a.contracts.json', 'a.json'])(
    'deleteSchema: the contracts file of the deleted schema is a hard link of the live %s and stays',
    async (live) => {
      const world = await createWorld();
      const project = await projectWith(world, ['a.json', 'b.json']);
      // The text names the deleted schema: without the link the file would go
      const own = contractsText(project.manifest.schemas[1]!.id);

      await fs.writeFile(path.join(world.schemas, live), own);
      await fs.link(path.join(world.schemas, live), path.join(world.schemas, 'b.contracts.json'));
      unwrap(
        await deleteSchema(
          { adapter: world.adapter, project },
          project.manifest.schemas[1]!.id,
          clockAt(FIRST_DAY),
        ),
      );
      expect(await listing(world)).toEqual(
        [...new Set(['a.json', live, 'b.contracts.json'])].sort(),
      );
      expect(await readOrMissing(path.join(world.schemas, 'b.contracts.json'))).toBe(own);
    },
  );

  it('regression: deleteSchema of an ordinary entry removes both its files and leaves the other entry whole', async () => {
    const world = await createWorld();
    const project = await projectWith(world, ['a.json', 'b.json']);

    await fs.writeFile(path.join(world.schemas, 'a.contracts.json'), contractsText('a'));
    await fs.writeFile(
      path.join(world.schemas, 'b.contracts.json'),
      contractsText(project.manifest.schemas[1]!.id),
    );
    unwrap(
      await deleteSchema(
        { adapter: world.adapter, project },
        project.manifest.schemas[1]!.id,
        clockAt(FIRST_DAY),
      ),
    );
    expect(await listing(world)).toEqual(['a.contracts.json', 'a.json']);
    expect(await readOrMissing(path.join(world.schemas, 'a.contracts.json'))).toBe(
      contractsText('a'),
    );
  });

  it('cost: an open asks the file system for no id', async () => {
    const world = await createWorld();

    await projectWith(world, ['a.json', 'b.json']);
    await fs.writeFile(path.join(world.schemas, 'a.contracts.json'), contractsText('a'));
    await fs.writeFile(path.join(world.schemas, 'b.contracts.json'), contractsText('b'));
    world.adapter.asked.length = 0;
    unwrap(await openProject(world.adapter, world.dir));
    expect(world.adapter.asked).toEqual([]);
    expect(await listing(world)).toEqual([
      'a.contracts.json',
      'a.json',
      'b.contracts.json',
      'b.json',
    ]);
  });

  it('cost: an open with the contracts of three other schemas asks for no id, a deletion asks each live file once at most', async () => {
    const world = await createWorld();
    const project = await projectWith(world, ['a.json', 'b.json', 'c.json']);
    const others = ['x', 'y', 'z'].map((name) => `${name}.contracts.json`);

    for (const other of others) {
      await fs.writeFile(path.join(world.schemas, other), contractsText(other));
    }

    await fs.writeFile(
      path.join(world.schemas, 'c.contracts.json'),
      contractsText(project.manifest.schemas[2]!.id),
    );
    world.adapter.asked.length = 0;
    unwrap(await openProject(world.adapter, world.dir));
    expect(world.adapter.asked).toEqual([]);
    unwrap(
      await deleteSchema(
        { adapter: world.adapter, project },
        project.manifest.schemas[2]!.id,
        clockAt(FIRST_DAY),
      ),
    );
    expect(await listing(world)).toEqual(['a.json', 'b.json', ...others]);
    const live = ['a.json', 'a.contracts.json', 'b.json', 'b.contracts.json'].map((name) =>
      path.join(world.schemas, name),
    );

    for (const one of live) {
      expect(world.adapter.asked.filter((filePath) => filePath === one).length).toBeLessThanOrEqual(
        1,
      );
    }

    expect(world.adapter.asked.filter((filePath) => !live.includes(filePath)).sort()).toEqual(
      ['c.contracts.json', 'c.json'].map((name) => path.join(world.schemas, name)),
    );
  });
});
