// SSD-497 (tester, T-full): independent cases for CT-06 (SSD-465). Expectations come from epic-plan ## CT-06,
// architecture 3.2.2 / 3.2.5 / 3.2.6 / 7.6 and hand-computed names; never from the code under test.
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
  saveSchema,
  setAsideContracts,
} from '@/storage/projects';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { createBackend, type Backend } from '@tests/storage/support';
import { expectNameKeepsAtDelete, expectNameKeepsAtOpen } from './held-by-name';

const T0 = '2026-01-01T00:00:00.000Z';
const T1 = '2026-12-18T10:20:30.456Z';
// hand-computed from T1 by 3.2.2: <YYYYMMDDTHHmmssZ>, UTC, no colons
const STAMP = '20261218T102030Z';
const at = (iso: string) => ({ now: () => new Date(iso) });

function ok<T>(r: { ok: true; value: T } | { ok: false; error: unknown }): T {
  if (!r.ok) {
    throw new Error(`expected ok, got ${JSON.stringify(r.error)}`);
  }

  return r.value;
}

function err(r: { ok: boolean; error?: { code: string } } & object): {
  code: string;
  path?: string;
  ownerName?: string;
} {
  if ((r as { ok: boolean }).ok) {
    throw new Error(`expected error, got ${JSON.stringify(r)}`);
  }

  return (r as unknown as { error: { code: string; path?: string; ownerName?: string } }).error;
}

const cText = (schemaId: string, extra = '') =>
  `{\n  "formatVersion": 1,\n  "schemaId": ${JSON.stringify(schemaId)},\n  "edges": {\n    "e_1": [\n      {\n        "id": "c_1",\n        "form": "http",\n        "method": "GET",\n        "path": "/x${extra}"\n      }\n    ]\n  }\n}\n`;

interface World {
  b: Backend;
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

async function world(
  kind: 'memory' | 'disk',
  wrap?: (s: StorageAdapter) => StorageAdapter,
): Promise<World> {
  const b = await createBackend(kind, wrap);

  worlds.push(b);
  const p = ok(await createProject(b.adapter, { root: b.root, name: 'Proj' }, at(T0)));

  return { b, a: b.adapter, dir: p.dir, schemas: b.adapter.join(p.dir, 'schemas') };
}

async function manifest(
  w: World,
): Promise<{ schemas: Array<Record<string, unknown>> } & Record<string, unknown>> {
  return JSON.parse(await w.a.readText(w.a.join(w.dir, 'project.json')));
}

async function writeManifestRaw(w: World, m: unknown): Promise<void> {
  await w.a.writeText(w.a.join(w.dir, 'project.json'), JSON.stringify(m, null, 2) + '\n');
}

/** Adds schemas through the product, then rewrites their `file` fields by hand (as a person or agent would). */
async function projectWith(
  w: World,
  files: string[],
  writeS: boolean[] = files.map(() => true),
): Promise<Project> {
  let p = ok(await openProject(w.a, w.dir));

  for (let i = 0; i < files.length; i++) {
    p = ok(await createSchema({ adapter: w.a, project: p }, `S${i}`, at(T0))).project;
  }

  const m = await manifest(w);

  for (let i = 0; i < files.length; i++) {
    const old = m.schemas[i]!.file as string;
    const text = await w.a.readText(w.a.join(w.dir, old));

    await w.a.remove(w.a.join(w.dir, old));
    m.schemas[i]!.file = files[i];

    if (writeS[i]) {
      const segs = files[i]!.split('/');

      if (segs.length > 2) {
        await w.a.mkdir(w.a.join(w.dir, ...segs.slice(0, -1)));
      }

      await w.a.writeText(w.a.join(w.dir, ...segs), text);
    }
  }

  await writeManifestRaw(w, m);

  return ok(await openProject(w.a, w.dir));
}

const names = async (w: World, dir = w.schemas) => (await w.a.list(dir)).map((e) => e.name).sort();
const put = (w: World, name: string, text: string) =>
  w.a.writeText(w.a.join(w.schemas, name), text);

for (const kind of ['memory', 'disk'] as const) {
  describe(`[${kind}] K6 openProject leaves every contracts file (3.2.2, SSD-804)`, () => {
    it('K6.1 C of a schema that is not in the project (no entry, no X.json) stays whole, live schema C too', async () => {
      const w = await world(kind);
      const p = await projectWith(w, ['schemas/live.json']);

      await put(w, 'gone.contracts.json', cText('sch_gone'));
      await put(w, 'live.contracts.json', cText(p.manifest.schemas[0]!.id));
      ok(await openProject(w.a, w.dir));
      expect(await names(w)).toEqual(['gone.contracts.json', 'live.contracts.json', 'live.json']);
      expect(await w.a.readText(w.a.join(w.schemas, 'gone.contracts.json'))).toBe(
        cText('sch_gone'),
      );
      await expectNameKeepsAtOpen(w.a, w.dir, w.a.join(w.schemas, 'live.contracts.json'));
    });
    it('K6.2 (a) only the exact suffix: .bak.json copies and look-alikes stay', async () => {
      const w = await world(kind);

      await projectWith(w, []);
      const keep = [
        `x.contracts.${STAMP}.bak.json`,
        `x.contracts.${STAMP}-2.bak.json`,
        'x.contracts.json.bak',
        'x.contracts.jsonx',
        'x.contract.json',
      ];

      for (const n of keep) {
        await put(w, n, 'k');
      }

      ok(await openProject(w.a, w.dir));
      expect(await names(w)).toEqual([...keep].sort());
    });
    it('K6.3 (b) a file an entry points at stays, also in another case (Gherkin 2)', async () => {
      const w = await world(kind);

      await projectWith(
        w,
        ['schemas/foo.contracts.json', 'schemas/BAR.Contracts.json'],
        [true, false],
      );
      await put(w, 'bar.contracts.json', cText('sch_x'));
      ok(await openProject(w.a, w.dir));
      expect(await names(w)).toEqual(['bar.contracts.json', 'foo.contracts.json']);
    });
    it('K6.4 (c) contractsFileOf of an entry: entry "schemas/foo" (no .json) and "schemas/Baz" keep their C', async () => {
      const w = await world(kind);

      await projectWith(w, ['schemas/foo', 'schemas/Baz']);
      await put(w, 'foo.contracts.json', cText('sch_foo'));
      await put(w, 'baz.contracts.json', cText('sch_baz'));
      ok(await openProject(w.a, w.dir));
      expect(await names(w)).toEqual(['Baz', 'baz.contracts.json', 'foo', 'foo.contracts.json']);
    });
    it('K6.5 (d) an entry points at X.json whose file is missing: C stays', async () => {
      const w = await world(kind);

      await projectWith(w, ['schemas/lost.json'], [false]);
      await put(w, 'lost.contracts.json', cText('sch_lost'));
      ok(await openProject(w.a, w.dir));
      expect(await names(w)).toEqual(['lost.contracts.json']);
    });
    it('K6.6 (e) X.json on disk without an entry: both stay', async () => {
      const w = await world(kind);

      await projectWith(w, []);
      await put(w, 'stray.json', '{}');
      await put(w, 'stray.contracts.json', cText('sch_stray'));
      ok(await openProject(w.a, w.dir));
      expect(await names(w)).toEqual(['stray.contracts.json', 'stray.json']);
    });
    it('K6.9 case: entry "schemas/Foo.json" keeps "foo.contracts.json"; S file "QUX.JSON" without entry keeps "qux.contracts.json"', async () => {
      const w = await world(kind);

      await projectWith(w, ['schemas/Foo.json'], [false]);
      await put(w, 'foo.contracts.json', cText('sch_foo'));
      await put(w, 'QUX.JSON', '{}');
      await put(w, 'qux.contracts.json', cText('sch_q'));
      ok(await openProject(w.a, w.dir));
      expect(await names(w)).toEqual(['QUX.JSON', 'foo.contracts.json', 'qux.contracts.json']);
    });
    it('K6.10 prototype names: nothing is removed, no throw', async () => {
      const w = await world(kind);

      await projectWith(w, ['schemas/constructor.json']);
      await put(w, 'constructor.contracts.json', cText('sch_c'));
      await put(w, '__proto__.contracts.json', cText('sch_p'));
      await put(w, 'toString.contracts.json', cText('sch_t'));
      ok(await openProject(w.a, w.dir));
      expect(await names(w)).toEqual([
        '__proto__.contracts.json',
        'constructor.contracts.json',
        'constructor.json',
        'toString.contracts.json',
      ]);
    });
    it('K6.7 nested: C of a live nested schema stays; C of a deleted nested schema is not touched by the top-level rule', async () => {
      const w = await world(kind);

      await projectWith(w, ['schemas/sub/foo.json']);
      await w.a.writeText(w.a.join(w.schemas, 'sub', 'foo.contracts.json'), cText('sch_f'));
      await w.a.writeText(w.a.join(w.schemas, 'sub', 'bar.contracts.json'), cText('sch_b'));
      ok(await openProject(w.a, w.dir));
      expect(await names(w, w.a.join(w.schemas, 'sub'))).toEqual([
        'bar.contracts.json',
        'foo.contracts.json',
        'foo.json',
      ]);
    });
    it('K6.12 temp file of a C write is removed on open (С-02)', async () => {
      const w = await world(kind);

      await projectWith(w, ['schemas/a.json']);
      await put(w, '.a.contracts.json.abc123.tmp', 'partial');
      ok(await openProject(w.a, w.dir));
      expect(await names(w)).toEqual(['a.json']);
    });
  });

  describe(`[${kind}] K8 deleteSchema`, () => {
    it('K8.1 removes S and C; other files stay', async () => {
      const w = await world(kind);
      const p = await projectWith(w, ['schemas/a.json', 'schemas/b.json']);

      await put(w, 'a.contracts.json', cText(p.manifest.schemas[0]!.id));
      await put(w, 'b.contracts.json', cText(p.manifest.schemas[1]!.id));
      await put(w, `a.contracts.${STAMP}.bak.json`, 'copy');
      ok(await deleteSchema({ adapter: w.a, project: p }, p.manifest.schemas[0]!.id, at(T1)));
      expect(await names(w)).toEqual([
        `a.contracts.${STAMP}.bak.json`,
        'b.contracts.json',
        'b.json',
      ]);
    });
    it('K8.3 С-20: deleting schema "a" never removes "a.contracts.json" that is the file of schema "c"', async () => {
      const w = await world(kind);
      const p = await projectWith(w, ['schemas/a.json', 'schemas/a.contracts.json']);
      const file = w.a.join(w.schemas, 'a.contracts.json');

      await expectNameKeepsAtDelete(w.a, p, p.manifest.schemas[0]!.id, file);
      ok(await deleteSchema({ adapter: w.a, project: p }, p.manifest.schemas[0]!.id, at(T1)));
      expect(await names(w)).toEqual(['a.contracts.json']);
    });
  });
}

describe('K8.2 deleteSchema: a failed C removal does not fail the delete; C stays for good', () => {
  it('memory, ScriptedStorage fails remove of *.contracts.json', async () => {
    const inner = new MemoryStorage();
    const st = new ScriptedStorage(inner);

    await inner.mkdir('/w');
    let p = ok(await createProject(st, { root: '/w', name: 'P' }, at(T0)));

    p = ok(await createSchema({ adapter: st, project: p }, 'A', at(T0))).project;
    const id = p.manifest.schemas[0]!.id;

    await inner.writeText('/w/p/schemas/a.contracts.json', cText(id));
    st.failOn('remove', { match: (target: string) => target.endsWith('.contracts.json') });
    const r = await deleteSchema({ adapter: st, project: p }, id, at(T1));

    expect(r.ok).toBe(true);
    expect((await inner.list('/w/p/schemas')).map((e) => e.name)).toEqual(['a.contracts.json']);
    const pm = JSON.parse(await inner.readText('/w/p/project.json'));

    expect(pm.schemas).toEqual([]);
    ok(await openProject(inner, '/w/p'));
    expect((await inner.list('/w/p/schemas')).map((e) => e.name)).toEqual(['a.contracts.json']);
    expect(await inner.readText('/w/p/schemas/a.contracts.json')).toBe(cText(id));
  });
});

describe('K7 createSchema does not hand out a name taken by a C or an entry', () => {
  it('K7.1 C on disk (written after open) blocks "untitled"-like name; K7.3 case-insensitive', async () => {
    const w = await world('memory');
    let p = await projectWith(w, []);

    await put(w, 'orders.contracts.json', cText('sch_x'));
    await put(w, 'Billing.Contracts.JSON', cText('sch_y'));
    p = ok(await createSchema({ adapter: w.a, project: p }, 'Orders', at(T1))).project;
    p = ok(await createSchema({ adapter: w.a, project: p }, 'Billing', at(T1))).project;
    expect(p.manifest.schemas.map((e) => e.file)).toEqual([
      'schemas/orders-2.json',
      'schemas/billing-2.json',
    ]);
  });
  it('K7.2 an entry pointing at schemas/orders.contracts.json blocks "orders"', async () => {
    const w = await world('memory');
    let p = await projectWith(w, ['schemas/orders.contracts.json']);

    p = ok(await createSchema({ adapter: w.a, project: p }, 'Orders', at(T1))).project;
    expect(p.manifest.schemas[1]!.file).toBe('schemas/orders-2.json');
  });
  it('K7.4 / K10.1 creating and saving a schema writes no contracts file (FR-96, В-2)', async () => {
    const w = await world('memory');
    let p = await projectWith(w, []);
    const c = ok(await createSchema({ adapter: w.a, project: p }, 'Orders', at(T1)));

    p = c.project;
    ok(await saveSchema({ adapter: w.a, project: p }, c.schema, at(T1)));
    expect(await names(w)).toEqual(['orders.json']);
  });
});

describe('K3 loadContracts outcomes and file untouched', () => {
  async function one() {
    const w = await world('memory');
    const p = await projectWith(w, ['schemas/a.json', 'schemas/b.json']);

    return {
      w,
      p,
      idA: p.manifest.schemas[0]!.id,
      idB: p.manifest.schemas[1]!.id,
      cA: w.a.join(w.schemas, 'a.contracts.json'),
    };
  }

  it('K3.1–K3.4 ours / absent / leftover / foreign', async () => {
    const { w, p, idA, idB, cA } = await one();

    expect(ok(await loadContracts({ adapter: w.a, project: p }, idA))).toEqual({ kind: 'absent' });
    await w.a.writeText(cA, cText(idA));
    const o = ok(await loadContracts({ adapter: w.a, project: p }, idA));

    expect(o.kind).toBe('ours');
    await w.a.writeText(cA, cText('sch_gone'));
    expect(ok(await loadContracts({ adapter: w.a, project: p }, idA))).toEqual({
      kind: 'leftover',
      ownerId: 'sch_gone',
    });
    await w.a.writeText(cA, cText(idB));
    expect(ok(await loadContracts({ adapter: w.a, project: p }, idA))).toEqual({
      kind: 'foreign',
      ownerId: idB,
    });
  });
  const corrupt: Array<[string, string]> = [
    ['not json', '{не json'],
    ['wrong shape (edges array)', '{"formatVersion":1,"schemaId":"X","edges":[]}'],
    ['__proto__ top', '{"formatVersion":1,"schemaId":"X","edges":{},"__proto__":{"a":1}}'],
    ['__proto__ as edge id', '{"formatVersion":1,"schemaId":"X","edges":{"__proto__":[]}}'],
    [
      'file of another kind (a schema file)',
      '{"formatVersion":1,"id":"X","name":"n","nodes":[],"edges":[]}',
    ],
    ['formatVersion "1" string', '{"formatVersion":"1","schemaId":"X","edges":{}}'],
    ['formatVersion 0', '{"formatVersion":0,"schemaId":"X","edges":{}}'],
  ];

  for (const [label, text] of corrupt) {
    it(`K3.5 corrupt: ${label} -> corrupt with the path; bytes unchanged`, async () => {
      const { w, p, idA, cA } = await one();
      const t = text.replace(/"X"/g, JSON.stringify(idA));

      await w.a.writeText(cA, t);
      const e = err(await loadContracts({ adapter: w.a, project: p }, idA));

      expect(e.code).toBe('corrupt');
      expect(e.path).toBe(cA);
      expect(await w.a.readText(cA)).toBe(t);
    });
  }

  it('K3.6 newer_version at 2; boundary: 1 is ours', async () => {
    const { w, p, idA, cA } = await one();

    await w.a.writeText(cA, `{"formatVersion":2,"schemaId":${JSON.stringify(idA)},"edges":{}}`);
    expect(err(await loadContracts({ adapter: w.a, project: p }, idA)).code).toBe('newer_version');
    await w.a.writeText(cA, `{"formatVersion":1,"schemaId":${JSON.stringify(idA)},"edges":{}}`);
    expect(ok(await loadContracts({ adapter: w.a, project: p }, idA)).kind).toBe('ours');
  });
  it('K3.8 conflict (case variant entry) -> contracts_path_conflict with ownerName, no read at all', async () => {
    const inner = new MemoryStorage();
    const st = new ScriptedStorage(inner);

    await inner.mkdir('/w');
    let p = ok(await createProject(st, { root: '/w', name: 'P' }, at(T0)));

    p = ok(await createSchema({ adapter: st, project: p }, 'A', at(T0))).project;
    ok(await createSchema({ adapter: st, project: p }, 'Holder', at(T0)));
    const m = JSON.parse(await inner.readText('/w/p/project.json'));

    m.schemas[1].file = 'schemas/A.Contracts.JSON';
    await inner.writeText('/w/p/schemas/A.Contracts.JSON', '{}');
    await inner.writeText('/w/p/project.json', JSON.stringify(m));
    p = ok(await openProject(st, '/w/p'));
    st.log.length = 0;
    const id = p.manifest.schemas[0]!.id;
    const e1 = err(await loadContracts({ adapter: st, project: p }, id));
    const e2 = err(
      await saveContracts(
        { adapter: st, project: p },
        {
          schemaId: id,
          doc: { formatVersion: 1, schemaId: id, edges: {} },
          base: { kind: 'absent' },
        },
        at(T1),
      ),
    );
    const e3 = err(await setAsideContracts({ adapter: st, project: p }, id, at(T1)));

    for (const e of [e1, e2, e3]) {
      expect(e.code).toBe('contracts_path_conflict');
      expect(e.ownerName).toBe('Holder');
    }

    const touchedC = st.log.filter((c) => JSON.stringify(c).toLowerCase().includes('contracts'));

    expect(touchedC).toEqual([]);
    expect(await inner.readText('/w/p/schemas/A.Contracts.JSON')).toBe('{}');
  });
});

describe('K4 saveContracts base and copy (С-21)', () => {
  async function one() {
    const inner = new MemoryStorage();
    const st = new ScriptedStorage(inner);

    await inner.mkdir('/w');
    let p = ok(await createProject(st, { root: '/w', name: 'P' }, at(T0)));

    p = ok(await createSchema({ adapter: st, project: p }, 'A', at(T0))).project;
    p = ok(await createSchema({ adapter: st, project: p }, 'B', at(T0))).project;

    return {
      inner,
      st,
      p,
      idA: p.manifest.schemas[0]!.id,
      idB: p.manifest.schemas[1]!.id,
      cA: '/w/p/schemas/a.contracts.json',
    };
  }

  const doc = (id: string) => ({
    formatVersion: 1 as const,
    schemaId: id,
    edges: { e_9: [{ id: 'c_9', form: 'generic' }] },
  });

  it('Gherkin 3: absent base, file appeared -> copy with old text, aside = copy path, C written, updatedAt', async () => {
    const { inner, st, p, idA, cA } = await one();
    const old = cText(idA, '-appeared');

    await inner.writeText(cA, old);
    const r = ok(
      await saveContracts(
        { adapter: st, project: p },
        { schemaId: idA, doc: doc(idA), base: { kind: 'absent' } },
        at(T1),
      ),
    );
    const copy = `/w/p/schemas/a.contracts.${STAMP}.bak.json`;

    expect(r.aside).toBe(copy);
    expect(await inner.readText(copy)).toBe(old);
    expect(await inner.readText(cA)).toContain('"c_9"');
    const m = JSON.parse(await inner.readText('/w/p/project.json'));

    expect(m.updatedAt).toBe(T1);
    expect(m.schemas[0].updatedAt).toBe(T1);
    expect(m.schemas[1].updatedAt).not.toBe(T1);
  });
  it('absent base and still absent -> no copy, aside null', async () => {
    const { inner, st, p, idA } = await one();
    const r = ok(
      await saveContracts(
        { adapter: st, project: p },
        { schemaId: idA, doc: doc(idA), base: { kind: 'absent' } },
        at(T1),
      ),
    );

    expect(r.aside).toBeNull();
    expect((await inner.list('/w/p/schemas')).map((e) => e.name).sort()).toEqual([
      'a.contracts.json',
      'a.json',
      'b.json',
    ]);
  });
  it('leftover base: the same leftover on disk -> copy; changed owner -> copy too', async () => {
    const { inner, st, p, idA, idB, cA } = await one();

    await inner.writeText(cA, cText('sch_gone'));
    const r1 = ok(
      await saveContracts(
        { adapter: st, project: p },
        { schemaId: idA, doc: doc(idA), base: { kind: 'leftover', ownerId: 'sch_gone' } },
        at(T1),
      ),
    );

    expect(r1.aside).toBe(`/w/p/schemas/a.contracts.${STAMP}.bak.json`);
    expect(await inner.readText(r1.aside!)).toBe(cText('sch_gone'));
    await inner.writeText(cA, cText(idB));
    const r2 = ok(
      await saveContracts(
        { adapter: st, project: p },
        { schemaId: idA, doc: doc(idA), base: { kind: 'leftover', ownerId: 'sch_gone' } },
        at(T1),
      ),
    );

    expect(r2.aside).toBe(`/w/p/schemas/a.contracts.${STAMP}-2.bak.json`);
    expect(await inner.readText(r2.aside!)).toBe(cText(idB));
    expect(await inner.readText(r1.aside!)).toBe(cText('sch_gone'));
  });
  it('absent base, a corrupt file appeared -> copy keeps its bytes before C is written', async () => {
    const { inner, st, p, idA, cA } = await one();

    await inner.writeText(cA, '{не json');
    const r = ok(
      await saveContracts(
        { adapter: st, project: p },
        { schemaId: idA, doc: doc(idA), base: { kind: 'absent' } },
        at(T1),
      ),
    );

    expect(await inner.readText(r.aside!)).toBe('{не json');
  });
  it('copy write fails -> error, C and project.json unchanged', async () => {
    const { inner, st, p, idA, cA } = await one();

    await inner.writeText(cA, cText(idA, '-x'));
    const pj = await inner.readText('/w/p/project.json');

    st.failOn('writeText', { match: (target: string) => target.endsWith('.bak.json') });
    // the copy is written as bytes since SSD-577 (R1-1); either write of the copy fails
    st.failOn('writeBytes', { match: (target: string) => target.endsWith('.bak.json') });
    const r = await saveContracts(
      { adapter: st, project: p },
      { schemaId: idA, doc: doc(idA), base: { kind: 'absent' } },
      at(T1),
    );

    expect(r.ok).toBe(false);
    expect(await inner.readText(cA)).toBe(cText(idA, '-x'));
    expect(await inner.readText('/w/p/project.json')).toBe(pj);
    expect((await inner.list('/w/p/schemas')).map((e) => e.name).sort()).toEqual([
      'a.contracts.json',
      'a.json',
      'b.json',
    ]);
  });
  it('C write fails -> error, project.json unchanged', async () => {
    const { inner, st, p, idA } = await one();
    const pj = await inner.readText('/w/p/project.json');

    st.failOn('writeText', { match: (target: string) => target.endsWith('a.contracts.json') });
    const r = await saveContracts(
      { adapter: st, project: p },
      { schemaId: idA, doc: doc(idA), base: { kind: 'ours' } },
      at(T1),
    );

    expect(r.ok).toBe(false);
    expect(await inner.readText('/w/p/project.json')).toBe(pj);
  });
  it('K4.10 copy name collision -> -2 (also against a case variant)', async () => {
    const { inner, st, p, idA, cA } = await one();

    await inner.writeText(`/w/p/schemas/A.CONTRACTS.${STAMP}.BAK.JSON`, 'x');
    await inner.writeText(cA, cText(idA));
    const r = ok(
      await saveContracts(
        { adapter: st, project: p },
        { schemaId: idA, doc: doc(idA), base: { kind: 'absent' } },
        at(T1),
      ),
    );

    expect(r.aside).toBe(`/w/p/schemas/a.contracts.${STAMP}-2.bak.json`);
  });
  // flipped in re-check 1 (SSD-497) by lead decision (C)/(F): С-09 outranks С-21 — refused, no copy, no write
  it('K4.11 absent base, a NEWER-version file appeared -> newer_version, no copy, no write', async () => {
    const { inner, st, p, idA, cA } = await one();
    const newer = `{"formatVersion":2,"schemaId":${JSON.stringify(idA)},"edges":{}}`;

    await inner.writeText(cA, newer);
    const pj = await inner.readText('/w/p/project.json');
    const listed = (await inner.list('/w/p/schemas')).map((e) => e.name).sort();
    const r = await saveContracts(
      { adapter: st, project: p },
      { schemaId: idA, doc: doc(idA), base: { kind: 'absent' } },
      at(T1),
    );

    expect(err(r).code).toBe('newer_version');
    expect(await inner.readText(cA)).toBe(newer);
    expect(await inner.readText('/w/p/project.json')).toBe(pj);
    expect((await inner.list('/w/p/schemas')).map((e) => e.name).sort()).toEqual(listed);
  });
});

describe('K5 setAsideContracts', () => {
  async function one() {
    const inner = new MemoryStorage();
    const st = new ScriptedStorage(inner);

    await inner.mkdir('/w');
    let p = ok(await createProject(st, { root: '/w', name: 'P' }, at(T0)));

    p = ok(await createSchema({ adapter: st, project: p }, 'A', at(T0))).project;

    return { inner, st, p, id: p.manifest.schemas[0]!.id, cA: '/w/p/schemas/a.contracts.json' };
  }

  it('K5.1/K5.2 copy, then -2, then -3; C is the empty file', async () => {
    const { inner, st, p, id, cA } = await one();
    const empty = `{\n  "formatVersion": 1,\n  "schemaId": ${JSON.stringify(id)},\n  "edges": {}\n}\n`;
    const asides: string[] = [];

    for (let i = 0; i < 3; i++) {
      await inner.writeText(cA, `{broken ${i}`);
      const r = ok(await setAsideContracts({ adapter: st, project: p }, id, at(T1)));

      asides.push(r.aside!);
      expect(await inner.readText(r.aside!)).toBe(`{broken ${i}`);
      expect(await inner.readText(cA)).toBe(empty);
      expect(r.doc).toEqual({ formatVersion: 1, schemaId: id, edges: {} });
    }

    expect(asides).toEqual([
      `/w/p/schemas/a.contracts.${STAMP}.bak.json`,
      `/w/p/schemas/a.contracts.${STAMP}-2.bak.json`,
      `/w/p/schemas/a.contracts.${STAMP}-3.bak.json`,
    ]);
  });
  it('K5.3 copy fails -> nothing on disk changes', async () => {
    const { inner, st, p, id, cA } = await one();

    await inner.writeText(cA, '{broken');
    const before = (await inner.list('/w/p/schemas')).map((e) => e.name).sort();
    const pj = await inner.readText('/w/p/project.json');

    st.failOn('writeText', { match: (t: string) => t.endsWith('.bak.json') });
    // the copy is written as bytes since SSD-577 (R1-1); either write of the copy fails
    st.failOn('writeBytes', { match: (t: string) => t.endsWith('.bak.json') });
    expect((await setAsideContracts({ adapter: st, project: p }, id, at(T1))).ok).toBe(false);
    expect(await inner.readText(cA)).toBe('{broken');
    expect(await inner.readText('/w/p/project.json')).toBe(pj);
    expect((await inner.list('/w/p/schemas')).map((e) => e.name).sort()).toEqual(before);
  });
  it('K5.4 no C -> aside null, empty C written', async () => {
    const { inner, st, p, id, cA } = await one();
    const r = ok(await setAsideContracts({ adapter: st, project: p }, id, at(T1)));

    expect(r.aside).toBeNull();
    expect(JSON.parse(await inner.readText(cA))).toEqual({
      formatVersion: 1,
      schemaId: id,
      edges: {},
    });
  });
  it('K5.5 newer_version -> refused, no copy, no write', async () => {
    const { inner, st, p, id, cA } = await one();
    const newer = `{"formatVersion":3,"schemaId":${JSON.stringify(id)},"edges":{}}`;

    await inner.writeText(cA, newer);
    expect(err(await setAsideContracts({ adapter: st, project: p }, id, at(T1))).code).toBe(
      'newer_version',
    );
    expect(await inner.readText(cA)).toBe(newer);
    expect((await inner.list('/w/p/schemas')).map((e) => e.name).sort()).toEqual([
      'a.contracts.json',
      'a.json',
    ]);
  });
});
