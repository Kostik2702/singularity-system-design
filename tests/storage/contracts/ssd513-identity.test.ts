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
const at = (iso: string) => ({ now: () => new Date(iso) });

function ok<T>(r: { ok: true; value: T } | { ok: false; error: unknown }): T {
  if (!r.ok) {
    throw new Error(`expected ok, got ${JSON.stringify(r.error)}`);
  }

  return r.value;
}

const cText = (tag: string) =>
  `{\n  "formatVersion": 1,\n  "schemaId": "${tag}",\n  "edges": {}\n}\n`;

// [label, spelling A, spelling B]: one file on APFS, two strings that fold apart (probe: $S/probe.mjs of SSD-666).
const GREEK = [
  ['ᾷ U+1FB7 / ᾼ͂ U+1FBC U+0342', 'ᾷ', 'ᾼ͂'],
  ['ῷ U+1FF7 / ῼ͂ U+1FFC U+0342', 'ῷ', 'ῼ͂'],
  ['ᾶι U+1FB6 U+03B9 / ᾼ͂ U+1FBC U+0342', 'ᾶι', 'ᾼ͂'],
] as const;

/** Whether the temp volume takes every Greek pair for one file (APFS: yes; ext4 and other exact file systems: no). */
function tempVolumeFoldsGreek(): boolean {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'ssd666-probe-'));

  try {
    return GREEK.every(([, x, y]) => {
      const a = path.join(dir, `a${x}`);

      writeFileSync(a, 'x');
      let same: boolean;

      try {
        const one = statSync(a);
        const two = statSync(path.join(dir, `a${y}`));

        same = one.ino === two.ino && one.dev === two.dev;
      } catch {
        same = false;
      }

      rmSync(a);

      return same;
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const FOLDS = tempVolumeFoldsGreek();

/** The Node adapter with fileId, counting every path asked. */
class Counting extends NodeFsAdapter {
  readonly asked: string[] = [];
  override fileId(p: string): Promise<string | null> {
    this.asked.push(p);

    return super.fileId(p);
  }
}

const roots: string[] = [];

afterEach(async () => {
  for (const r of roots.splice(0)) {
    await fs.rm(r, { recursive: true, force: true });
  }
});

interface World {
  a: Counting;
  dir: string;
  schemas: string;
}

async function world(): Promise<World> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ssd666-'));

  roots.push(root);
  const a = new Counting();
  const p = ok(await createProject(a, { root, name: 'Proj' }, at(T0)));

  return { a, dir: p.dir, schemas: path.join(p.dir, 'schemas') };
}

/**
 * A project whose entries have the files `files` (under schemas/); of them those in `write` are on the disk, each with the
 * schema of its own entry inside (SSD-777: the id inside a schema file says whose it is).
 */
async function projectWith(w: World, files: string[], write: string[] = files): Promise<Project> {
  let p = ok(await openProject(w.a, w.dir));

  for (let i = 0; i < files.length; i++) {
    p = ok(await createSchema({ adapter: w.a, project: p }, `S${i}`, at(T0))).project;
  }

  const mPath = path.join(w.dir, 'project.json');
  const m = JSON.parse(await fs.readFile(mPath, 'utf8'));
  const own = new Map<string, string>();

  for (let i = 0; i < files.length; i++) {
    own.set(files[i]!, await fs.readFile(path.join(w.dir, m.schemas[i].file), 'utf8'));
  }

  for (const entry of m.schemas) {
    await fs.rm(path.join(w.dir, entry.file));
  }

  for (let i = 0; i < files.length; i++) {
    m.schemas[i].file = `schemas/${files[i]}`;
  }

  for (const name of write) {
    await fs.writeFile(path.join(w.schemas, name), own.get(name)!);
  }

  await fs.writeFile(mPath, JSON.stringify(m, null, 2) + '\n');

  return ok(await openProject(w.a, w.dir));
}

const listing = async (w: World) => (await fs.readdir(w.schemas)).sort();
const readOrMissing = (file: string) => fs.readFile(file, 'utf8').catch(() => 'MISSING');

it('precondition: the probe tells what the temp volume does with each Greek pair (macOS default: one file)', async () => {
  // Where the volume tells the names apart (CI ubuntu, ext4; case-sensitive APFS) the Greek cases below have no alias
  // to keep. SSD-761: the answer is checked there too, not taken from the probe itself.
  const w = await world();
  const folded: boolean[] = [];

  for (const [, x, y] of GREEK) {
    folded.push(await mustFold(w.schemas, `a${x}`, `a${y}`));
  }

  expect(FOLDS).toBe(folded.every(Boolean));
});

describe.runIf(FOLDS)('Greek aliases on APFS', () => {
  describe.each(GREEK)('%s', (_label, x, y) => {
    for (const [entry, other] of [
      [x, y],
      [y, x],
    ] as const) {
      it(`open: C written as "a${other}.contracts.json" of the entry "a${entry}.json" stays, also after a reopen`, async () => {
        const w = await world();

        await projectWith(w, [`a${entry}.json`]);
        await fs.writeFile(path.join(w.schemas, `a${other}.contracts.json`), cText('live'));
        const before = await listing(w);

        ok(await openProject(w.a, w.dir));
        expect(await readOrMissing(path.join(w.schemas, `a${entry}.contracts.json`))).toBe(
          cText('live'),
        );
        expect(await listing(w)).toEqual(before);
        ok(await openProject(w.a, w.dir));
        expect(await listing(w)).toEqual(before);
      });

      it(`deleteSchema of the entry "a${other}.json" keeps S and C of the live entry "a${entry}.json"`, async () => {
        const w = await world();
        const p = await projectWith(w, [`a${entry}.json`, `a${other}.json`], [`a${entry}.json`]);
        // the id of the deleted schema: only the identity of the file keeps it (SSD-804)
        const own = cText(p.manifest.schemas[1]!.id);

        await fs.writeFile(path.join(w.schemas, `a${entry}.contracts.json`), own);
        const sBefore = await fs.readFile(path.join(w.schemas, `a${entry}.json`), 'utf8');
        const deleted = ok(
          await deleteSchema({ adapter: w.a, project: p }, p.manifest.schemas[1]!.id, at(T0)),
        );

        expect(deleted.manifest.schemas.map((s) => s.file)).toEqual([`schemas/a${entry}.json`]);
        expect(await readOrMissing(path.join(w.schemas, `a${entry}.json`))).toBe(sBefore);
        expect(await readOrMissing(path.join(w.schemas, `a${entry}.contracts.json`))).toBe(own);
        ok(await openProject(w.a, w.dir));
        expect(await readOrMissing(path.join(w.schemas, `a${entry}.contracts.json`))).toBe(own);
      });
    }
  });

  it('open: an alias and the contracts of no schema next to it both stay', async () => {
    const [, x, y] = GREEK[0];
    const w = await world();

    await projectWith(w, [`a${x}.json`]);
    await fs.writeFile(path.join(w.schemas, `a${y}.contracts.json`), cText('live'));
    await fs.writeFile(path.join(w.schemas, 'gone.contracts.json'), cText('gone'));
    ok(await openProject(w.a, w.dir));
    expect(await listing(w)).toEqual(
      [`a${x}.json`, `a${y}.contracts.json`, 'gone.contracts.json'].sort(),
    );
  });
});

describe('identity on any POSIX disk: a hard link is one file with two names', () => {
  it('open: a contracts file that is a hard link of a live C is kept', async () => {
    const w = await world();

    await projectWith(w, ['a.json']);
    await fs.writeFile(path.join(w.schemas, 'a.contracts.json'), cText('live'));
    await fs.link(
      path.join(w.schemas, 'a.contracts.json'),
      path.join(w.schemas, 'zz.contracts.json'),
    );
    ok(await openProject(w.a, w.dir));
    expect(await listing(w)).toEqual(['a.contracts.json', 'a.json', 'zz.contracts.json']);
  });

  it('open: a contracts file that is a hard link of a live S is kept', async () => {
    const w = await world();

    await projectWith(w, ['a.json']);
    await fs.link(path.join(w.schemas, 'a.json'), path.join(w.schemas, 'zz.contracts.json'));
    ok(await openProject(w.a, w.dir));
    expect(await listing(w)).toEqual(['a.json', 'zz.contracts.json']);
    // SSD-779: written in place, so it is still one file; its text no longer says that the owner is unknown
    await fs.writeFile(path.join(w.schemas, 'a.json'), GONE_CONTRACTS);
    ok(await openProject(w.a, w.dir));
    expect(await listing(w)).toEqual(['a.json', 'zz.contracts.json']);
  });

  it('open: C of no schema (a file of its own, no entry, no S) stays (SSD-804)', async () => {
    const w = await world();

    await projectWith(w, ['a.json']);
    await fs.writeFile(path.join(w.schemas, 'a.contracts.json'), cText('live'));
    await fs.writeFile(path.join(w.schemas, 'gone.contracts.json'), cText('gone'));
    ok(await openProject(w.a, w.dir));
    expect(await listing(w)).toEqual(['a.contracts.json', 'a.json', 'gone.contracts.json']);
  });

  it('deleteSchema of one of two entries whose files differ in case only keeps that S and its C (a key holds them)', async () => {
    const w = await world();
    const p = await projectWith(w, ['a.json', 'A.json'], ['a.json']);
    const own = cText(p.manifest.schemas[1]!.id);

    await fs.writeFile(path.join(w.schemas, 'a.contracts.json'), own);
    const sBefore = await fs.readFile(path.join(w.schemas, 'a.json'), 'utf8');

    ok(await deleteSchema({ adapter: w.a, project: p }, p.manifest.schemas[1]!.id, at(T0)));
    expect(await readOrMissing(path.join(w.schemas, 'a.json'))).toBe(sBefore);
    expect(await readOrMissing(path.join(w.schemas, 'a.contracts.json'))).toBe(own);
  });

  it.each(['a.contracts.json', 'a.json'])(
    'deleteSchema: the contracts file of the deleted schema is a hard link of the live %s and stays',
    async (live) => {
      const w = await world();
      const p = await projectWith(w, ['a.json', 'b.json']);
      // the text names the deleted schema: without the link the file would go
      const own = cText(p.manifest.schemas[1]!.id);

      await fs.writeFile(path.join(w.schemas, live), own);
      await fs.link(path.join(w.schemas, live), path.join(w.schemas, 'b.contracts.json'));
      ok(await deleteSchema({ adapter: w.a, project: p }, p.manifest.schemas[1]!.id, at(T0)));
      expect(await listing(w)).toEqual([...new Set(['a.json', live, 'b.contracts.json'])].sort());
      expect(await readOrMissing(path.join(w.schemas, 'b.contracts.json'))).toBe(own);
    },
  );

  it('regression: deleteSchema of an ordinary entry removes its S and C and leaves the other entry whole', async () => {
    const w = await world();
    const p = await projectWith(w, ['a.json', 'b.json']);

    await fs.writeFile(path.join(w.schemas, 'a.contracts.json'), cText('a'));
    await fs.writeFile(path.join(w.schemas, 'b.contracts.json'), cText(p.manifest.schemas[1]!.id));
    ok(await deleteSchema({ adapter: w.a, project: p }, p.manifest.schemas[1]!.id, at(T0)));
    expect(await listing(w)).toEqual(['a.contracts.json', 'a.json']);
    expect(await readOrMissing(path.join(w.schemas, 'a.contracts.json'))).toBe(cText('a'));
  });

  it('cost: an open asks the file system for no id', async () => {
    const w = await world();

    await projectWith(w, ['a.json', 'b.json']);
    await fs.writeFile(path.join(w.schemas, 'a.contracts.json'), cText('a'));
    await fs.writeFile(path.join(w.schemas, 'b.contracts.json'), cText('b'));
    w.a.asked.length = 0;
    ok(await openProject(w.a, w.dir));
    expect(w.a.asked).toEqual([]);
    expect(await listing(w)).toEqual(['a.contracts.json', 'a.json', 'b.contracts.json', 'b.json']);
  });

  it('cost: an open with the contracts of three other schemas asks for no id, a deletion asks each live S and C once at most', async () => {
    const w = await world();
    const p = await projectWith(w, ['a.json', 'b.json', 'c.json']);
    const others = ['x', 'y', 'z'].map((n) => `${n}.contracts.json`);

    for (const n of others) {
      await fs.writeFile(path.join(w.schemas, n), cText(n));
    }

    await fs.writeFile(path.join(w.schemas, 'c.contracts.json'), cText(p.manifest.schemas[2]!.id));
    w.a.asked.length = 0;
    ok(await openProject(w.a, w.dir));
    expect(w.a.asked).toEqual([]);
    ok(await deleteSchema({ adapter: w.a, project: p }, p.manifest.schemas[2]!.id, at(T0)));
    expect(await listing(w)).toEqual(['a.json', 'b.json', ...others]);
    const live = ['a.json', 'a.contracts.json', 'b.json', 'b.contracts.json'].map((n) =>
      path.join(w.schemas, n),
    );

    for (const one of live) {
      expect(w.a.asked.filter((q) => q === one).length).toBeLessThanOrEqual(1);
    }

    expect(w.a.asked.filter((q) => !live.includes(q)).sort()).toEqual(
      ['c.contracts.json', 'c.json'].map((n) => path.join(w.schemas, n)),
    );
  });
});
