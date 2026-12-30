// SSD-497 recheck 1 (tester a6bc1b5b84087b005, T-full): cases for return 1 of SSD-465, decisions (A)-(G) of the lead.
// Expectations come from the lead's decisions in the SSD-465 feed, 3.2.2, С-09/С-21 and hand-written names;
// never from the code under test.
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import type { Project } from '@/common/types/storage/project';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import {
  createProject,
  createSchema,
  deleteSchema,
  loadContracts,
  openProject,
  saveContracts,
} from '@/storage/projects';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { createBackend, type Backend } from '@tests/storage/support';
import { foldsNames, mustFold } from './fs-folds';
import { expectNameKeepsAtDelete, expectNameKeepsAtOpen } from './held-by-name';

const T0 = '2026-01-01T00:00:00.000Z';
const T1 = '2026-12-18T10:20:30.456Z';
const STAMP = '20261218T102030Z';
const at = (iso: string) => ({ now: () => new Date(iso) });
const NFC = 'café';
const NFD = 'café';

function ok<T>(r: { ok: true; value: T } | { ok: false; error: unknown }): T {
  if (!r.ok) {
    throw new Error(`expected ok, got ${JSON.stringify(r.error)}`);
  }

  return r.value;
}

function errOf(r: { ok: boolean }): { code: string; path?: string; schemaId?: string } {
  if (r.ok) {
    throw new Error(`expected error, got ${JSON.stringify(r)}`);
  }

  return (r as unknown as { error: { code: string } }).error;
}

const cText = (schemaId: string, version = 1) =>
  `{\n  "formatVersion": ${version},\n  "schemaId": ${JSON.stringify(schemaId)},\n  "edges": {\n    "e_1": [\n      {\n        "id": "c_1",\n        "form": "http",\n        "method": "GET",\n        "path": "/x"\n      }\n    ]\n  }\n}\n`;
const docOf = (schemaId: string) => ({ formatVersion: 1 as const, schemaId, edges: {} });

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

/** Schemas created through the product, then their `file` rewritten by hand (as a person or an agent would). */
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

const names = async (w: World) => (await w.a.list(w.schemas)).map((e) => e.name).sort();
const put = (w: World, name: string, text: string) =>
  w.a.writeText(w.a.join(w.schemas, name), text);

describe('R-A deleteSchema: a C held by a live schema stays (A)+(E)', () => {
  for (const kind of ['memory', 'disk'] as const) {
    it(`[${kind}] R-A1 delete "schemas/foo", live "schemas/foo.json": foo.contracts.json stays, still ours`, async () => {
      const w = await world(kind);
      const p = await projectWith(w, ['schemas/foo', 'schemas/foo.json']);
      const live = p.manifest.schemas[1]!.id;

      await put(w, 'foo.contracts.json', cText(live));
      const file = w.a.join(w.schemas, 'foo.contracts.json');

      await expectNameKeepsAtDelete(w.a, p, p.manifest.schemas[0]!.id, file);
      const after = ok(
        await deleteSchema({ adapter: w.a, project: p }, p.manifest.schemas[0]!.id, at(T1)),
      );

      expect(await names(w)).toEqual(['foo.contracts.json', 'foo.json']);
      expect(ok(await loadContracts({ adapter: w.a, project: after }, live)).kind).toBe('ours');
    });
    it(`[${kind}] R-A1n control: delete "schemas/foo.json" with no other holder removes its C`, async () => {
      const w = await world(kind);
      const p = await projectWith(w, ['schemas/foo.json', 'schemas/bar.json']);

      await put(w, 'foo.contracts.json', cText(p.manifest.schemas[0]!.id));
      ok(await deleteSchema({ adapter: w.a, project: p }, p.manifest.schemas[0]!.id, at(T1)));
      expect(await names(w)).toEqual(['bar.json']);
    });
  }

  it('[memory] R-A2 case: live "schemas/FOO.json", delete "schemas/foo" -> foo.contracts.json stays', async () => {
    const w = await world('memory');
    const p = await projectWith(w, ['schemas/foo', 'schemas/FOO.json']);

    await put(w, 'foo.contracts.json', cText(p.manifest.schemas[1]!.id));
    const file = w.a.join(w.schemas, 'foo.contracts.json');

    await expectNameKeepsAtDelete(w.a, p, p.manifest.schemas[0]!.id, file);
    ok(await deleteSchema({ adapter: w.a, project: p }, p.manifest.schemas[0]!.id, at(T1)));
    expect((await names(w)).includes('foo.contracts.json')).toBe(true);
  });
  it('[memory] R-A3 Unicode: live NFC "schemas/café.json", delete NFD "schemas/café" -> NFD C stays', async () => {
    const w = await world('memory');
    const p = await projectWith(w, [`schemas/${NFD}`, `schemas/${NFC}.json`]);

    await put(w, `${NFD}.contracts.json`, cText(p.manifest.schemas[1]!.id));
    const file = w.a.join(w.schemas, `${NFD}.contracts.json`);

    await expectNameKeepsAtDelete(w.a, p, p.manifest.schemas[0]!.id, file);
    ok(await deleteSchema({ adapter: w.a, project: p }, p.manifest.schemas[0]!.id, at(T1)));
    expect((await names(w)).includes(`${NFD}.contracts.json`)).toBe(true);
  });
});

const CAFE = [`${NFC}.contracts.json`, `${NFD}.contracts.json`] as const;
const LONG_S = ['ſ.contracts.json', 's.contracts.json'] as const;

describe('R-E the open leaves C under any spelling of the name (E)', () => {
  // SSD-761: a store that tells the two spellings apart (ext4; the memory one always) has no C for the schema, and the
  // file with the other spelling still must not be removed (3.2.2, the safe side of the key).
  for (const kind of ['memory', 'disk'] as const) {
    it(`[${kind}] R-E1 entry NFC, C written with an NFD name: ours before and after open (absent where the names differ), never removed`, async () => {
      const w = await world(kind);
      const folds = await foldsNames(w.a, w.schemas, ...CAFE);
      const p = await projectWith(w, [`schemas/${NFC}.json`]);
      const id = p.manifest.schemas[0]!.id;

      await put(w, `${NFD}.contracts.json`, cText(id));
      expect(ok(await loadContracts({ adapter: w.a, project: p }, id)).kind).toBe(
        folds ? 'ours' : 'absent',
      );
      ok(await openProject(w.a, w.dir));
      expect(ok(await loadContracts({ adapter: w.a, project: p }, id)).kind).toBe(
        folds ? 'ours' : 'absent',
      );
      expect(await w.a.readText(w.a.join(w.schemas, `${NFD}.contracts.json`))).toBe(cText(id));
      await expectNameKeepsAtOpen(w.a, w.dir, w.a.join(w.schemas, `${NFD}.contracts.json`));
    });
  }

  it('[disk] control: the probe of the NFC and NFD names tells what the disk does (macOS default: one name)', async () => {
    const w = await world('disk');

    expect(await foldsNames(w.a, w.schemas, ...CAFE)).toBe(await mustFold(w.schemas, ...CAFE));
  });
  it('[memory] R-E2 entry NFC, file C named NFD (distinct strings in memory): kept', async () => {
    const w = await world('memory');
    const p = await projectWith(w, [`schemas/${NFC}.json`]);

    await put(w, `${NFD}.contracts.json`, cText(p.manifest.schemas[0]!.id));
    ok(await openProject(w.a, w.dir));
    expect((await names(w)).includes(`${NFD}.contracts.json`)).toBe(true);
    await expectNameKeepsAtOpen(w.a, w.dir, w.a.join(w.schemas, `${NFD}.contracts.json`));
  });

  for (const kind of ['memory', 'disk'] as const) {
    it(`[${kind}] R-E2n an NFD-named C with no live entry stays too (SSD-804)`, async () => {
      const w = await world(kind);
      const p = await projectWith(w, ['schemas/live.json']);

      await put(w, `${NFD}.contracts.json`, cText('gone-id'));
      await put(w, 'live.contracts.json', cText(p.manifest.schemas[0]!.id));
      ok(await openProject(w.a, w.dir));
      expect(await names(w)).toEqual(
        [`${NFD}.contracts.json`, 'live.contracts.json', 'live.json'].sort(),
      );
      expect(await w.a.readText(w.a.join(w.schemas, `${NFD}.contracts.json`))).toBe(
        cText('gone-id'),
      );
      await expectNameKeepsAtOpen(w.a, w.dir, w.a.join(w.schemas, 'live.contracts.json'));
    });
  }
});

describe('R-D createSchema never takes a name whose C a live entry holds (D)', () => {
  for (const held of ['schemas/orders', 'schemas/ORDERS']) {
    it(`R-D1 entry "${held}" -> new "Orders" is not schemas/orders.json`, async () => {
      const w = await world('memory');
      let p = await projectWith(w, [held]);

      p = ok(await createSchema({ adapter: w.a, project: p }, 'Orders', at(T1))).project;
      expect(p.manifest.schemas[1]!.file).toBe('schemas/orders-2.json');
    });
  }

  it('R-D1n control: unrelated entry -> new "Orders" is schemas/orders.json', async () => {
    const w = await world('memory');
    let p = await projectWith(w, ['schemas/billing.json']);

    p = ok(await createSchema({ adapter: w.a, project: p }, 'Orders', at(T1))).project;
    expect(p.manifest.schemas[1]!.file).toBe('schemas/orders.json');
  });
});

async function scripted() {
  const inner = new MemoryStorage();
  const st = new ScriptedStorage(inner);

  await inner.mkdir('/w');
  let p = ok(await createProject(st, { root: '/w', name: 'P' }, at(T0)));

  p = ok(await createSchema({ adapter: st, project: p }, 'A', at(T0))).project;
  p = ok(await createSchema({ adapter: st, project: p }, 'B', at(T0))).project;
  const [a, b] = p.manifest.schemas.map((s) => s.id) as [string, string];

  return { inner, st, p, a, b, cA: '/w/p/schemas/a.contracts.json', pj: '/w/p/project.json' };
}

describe('R-B saveContracts refuses a document of another schema (B)', () => {
  for (const base of [{ kind: 'ours' }, { kind: 'absent' }] as const) {
    it(`R-B1 base ${base.kind}: schema_mismatch, no read, no write, bytes the same`, async () => {
      const { inner, st, p, a, b, cA, pj } = await scripted();

      await inner.writeText(cA, cText(a));
      const pjBefore = await inner.readText(pj);

      st.log.length = 0;
      const e = errOf(
        await saveContracts(
          { adapter: st, project: p },
          { schemaId: a, doc: docOf(b), base },
          at(T1),
        ),
      );

      expect(e.code).toBe('schema_mismatch');
      expect(st.log).toEqual([]);
      expect(await inner.readText(cA)).toBe(cText(a));
      expect(await inner.readText(pj)).toBe(pjBefore);
    });
  }

  it('R-B1n control: matching ids write', async () => {
    const { inner, st, p, a, cA } = await scripted();

    ok(
      await saveContracts(
        { adapter: st, project: p },
        { schemaId: a, doc: docOf(a), base: { kind: 'ours' } },
        at(T1),
      ),
    );
    expect(JSON.parse(await inner.readText(cA)).schemaId).toBe(a);
  });
});

describe('R-C a NEWER file that appeared is never copied over nor replaced (C)+(F)', () => {
  const cases = [
    { base: { kind: 'absent' } as const, label: 'absent' },
    { base: { kind: 'leftover', ownerId: 'gone' } as const, label: 'leftover' },
  ];

  for (const { base, label } of cases) {
    it(`R-C1/C2 base ${label}, formatVersion 2 appeared -> newer_version; no .bak; C and project.json the same`, async () => {
      const { inner, st, p, a, cA, pj } = await scripted();
      const newer = cText(a, 2);

      await inner.writeText(cA, newer);
      const pjBefore = await inner.readText(pj);
      const listBefore = (await inner.list('/w/p/schemas')).map((e) => e.name).sort();
      const e = errOf(
        await saveContracts(
          { adapter: st, project: p },
          { schemaId: a, doc: docOf(a), base },
          at(T1),
        ),
      );

      expect(e.code).toBe('newer_version');
      expect(await inner.readText(cA)).toBe(newer);
      expect(await inner.readText(pj)).toBe(pjBefore);
      expect((await inner.list('/w/p/schemas')).map((e) => e.name).sort()).toEqual(listBefore);
    });
  }

  it('R-C1b newer file with an otherwise broken body (edges is an array) is still never replaced', async () => {
    const { inner, st, p, a, cA } = await scripted();
    const newer = `{"formatVersion":2,"schemaId":${JSON.stringify(a)},"edges":[]}`;

    await inner.writeText(cA, newer);
    const r = await saveContracts(
      { adapter: st, project: p },
      { schemaId: a, doc: docOf(a), base: { kind: 'absent' } },
      at(T1),
    );

    expect(r.ok).toBe(false);
    expect(await inner.readText(cA)).toBe(newer);
    expect((await inner.list('/w/p/schemas')).some((e) => e.name.endsWith('.bak.json'))).toBe(
      false,
    );
  });
  it('R-C3 boundary: base absent, own version 1 appeared -> copy (byte for byte) at -less name, then write (С-21)', async () => {
    const { inner, st, p, a, cA } = await scripted();
    const own = cText(a, 1);

    await inner.writeText(cA, own);
    const r = ok(
      await saveContracts(
        { adapter: st, project: p },
        { schemaId: a, doc: docOf(a), base: { kind: 'absent' } },
        at(T1),
      ),
    );

    expect(r.aside).toBe(`/w/p/schemas/a.contracts.${STAMP}.bak.json`);
    expect(await inner.readText(r.aside!)).toBe(own);
    expect(await inner.readText(cA)).not.toBe(own);
  });
  it('R-C3b base leftover, a file of ANOTHER (gone) owner at version 1 appeared -> copy then write', async () => {
    const { inner, st, p, a, cA } = await scripted();
    const other = cText('someone-else', 1);

    await inner.writeText(cA, other);
    const r = ok(
      await saveContracts(
        { adapter: st, project: p },
        { schemaId: a, doc: docOf(a), base: { kind: 'leftover', ownerId: 'gone' } },
        at(T1),
      ),
    );

    expect(await inner.readText(r.aside!)).toBe(other);
  });
});

describe('R-S long s (catalog 6): APFS folds U+017F to s, the key NFC+toLowerCase does not', () => {
  it('[disk] probe: entry "schemas/ſ.json", C stored as "s.contracts.json" is read as ours (absent where the disk tells the names apart); open must keep it', async () => {
    const w = await world('disk');
    const folds = await foldsNames(w.a, w.schemas, ...LONG_S);
    const p = await projectWith(w, ['schemas/ſ.json']);
    const id = p.manifest.schemas[0]!.id;
    const c = path.join(w.schemas, 's.contracts.json');

    await fs.writeFile(c, cText(id));
    const before = ok(await loadContracts({ adapter: w.a, project: p }, id)).kind;

    ok(await openProject(w.a, w.dir));
    const after = ok(await loadContracts({ adapter: w.a, project: p }, id)).kind;

    expect({ before, after }).toEqual(
      folds ? { before: 'ours', after: 'ours' } : { before: 'absent', after: 'absent' },
    );
    expect(await fs.readFile(c, 'utf8')).toBe(cText(id));
  });
  it('[disk] control: the probe of "ſ" and "s" tells what the disk does (macOS default: one name)', async () => {
    const w = await world('disk');

    expect(await foldsNames(w.a, w.schemas, ...LONG_S)).toBe(await mustFold(w.schemas, ...LONG_S));
  });
});
