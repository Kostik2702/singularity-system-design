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
const at = (iso: string) => ({ now: () => new Date(iso) });

function ok<T>(r: { ok: true; value: T } | { ok: false; error: unknown }): T {
  if (!r.ok) {
    throw new Error(`expected ok, got ${JSON.stringify(r.error)}`);
  }

  return r.value;
}

const cText = (id: string) =>
  `{\n  "formatVersion": 1,\n  "schemaId": ${JSON.stringify(id)},\n  "edges": {}\n}\n`;

interface World {
  a: StorageAdapter;
  dir: string;
  schemas: string;
}
const worlds: Backend[] = [];

afterEach(async () => {
  for (const b of worlds.splice(0)) {
    await b.cleanup();
  }
});

async function world(kind: 'memory' | 'disk'): Promise<World> {
  const b = await createBackend(kind);

  worlds.push(b);
  const p = ok(await createProject(b.adapter, { root: b.root, name: 'Proj' }, at(T0)));

  return { a: b.adapter, dir: p.dir, schemas: b.adapter.join(p.dir, 'schemas') };
}

async function projectWith(w: World, files: string[]): Promise<Project> {
  let p = ok(await openProject(w.a, w.dir));

  for (let i = 0; i < files.length; i++) {
    p = ok(await createSchema({ adapter: w.a, project: p }, `S${i}`, at(T0))).project;
  }

  const mPath = w.a.join(w.dir, 'project.json');
  const m = JSON.parse(await w.a.readText(mPath));

  for (let i = 0; i < files.length; i++) {
    const old = m.schemas[i].file as string;
    const text = await w.a.readText(w.a.join(w.dir, old));

    await w.a.remove(w.a.join(w.dir, old));
    m.schemas[i].file = files[i];
    await w.a.writeText(w.a.join(w.dir, ...files[i]!.split('/')), text);
  }

  await w.a.writeText(mPath, JSON.stringify(m, null, 2) + '\n');

  return ok(await openProject(w.a, w.dir));
}

const names = async (w: World) => (await w.a.list(w.schemas)).map((e) => e.name);
const put = (w: World, name: string, text: string) =>
  w.a.writeText(w.a.join(w.schemas, name), text);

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

describe.each(FOLDS)('R2-C the open, %s', (_label, x, y) => {
  for (const [entry, onDisk] of [
    [x, y],
    [y, x],
  ] as const) {
    it(`[memory] entry "schemas/a${entry}.json", C "a${onDisk}.contracts.json" survives the open`, async () => {
      const w = await world('memory');
      const p = await projectWith(w, [`schemas/a${entry}.json`]);

      await put(w, `a${onDisk}.contracts.json`, cText(p.manifest.schemas[0]!.id));
      ok(await openProject(w.a, w.dir));
      expect(await names(w)).toContain(`a${onDisk}.contracts.json`);
      await expectNameKeepsAtOpen(w.a, w.dir, w.a.join(w.schemas, `a${onDisk}.contracts.json`));
    });
    it(`[disk] entry "schemas/a${entry}.json", C "a${onDisk}.contracts.json": ours before and after open (absent where the disk tells the names apart), never removed`, async () => {
      const w = await world('disk');
      const folds = await foldsNames(
        w.a,
        w.schemas,
        `a${entry}.contracts.json`,
        `a${onDisk}.contracts.json`,
      );
      const p = await projectWith(w, [`schemas/a${entry}.json`]);
      const id = p.manifest.schemas[0]!.id;
      const c = path.join(w.schemas, `a${onDisk}.contracts.json`);

      await fs.writeFile(c, cText(id));
      const before = ok(await loadContracts({ adapter: w.a, project: p }, id)).kind;
      const reopened = ok(await openProject(w.a, w.dir));
      const after = ok(await loadContracts({ adapter: w.a, project: reopened }, id)).kind;

      expect({ before, after }).toEqual(
        folds ? { before: 'ours', after: 'ours' } : { before: 'absent', after: 'absent' },
      );
      expect(await fs.readFile(c, 'utf8')).toBe(cText(id));
      await expectNameKeepsAtOpen(w.a, w.dir, c);
    });
    it(`[disk] control: the probe of "a${entry}" and "a${onDisk}" tells what the disk does (macOS default: one name)`, async () => {
      const w = await world('disk');
      const pair = [`a${entry}.contracts.json`, `a${onDisk}.contracts.json`] as const;

      expect(await foldsNames(w.a, w.schemas, ...pair)).toBe(await mustFold(w.schemas, ...pair));
    });
  }
});

describe.each(FOLDS)('R2-D deleteSchema, %s', (_label, x, y) => {
  for (const [live, gone] of [
    [x, y],
    [y, x],
  ] as const) {
    it(`[memory] delete "schemas/b${gone}" (no .json), live "schemas/b${live}.json": b${gone}.contracts.json stays`, async () => {
      const w = await world('memory');
      const p = await projectWith(w, [`schemas/b${gone}`, `schemas/b${live}.json`]);

      await put(w, `b${gone}.contracts.json`, cText(p.manifest.schemas[1]!.id));
      const file = w.a.join(w.schemas, `b${gone}.contracts.json`);

      await expectNameKeepsAtDelete(w.a, p, p.manifest.schemas[0]!.id, file);
      ok(await deleteSchema({ adapter: w.a, project: p }, p.manifest.schemas[0]!.id, at(T1)));
      expect(await names(w)).toContain(`b${gone}.contracts.json`);
    });
  }
});

describe('R2-D control: a name that does not fold is removed with its schema', () => {
  it('[memory] delete "schemas/bq", live "schemas/bz.json": bq.contracts.json is removed', async () => {
    const w = await world('memory');
    const p = await projectWith(w, ['schemas/bq', 'schemas/bz.json']);

    await put(w, 'bq.contracts.json', cText(p.manifest.schemas[0]!.id));
    await put(w, 'bz.contracts.json', cText(p.manifest.schemas[1]!.id));
    ok(await deleteSchema({ adapter: w.a, project: p }, p.manifest.schemas[0]!.id, at(T1)));
    const left = await names(w);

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
    const w = await world('memory');
    const p = await projectWith(w, [`schemas/${entryStem}.json`]);
    const made = ok(await createSchema({ adapter: w.a, project: p }, title, at(T1))).project;

    expect(made.manifest.schemas[1]!.file).not.toBe(`schemas/${title}.json`);
  });
  it(`[disk] entry "schemas/${entryStem}.json": creating "${title}" leaves the first schema's file as it was`, async () => {
    const w = await world('disk');
    const p = await projectWith(w, [`schemas/${entryStem}.json`]);
    const first = path.join(w.schemas, `${entryStem}.json`);
    const textBefore = await fs.readFile(first, 'utf8');
    const made = ok(await createSchema({ adapter: w.a, project: p }, title, at(T1))).project;
    const textAfter = await fs.readFile(first, 'utf8');

    expect({
      file: made.manifest.schemas[1]!.file === `schemas/${title}.json`,
      same: textAfter === textBefore,
    }).toEqual({ file: false, same: true });
  });
});

describe('R2-O observation (safe side of (H)): dotless i folds in the key, not on APFS', () => {
  it('[memory] live "schemas/dı.json", delete "schemas/di": di.contracts.json is kept (removes less)', async () => {
    const w = await world('memory');
    const p = await projectWith(w, ['schemas/di', 'schemas/dı.json', 'schemas/dz.json']);
    const [di, , dz] = p.manifest.schemas.map((s) => s.id) as [string, string, string];

    await put(w, 'di.contracts.json', cText(di));
    await put(w, 'dz.contracts.json', cText(dz));
    await expectNameKeepsAtDelete(w.a, p, di, w.a.join(w.schemas, 'di.contracts.json'));
    const next = ok(await deleteSchema({ adapter: w.a, project: p }, di, at(T1)));

    // control: a name that folds onto nothing goes with its schema
    ok(await deleteSchema({ adapter: w.a, project: next }, dz, at(T1)));
    expect((await names(w)).filter((n) => n.includes('.contracts.'))).toEqual([
      'di.contracts.json',
    ]);
  });
});

// Cases where only one place of the rule can save the file (added after plants p4-p6 stayed green on the cases above).
describe.each([
  ['sharp s', 'ß', 'ss'],
  ['long s', 'ſ', 's'],
] as const)('R2-P single place of the rule, %s', (_label, x, y) => {
  it(`[memory] freeSchemaStem: schema file "schemas/e${x}.json" on disk, no entry: "e${y}" gets another file`, async () => {
    const w = await world('memory');
    const p = await projectWith(w, []);

    await put(w, `e${x}.json`, '{}');
    const made = ok(await createSchema({ adapter: w.a, project: p }, `e${y}`, at(T1))).project;

    expect(made.manifest.schemas[0]!.file).not.toBe(`schemas/e${y}.json`);
  });
  it(`[memory] the open: "schemas/f${x}.json" on disk, no entry: "f${y}.contracts.json" is kept (3.2.2 X.json exists)`, async () => {
    const w = await world('memory');

    await projectWith(w, []);
    await put(w, `f${x}.json`, '{}');
    await put(w, `f${y}.contracts.json`, cText('gone'));
    ok(await openProject(w.a, w.dir));
    expect(await names(w)).toContain(`f${y}.contracts.json`);
  });
  it(`[memory] placeOf: entry "schemas/g${x}.contracts.json" is a schema file; C of "schemas/g${y}.json" is refused`, async () => {
    const w = await world('memory');
    const p = await projectWith(w, [`schemas/g${x}.contracts.json`, `schemas/g${y}.json`]);
    const r = await loadContracts({ adapter: w.a, project: p }, p.manifest.schemas[1]!.id);

    expect(r.ok ? 'ok' : (r.error as { code: string }).code).toBe('contracts_path_conflict');
  });
});
