// SSD-497 re-check 1 (tester, T-full): cases for the lead's decisions (A)-(G) of the SSD-465 return.
// Expectations come from the decisions in the SSD-465 feed, architecture 3.2.2 / 3.2.5 / 3.2.6 and hand-computed
// names; never from the code under test. NFC/NFD cases run on the real disk (NodeFsAdapter, macOS APFS).
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import type { Project } from '@/common/types/storage/project';
import {
  createSchema,
  createProject,
  deleteSchema,
  loadContracts,
  openProject,
  saveContracts,
  setAsideContracts,
} from '@/storage/projects';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { createBackend, type Backend } from '@tests/storage/support';
import { foldsNames, mustFold } from './fs-folds';
import { expectNameKeepsAtDelete, expectNameKeepsAtOpen } from './held-by-name';

const T0 = '2026-01-01T00:00:00.000Z';
const T1 = '2026-12-18T10:20:30.456Z';
const STAMP = '20261218T102030Z'; // hand-computed from T1 (3.2.2)

function at(iso: string) {
  return { now: () => new Date(iso) };
}

const NFC = 'café';
const NFD = 'café';

function ok<Value>(result: { ok: true; value: Value } | { ok: false; error: unknown }): Value {
  if (!result.ok) {
    throw new Error(`expected ok, got ${JSON.stringify(result.error)}`);
  }

  return result.value;
}

function err(result: { ok: boolean }): { code: string; path?: string; schemaId?: string } {
  if (result.ok) {
    throw new Error(`expected error, got ${JSON.stringify(result)}`);
  }

  return (result as unknown as { error: { code: string; path?: string; schemaId?: string } }).error;
}

function cText(schemaId: string, tag = '') {
  return `{\n  "formatVersion": 1,\n  "schemaId": ${JSON.stringify(schemaId)},\n  "edges": {\n    "e_1": [\n      {\n        "id": "c_1",\n        "form": "http",\n        "method": "GET",\n        "path": "/x${tag}"\n      }\n    ]\n  }\n}\n`;
}

function docOf(schemaId: string, tag = 'n') {
  return {
    formatVersion: 1,
    schemaId,
    edges: { e_1: [{ id: 'c_1', form: 'http', method: 'GET', path: `/x${tag}` }] },
  } as never;
}

interface World {
  a: StorageAdapter;
  st: ScriptedStorage;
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
  let st!: ScriptedStorage;
  const backend = await createBackend(kind, (storage) => {
    st = new ScriptedStorage(storage);

    return st;
  });

  worlds.push(backend);
  const project = ok(
    await createProject(backend.adapter, { root: backend.root, name: 'Proj' }, at(T0)),
  );

  return {
    a: backend.adapter,
    st,
    dir: project.dir,
    schemas: backend.adapter.join(project.dir, 'schemas'),
  };
}

function pjPath(world: World) {
  return world.a.join(world.dir, 'project.json');
}

/** Schemas made through the product, then their `file` fields rewritten by hand (a person or an agent). */
async function projectWith(world: World, files: string[]): Promise<Project> {
  let project = ok(await openProject(world.a, world.dir));

  for (let i = 0; i < files.length; i++) {
    project = ok(await createSchema({ adapter: world.a, project }, `S${i}`, at(T0))).project;
  }

  const manifest = JSON.parse(await world.a.readText(pjPath(world)));

  for (let i = 0; i < files.length; i++) {
    const old = manifest.schemas[i].file as string;
    const text = await world.a.readText(world.a.join(world.dir, old));

    await world.a.remove(world.a.join(world.dir, old));
    manifest.schemas[i].file = files[i];
    const segs = files[i]!.split('/');

    if (segs.length > 2) {
      await world.a.mkdir(world.a.join(world.dir, ...segs.slice(0, -1)));
    }

    await world.a.writeText(world.a.join(world.dir, ...segs), text);
  }

  await world.a.writeText(pjPath(world), JSON.stringify(manifest, null, 2) + '\n');

  return ok(await openProject(world.a, world.dir));
}

async function names(world: World, dir = world.schemas) {
  return (await world.a.list(dir)).map((entry) => entry.name).sort();
}

async function has(world: World, name: string) {
  return (await names(world)).some(
    (fileName) => fileName.normalize('NFC').toLowerCase() === name.normalize('NFC').toLowerCase(),
  );
}

function put(world: World, name: string, text: string) {
  return world.a.writeText(world.a.join(world.schemas, name), text);
}

const CAFE = [`${NFC}.contracts.json`, `${NFD}.contracts.json`] as const;

function raw(world: World, name: string) {
  return fs.writeFile(path.join(world.schemas, name), '');
}

// ---------- (A) deleteSchema: a path held by a live schema (its file or its contractsFileOf) is never removed ----------
for (const kind of ['memory', 'disk'] as const) {
  describe(`[${kind}] (A) deleteSchema`, () => {
    it('RA1 entries a.json + a: C belongs to "a" (no .json); both refused while paired (SSD-509), deleting a.json keeps it', async () => {
      const world = await createWorld(kind);
      const project = await projectWith(world, ['schemas/a.json', 'schemas/a']);
      const dead = project.manifest.schemas[0]!.id;
      const live = project.manifest.schemas[1]!.id;

      await put(world, 'a.contracts.json', cText(live));

      // SSD-509: two entries share one C, so neither reads it; the deletion below is built without loading by the pair
      for (const [own, other] of [
        [live, dead],
        [dead, live],
      ] as const) {
        expect(err(await loadContracts({ adapter: world.a, project }, own))).toMatchObject({
          code: 'contracts_path_conflict',
          ownerId: other,
          clash: 'contracts',
        });
      }

      await expectNameKeepsAtDelete(
        world.a,
        project,
        dead,
        world.a.join(world.schemas, 'a.contracts.json'),
      );
      const after = ok(
        await deleteSchema({ adapter: world.a, project }, project.manifest.schemas[0]!.id, at(T1)),
      );

      expect(await names(world)).toEqual(['a', 'a.contracts.json']);
      expect(ok(await loadContracts({ adapter: world.a, project: after }, live)).kind).toBe('ours');
    });
    it('RA1b entries a.json + a: C belongs to a.json; deleting "a" keeps it', async () => {
      const world = await createWorld(kind);
      const project = await projectWith(world, ['schemas/a.json', 'schemas/a']);
      const live = project.manifest.schemas[0]!.id;

      await put(world, 'a.contracts.json', cText(live));
      const file = world.a.join(world.schemas, 'a.contracts.json');

      await expectNameKeepsAtDelete(world.a, project, project.manifest.schemas[1]!.id, file);
      const after = ok(
        await deleteSchema({ adapter: world.a, project }, project.manifest.schemas[1]!.id, at(T1)),
      );

      expect(await names(world)).toEqual(['a.contracts.json', 'a.json']);
      expect(ok(await loadContracts({ adapter: world.a, project: after }, live)).kind).toBe('ours');
    });
    it('RA4 control: the only schema a.json, its C is removed with it', async () => {
      const world = await createWorld(kind);
      const project = await projectWith(world, ['schemas/a.json']);

      await put(world, 'a.contracts.json', cText(project.manifest.schemas[0]!.id));
      ok(
        await deleteSchema({ adapter: world.a, project }, project.manifest.schemas[0]!.id, at(T1)),
      );
      expect(await names(world)).toEqual([]);
    });
    it('RA5 control: a neighbour "b" that does not share the path does not keep a.contracts.json', async () => {
      const world = await createWorld(kind);
      const project = await projectWith(world, ['schemas/a.json', 'schemas/b']);

      await put(world, 'a.contracts.json', cText(project.manifest.schemas[0]!.id));
      await put(world, 'b.contracts.json', cText(project.manifest.schemas[1]!.id));
      ok(
        await deleteSchema({ adapter: world.a, project }, project.manifest.schemas[0]!.id, at(T1)),
      );
      expect(await names(world)).toEqual(['b', 'b.contracts.json']);
    });
  });
}

describe('[disk APFS] (A/E) deleteSchema by the NFC + case key', () => {
  it('RA2 entries "schemas/A" + "schemas/a.json": deleting a.json keeps A.contracts.json (same file)', async () => {
    const world = await createWorld('disk');
    const project = await projectWith(world, ['schemas/a.json', 'schemas/A']);
    const live = project.manifest.schemas[1]!.id;

    await put(world, 'A.contracts.json', cText(live));
    const file = world.a.join(world.schemas, 'A.contracts.json');

    await expectNameKeepsAtDelete(world.a, project, project.manifest.schemas[0]!.id, file);
    const after = ok(
      await deleteSchema({ adapter: world.a, project }, project.manifest.schemas[0]!.id, at(T1)),
    );

    expect(await has(world, 'a.contracts.json')).toBe(true);
    expect(ok(await loadContracts({ adapter: world.a, project: after }, live)).kind).toBe('ours');
  });
  it('RA3 entries café.json (NFC) + café (NFD): both refused while paired (SSD-509), deleting the NFC one keeps the C of the NFD one', async () => {
    const world = await createWorld('disk');
    const project = await projectWith(world, [`schemas/${NFC}.json`, `schemas/${NFD}`]);
    const dead = project.manifest.schemas[0]!.id;
    const live = project.manifest.schemas[1]!.id;

    await fs.writeFile(path.join(world.schemas, `${NFD}.contracts.json`), cText(live));

    // SSD-509: one C for the NFC and the NFD entry, so neither reads it
    for (const [own, other] of [
      [live, dead],
      [dead, live],
    ] as const) {
      expect(err(await loadContracts({ adapter: world.a, project }, own))).toMatchObject({
        code: 'contracts_path_conflict',
        ownerId: other,
        clash: 'contracts',
      });
    }

    const file = world.a.join(world.schemas, `${NFD}.contracts.json`);

    await expectNameKeepsAtDelete(world.a, project, dead, file);
    const after = ok(
      await deleteSchema({ adapter: world.a, project }, project.manifest.schemas[0]!.id, at(T1)),
    );

    expect(await has(world, `${NFC}.contracts.json`)).toBe(true);
    expect(ok(await loadContracts({ adapter: world.a, project: after }, live)).kind).toBe('ours');
  });
});

// SSD-761: where the store tells the two spellings apart (ext4; the memory one always) the NFD file is not the C of the
// NFC entry. The deletion removes the paths of the schema only (3.2.2: S, then its C), so that file stays byte for
// byte, after the next open too (SSD-804).
for (const kind of ['memory', 'disk'] as const) {
  describe(`[${kind}] (A/E) NFC entry, NFD-named C`, () => {
    it('RA3c control: café.json alone (NFC entry, NFD-named C) — deletion removes its C (a file of another name stays, after an open too)', async () => {
      const world = await createWorld(kind);
      const folds = await foldsNames(world.a, world.schemas, ...CAFE);
      const project = await projectWith(world, [`schemas/${NFC}.json`]);
      const text = cText(project.manifest.schemas[0]!.id);

      await put(world, `${NFD}.contracts.json`, text);
      ok(
        await deleteSchema({ adapter: world.a, project }, project.manifest.schemas[0]!.id, at(T1)),
      );
      const left = await Promise.all(
        (await names(world)).map(async (fileName) => [
          fileName,
          await world.a.readText(world.a.join(world.schemas, fileName)),
        ]),
      );

      expect(left).toEqual(folds ? [] : [[`${NFD}.contracts.json`, text]]);
      ok(await openProject(world.a, world.dir));
      expect(await names(world)).toEqual(left.map(([fileName]) => fileName));
    });
  });
}

describe('[disk] control of the probe', () => {
  it('foldsNames of the NFC and NFD names tells what the disk does (macOS default: one name)', async () => {
    const world = await createWorld('disk');

    expect(await foldsNames(world.a, world.schemas, ...CAFE)).toBe(
      await mustFold(world.schemas, ...CAFE),
    );
  });
});

// ---------- (E) the open leaves every contracts file, whatever its spelling ----------
describe('[disk APFS] (E) openProject', () => {
  it('RE2 entry NFD, C stored NFC: survives open (ours; absent where the disk tells the names apart)', async () => {
    const world = await createWorld('disk');
    const kind = (await foldsNames(world.a, world.schemas, ...CAFE)) ? 'ours' : 'absent';
    const project = await projectWith(world, [`schemas/${NFD}.json`]);
    const id = project.manifest.schemas[0]!.id;
    const contractsPath = path.join(world.schemas, `${NFC}.contracts.json`);

    await fs.writeFile(contractsPath, cText(id));
    expect(ok(await loadContracts({ adapter: world.a, project }, id)).kind).toBe(kind);
    const reopened = ok(await openProject(world.a, world.dir));

    expect(ok(await loadContracts({ adapter: world.a, project: reopened }, id)).kind).toBe(kind);
    expect(await fs.readFile(contractsPath, 'utf8')).toBe(cText(id));
    await expectNameKeepsAtOpen(world.a, world.dir, contractsPath);
  });
  it('RE3 C of a non-ASCII schema that is not in the project (no entry, no S) stays', async () => {
    const world = await createWorld('disk');

    await projectWith(world, ['schemas/keep.json']);
    await fs.writeFile(path.join(world.schemas, `${NFD}.contracts.json`), cText('sch_gone'));
    ok(await openProject(world.a, world.dir));
    expect(await has(world, `${NFC}.contracts.json`)).toBe(true);
    expect(await names(world)).toHaveLength(2);
    const contractsPath = path.join(world.schemas, `${NFD}.contracts.json`);

    expect(await fs.readFile(contractsPath, 'utf8')).toBe(cText('sch_gone'));
  });
  it('RE4 condition 4: S file "café.json" on disk in NFD (no entry), C named NFC -> kept', async () => {
    const world = await createWorld('disk');

    await projectWith(world, ['schemas/keep.json']);
    await raw(world, `${NFD}.json`);
    await fs.writeFile(path.join(world.schemas, `${NFC}.contracts.json`), cText('sch_x'));
    ok(await openProject(world.a, world.dir));
    expect(await has(world, `${NFC}.contracts.json`)).toBe(true);
  });
  it('RE5 condition 4 by entry: entry points at "schemas/café.json" (NFD) while C is NFC "café.contracts.json" of another id -> kept', async () => {
    const world = await createWorld('disk');

    await projectWith(world, [`schemas/${NFD}.json`]);
    // the S file was written under NFD; remove nothing; C belongs to someone else -> still not removed (condition 2/3/4)
    await fs.writeFile(path.join(world.schemas, `${NFC}.contracts.json`), cText('sch_other'));
    ok(await openProject(world.a, world.dir));
    expect(await has(world, `${NFC}.contracts.json`)).toBe(true);
  });
});

// ---------- (D) createSchema never hands out a name whose C is the C of an entry ----------
for (const kind of ['memory', 'disk'] as const) {
  describe(`[${kind}] (D) createSchema`, () => {
    for (const entry of ['schemas/orders', 'schemas/ORDERS', 'schemas/Orders.json']) {
      it(`RD1 entry "${entry}": new "Orders" does not get orders.json`, async () => {
        const world = await createWorld(kind);
        let project = await projectWith(world, [entry]);

        project = ok(await createSchema({ adapter: world.a, project }, 'Orders', at(T1))).project;
        const file = project.manifest.schemas[1]!.file;

        expect(file.toLowerCase()).not.toBe('schemas/orders.json');
        expect(file).toMatch(/^schemas\/orders-\d+\.json$/);
      });
    }

    it('RD4 control: entry "schemas/other" -> new "Orders" gets schemas/orders.json', async () => {
      const world = await createWorld(kind);
      let project = await projectWith(world, ['schemas/other']);

      project = ok(await createSchema({ adapter: world.a, project }, 'Orders', at(T1))).project;
      expect(project.manifest.schemas[1]!.file).toBe('schemas/orders.json');
    });
  });
}

// ---------- nested entry no longer reserves the top-level name: no loss of C ----------
for (const kind of ['memory', 'disk'] as const) {
  describe(`[${kind}] nested entry "schemas/sub/orders" vs new top-level "orders.json"`, () => {
    it('RN1 both C live side by side through save, open, delete of either', async () => {
      const world = await createWorld(kind);
      let project = await projectWith(world, ['schemas/sub/orders']);
      const nested = project.manifest.schemas[0]!.id;

      await world.a.writeText(
        world.a.join(world.schemas, 'sub', 'orders.contracts.json'),
        cText(nested, 'N'),
      );
      project = ok(await createSchema({ adapter: world.a, project }, 'Orders', at(T1))).project;
      const top = project.manifest.schemas[1]!;

      expect(top.file).toBe('schemas/orders.json');
      ok(
        await saveContracts(
          { adapter: world.a, project },
          { schemaId: top.id, doc: docOf(top.id, 'T'), base: { kind: 'absent' } },
          at(T1),
        ),
      );
      project = ok(await openProject(world.a, world.dir));
      const ln = ok(await loadContracts({ adapter: world.a, project }, nested));
      const lt = ok(await loadContracts({ adapter: world.a, project }, top.id));

      expect([ln.kind, lt.kind]).toEqual(['ours', 'ours']);
      expect(
        (ln as unknown as { doc: { edges: { e_1: { path: string }[] } } }).doc.edges.e_1[0]!.path,
      ).toBe('/xN');
      await expectNameKeepsAtOpen(
        world.a,
        world.dir,
        world.a.join(world.schemas, 'orders.contracts.json'),
      );
      // delete the top one: the nested C stays
      const p2 = ok(await deleteSchema({ adapter: world.a, project }, top.id, at(T1)));

      expect(ok(await loadContracts({ adapter: world.a, project: p2 }, nested)).kind).toBe('ours');
    });
    it('RN2 delete the nested one: the top-level C stays', async () => {
      const world = await createWorld(kind);
      let project = await projectWith(world, ['schemas/sub/orders']);
      const nested = project.manifest.schemas[0]!.id;

      project = ok(await createSchema({ adapter: world.a, project }, 'Orders', at(T1))).project;
      const top = project.manifest.schemas[1]!.id;

      project = ok(
        await saveContracts(
          { adapter: world.a, project },
          { schemaId: top, doc: docOf(top), base: { kind: 'absent' } },
          at(T1),
        ),
      ).project;
      ok(await deleteSchema({ adapter: world.a, project }, nested, at(T1)));
      project = ok(await openProject(world.a, world.dir));
      expect(ok(await loadContracts({ adapter: world.a, project }, top)).kind).toBe('ours');
      await expectNameKeepsAtOpen(
        world.a,
        world.dir,
        world.a.join(world.schemas, 'orders.contracts.json'),
      );
    });
  });
}

// ---------- (B) schema_mismatch before any read or write ----------
describe('(B) saveContracts schema_mismatch', () => {
  for (const base of [
    { kind: 'ours' },
    { kind: 'absent' },
    { kind: 'leftover', ownerId: 'sch_gone' },
  ] as const) {
    it(`RB1 base ${base.kind}: refused, the adapter log is empty, bytes unchanged`, async () => {
      const world = await createWorld('memory');
      const project = await projectWith(world, ['schemas/a.json', 'schemas/b.json']);
      const [first, second] = [project.manifest.schemas[0]!.id, project.manifest.schemas[1]!.id];

      await put(world, 'a.contracts.json', cText(first));
      const pj = await world.a.readText(pjPath(world));

      world.st.log.length = 0;
      const result = await saveContracts(
        { adapter: world.a, project },
        { schemaId: first, doc: docOf(second), base },
        at(T1),
      );
      const failure = err(result);

      expect(failure.code).toBe('schema_mismatch');
      expect(world.st.log).toEqual([]);
      expect(await world.a.readText(world.a.join(world.schemas, 'a.contracts.json'))).toBe(
        cText(first),
      );
      expect(await world.a.readText(pjPath(world))).toBe(pj);
      expect(await names(world)).toEqual(['a.contracts.json', 'a.json', 'b.json']);
    });
  }

  it('RB2 control: the same document with the right id is written', async () => {
    const world = await createWorld('memory');
    const project = await projectWith(world, ['schemas/a.json']);
    const schemaId = project.manifest.schemas[0]!.id;

    world.st.log.length = 0;
    ok(
      await saveContracts(
        { adapter: world.a, project },
        { schemaId, doc: docOf(schemaId), base: { kind: 'ours' } },
        at(T1),
      ),
    );
    expect(
      world.st.log.some(
        (call) => call.op === 'writeText' && call.path.endsWith('a.contracts.json'),
      ),
    ).toBe(true);
  });
});

// ---------- (C/F) newer version that appeared: refused; own version: copy + write (С-21) ----------
describe('(C/F) saveContracts with a file that appeared', () => {
  const newer = (id: string) => `{"formatVersion":2,"schemaId":${JSON.stringify(id)},"edges":{}}`;

  async function setup() {
    const world = await createWorld('memory');
    const project = await projectWith(world, ['schemas/a.json', 'schemas/b.json']);

    return {
      w: world,
      p: project,
      a: project.manifest.schemas[0]!.id,
      b: project.manifest.schemas[1]!.id,
    };
  }

  const cases = [
    ['RC1 absent', { kind: 'absent' }, (schemaId: string) => newer(schemaId)],
    [
      'RC2 leftover (other owner)',
      { kind: 'leftover', ownerId: 'sch_gone' },
      (schemaId: string) => newer(schemaId),
    ],
    [
      'RC2b leftover of the SAME owner in a newer version',
      { kind: 'leftover', ownerId: 'sch_gone' },
      () => newer('sch_gone'),
    ],
    [
      'RC4 newer with an unknown body',
      { kind: 'absent' },
      () => '{"formatVersion":3,"whatever":[1,2]}',
    ],
  ] as const;

  for (const [label, base, text] of cases) {
    it(`${label}: newer_version, no copy, no write, project.json unchanged`, async () => {
      const { w, p, a } = await setup();
      const content = text(a);

      await put(w, 'a.contracts.json', content);
      const pj = await w.a.readText(pjPath(w));
      const before = await names(w);

      w.st.log.length = 0;
      const failure = err(
        await saveContracts(
          { adapter: w.a, project: p },
          { schemaId: a, doc: docOf(a), base },
          at(T1),
        ),
      );

      expect(failure.code).toBe('newer_version');
      expect(w.st.log.filter((call) => call.op === 'writeText')).toEqual([]);
      expect(await w.a.readText(w.a.join(w.schemas, 'a.contracts.json'))).toBe(content);
      expect(await w.a.readText(pjPath(w))).toBe(pj);
      expect(await names(w)).toEqual(before);
    });
  }

  it('RC3 control: absent base, an own-version file of another live schema appeared -> copy (-free name) + write', async () => {
    const { w, p, a, b } = await setup();

    await put(w, 'a.contracts.json', cText(b, 'B'));
    const written = ok(
      await saveContracts(
        { adapter: w.a, project: p },
        { schemaId: a, doc: docOf(a), base: { kind: 'absent' } },
        at(T1),
      ),
    );

    expect(written.aside).toBe(w.a.join(w.schemas, `a.contracts.${STAMP}.bak.json`));
    expect(await w.a.readText(written.aside!)).toBe(cText(b, 'B'));
    expect(ok(await loadContracts({ adapter: w.a, project: written.project }, a)).kind).toBe(
      'ours',
    );
  });
  it('RC5 boundary formatVersion 1 with the same owner as leftover -> copy (SSD-804), then written', async () => {
    const { w, p, a } = await setup();

    await put(w, 'a.contracts.json', cText('sch_gone'));
    const written = ok(
      await saveContracts(
        { adapter: w.a, project: p },
        { schemaId: a, doc: docOf(a), base: { kind: 'leftover', ownerId: 'sch_gone' } },
        at(T1),
      ),
    );

    expect(written.aside).toBe(w.a.join(w.schemas, `a.contracts.${STAMP}.bak.json`));
    expect(await w.a.readText(written.aside!)).toBe(cText('sch_gone'));
    expect(ok(await loadContracts({ adapter: w.a, project: written.project }, a)).kind).toBe(
      'ours',
    );
  });
  it('RC6 setAsideContracts still refuses a newer file (no copy, no write)', async () => {
    const { w, p, a } = await setup();

    await put(w, 'a.contracts.json', newer(a));
    const before = await names(w);

    expect(err(await setAsideContracts({ adapter: w.a, project: p }, a, at(T1))).code).toBe(
      'newer_version',
    );
    expect(await names(w)).toEqual(before);
  });
});

// ---------- (G) the first suffixed copy name is -2 ----------
describe('(G) copy names', () => {
  it('RG1 saveContracts: base name taken (only it) -> exactly -2', async () => {
    const world = await createWorld('memory');
    const project = await projectWith(world, ['schemas/a.json']);
    const schemaId = project.manifest.schemas[0]!.id;

    await put(world, `a.contracts.${STAMP}.bak.json`, 'old');
    await put(world, 'a.contracts.json', '{broken');
    const written = ok(
      await saveContracts(
        { adapter: world.a, project },
        { schemaId, doc: docOf(schemaId), base: { kind: 'absent' } },
        at(T1),
      ),
    );

    expect(written.aside).toBe(world.a.join(world.schemas, `a.contracts.${STAMP}-2.bak.json`));
  });
});
