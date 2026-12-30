// SSD-513 (check SSD-666, tester, T-full): before a file is removed — the cleanup at open and deleteSchema, both the
// schema file S and the contracts file C — the file system has the last word: a file that is one file with a live S
// or C is kept, whatever its spelling. Expectations come from the criteria of SSD-513 and an on-disk probe of this run
// (every Greek pair below is ONE file on the macOS temp volume, both directions, while the string keys differ),
// never from the code under test. Real disk through the Node adapter, whose fileId is dev:ino of stat(2).
import { promises as fs, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Project } from '@/common/types/storage/project';
import { createProject, createSchema, deleteSchema, openProject } from '@/storage/projects';
import { NodeFsAdapter } from '@tests/storage/node-fs-adapter';
import { mustFold } from './fs-folds';
import { GONE_CONTRACTS } from './held-by-name';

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

function contractsText(tag: string) {
  return `{\n  "formatVersion": 1,\n  "schemaId": "${tag}",\n  "edges": {}\n}\n`;
}

// [label, spelling A, spelling B]: one file on APFS, two strings that fold apart (probe: $S/probe.mjs of SSD-666).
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
      let same: boolean;

      try {
        const one = statSync(probePath);
        const two = statSync(path.join(dir, `a${folded}`));

        same = one.ino === two.ino && one.dev === two.dev;
      } catch {
        same = false;
      }

      rmSync(probePath);

      return same;
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const FOLDS = isGreekFoldedOnTempVolume();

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
  const project = ok(await createProject(adapter, { root, name: 'Proj' }, at(T0)));

  return { adapter, dir: project.dir, schemas: path.join(project.dir, 'schemas') };
}

/**
 * A project whose entries have the files `files` (under schemas/); of them those in `write` are on the disk, each with the
 * schema of its own entry inside (SSD-777: the id inside a schema file says whose it is).
 */
async function projectWith(
  world: World,
  files: string[],
  write: string[] = files,
): Promise<Project> {
  let project = ok(await openProject(world.adapter, world.dir));

  for (let i = 0; i < files.length; i++) {
    project = ok(await createSchema({ adapter: world.adapter, project }, `S${i}`, at(T0))).project;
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

  await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n');

  return ok(await openProject(world.adapter, world.dir));
}

async function listing(world: World) {
  return (await fs.readdir(world.schemas)).sort();
}

function readOrMissing(file: string) {
  return fs.readFile(file, 'utf8').catch(() => 'MISSING');
}

it('precondition: the probe tells what the temp volume does with each Greek pair (macOS default: one file)', async () => {
  // Where the volume tells the names apart (CI ubuntu, ext4; case-sensitive APFS) the Greek cases below have no alias
  // to keep. SSD-761: the answer is checked there too, not taken from the probe itself.
  const world = await createWorld();
  const folded: boolean[] = [];

  for (const [, letter, otherSpelling] of GREEK) {
    folded.push(await mustFold(world.schemas, `a${letter}`, `a${otherSpelling}`));
  }

  expect(FOLDS).toBe(folded.every(Boolean));
});

describe.runIf(FOLDS)('Greek aliases on APFS', () => {
  describe.each(GREEK)('%s', (_label, letter, folded) => {
    for (const [entry, other] of [
      [letter, folded],
      [folded, letter],
    ] as const) {
      it(`open: C written as "a${other}.contracts.json" of the entry "a${entry}.json" stays, also after a reopen`, async () => {
        const world = await createWorld();

        await projectWith(world, [`a${entry}.json`]);
        await fs.writeFile(
          path.join(world.schemas, `a${other}.contracts.json`),
          contractsText('live'),
        );
        const before = await listing(world);

        ok(await openProject(world.adapter, world.dir));
        expect(await readOrMissing(path.join(world.schemas, `a${entry}.contracts.json`))).toBe(
          contractsText('live'),
        );
        expect(await listing(world)).toEqual(before);
        ok(await openProject(world.adapter, world.dir));
        expect(await listing(world)).toEqual(before);
      });

      it(`deleteSchema of the entry "a${other}.json" keeps S and C of the live entry "a${entry}.json"`, async () => {
        const world = await createWorld();
        const project = await projectWith(
          world,
          [`a${entry}.json`, `a${other}.json`],
          [`a${entry}.json`],
        );
        // the id of the deleted schema: only the identity of the file keeps it (SSD-804)
        const own = contractsText(project.manifest.schemas[1]!.id);

        await fs.writeFile(path.join(world.schemas, `a${entry}.contracts.json`), own);
        const schemaBefore = await fs.readFile(path.join(world.schemas, `a${entry}.json`), 'utf8');
        const deleted = ok(
          await deleteSchema(
            { adapter: world.adapter, project },
            project.manifest.schemas[1]!.id,
            at(T0),
          ),
        );

        expect(deleted.manifest.schemas.map((listedEntry) => listedEntry.file)).toEqual([
          `schemas/a${entry}.json`,
        ]);
        expect(await readOrMissing(path.join(world.schemas, `a${entry}.json`))).toBe(schemaBefore);
        expect(await readOrMissing(path.join(world.schemas, `a${entry}.contracts.json`))).toBe(own);
        ok(await openProject(world.adapter, world.dir));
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
    ok(await openProject(world.adapter, world.dir));
    expect(await listing(world)).toEqual(
      [`a${letter}.json`, `a${folded}.contracts.json`, 'gone.contracts.json'].sort(),
    );
  });
});

describe('identity on any POSIX disk: a hard link is one file with two names', () => {
  it('open: a contracts file that is a hard link of a live C is kept', async () => {
    const world = await createWorld();

    await projectWith(world, ['a.json']);
    await fs.writeFile(path.join(world.schemas, 'a.contracts.json'), contractsText('live'));
    await fs.link(
      path.join(world.schemas, 'a.contracts.json'),
      path.join(world.schemas, 'zz.contracts.json'),
    );
    ok(await openProject(world.adapter, world.dir));
    expect(await listing(world)).toEqual(['a.contracts.json', 'a.json', 'zz.contracts.json']);
  });

  it('open: a contracts file that is a hard link of a live S is kept', async () => {
    const world = await createWorld();

    await projectWith(world, ['a.json']);
    await fs.link(
      path.join(world.schemas, 'a.json'),
      path.join(world.schemas, 'zz.contracts.json'),
    );
    ok(await openProject(world.adapter, world.dir));
    expect(await listing(world)).toEqual(['a.json', 'zz.contracts.json']);
    // SSD-779: written in place, so it is still one file; its text no longer says that the owner is unknown
    await fs.writeFile(path.join(world.schemas, 'a.json'), GONE_CONTRACTS);
    ok(await openProject(world.adapter, world.dir));
    expect(await listing(world)).toEqual(['a.json', 'zz.contracts.json']);
  });

  it('open: C of no schema (a file of its own, no entry, no S) stays (SSD-804)', async () => {
    const world = await createWorld();

    await projectWith(world, ['a.json']);
    await fs.writeFile(path.join(world.schemas, 'a.contracts.json'), contractsText('live'));
    await fs.writeFile(path.join(world.schemas, 'gone.contracts.json'), contractsText('gone'));
    ok(await openProject(world.adapter, world.dir));
    expect(await listing(world)).toEqual(['a.contracts.json', 'a.json', 'gone.contracts.json']);
  });

  it('deleteSchema of one of two entries whose files differ in case only keeps that S and its C (a key holds them)', async () => {
    const world = await createWorld();
    const project = await projectWith(world, ['a.json', 'A.json'], ['a.json']);
    const own = contractsText(project.manifest.schemas[1]!.id);

    await fs.writeFile(path.join(world.schemas, 'a.contracts.json'), own);
    const schemaBefore = await fs.readFile(path.join(world.schemas, 'a.json'), 'utf8');

    ok(
      await deleteSchema(
        { adapter: world.adapter, project },
        project.manifest.schemas[1]!.id,
        at(T0),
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
      // the text names the deleted schema: without the link the file would go
      const own = contractsText(project.manifest.schemas[1]!.id);

      await fs.writeFile(path.join(world.schemas, live), own);
      await fs.link(path.join(world.schemas, live), path.join(world.schemas, 'b.contracts.json'));
      ok(
        await deleteSchema(
          { adapter: world.adapter, project },
          project.manifest.schemas[1]!.id,
          at(T0),
        ),
      );
      expect(await listing(world)).toEqual(
        [...new Set(['a.json', live, 'b.contracts.json'])].sort(),
      );
      expect(await readOrMissing(path.join(world.schemas, 'b.contracts.json'))).toBe(own);
    },
  );

  it('regression: deleteSchema of an ordinary entry removes its S and C and leaves the other entry whole', async () => {
    const world = await createWorld();
    const project = await projectWith(world, ['a.json', 'b.json']);

    await fs.writeFile(path.join(world.schemas, 'a.contracts.json'), contractsText('a'));
    await fs.writeFile(
      path.join(world.schemas, 'b.contracts.json'),
      contractsText(project.manifest.schemas[1]!.id),
    );
    ok(
      await deleteSchema(
        { adapter: world.adapter, project },
        project.manifest.schemas[1]!.id,
        at(T0),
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
    ok(await openProject(world.adapter, world.dir));
    expect(world.adapter.asked).toEqual([]);
    expect(await listing(world)).toEqual([
      'a.contracts.json',
      'a.json',
      'b.contracts.json',
      'b.json',
    ]);
  });

  it('cost: an open with the contracts of three other schemas asks for no id, a deletion asks each live S and C once at most', async () => {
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
    ok(await openProject(world.adapter, world.dir));
    expect(world.adapter.asked).toEqual([]);
    ok(
      await deleteSchema(
        { adapter: world.adapter, project },
        project.manifest.schemas[2]!.id,
        at(T0),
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
