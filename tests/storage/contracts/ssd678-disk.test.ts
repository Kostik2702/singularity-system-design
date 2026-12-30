// SSD-678: a write of C after another writer added an entry T to project.json on
// disk. Expectations come from the criteria of SSD-678 and the 3.2.2 rule "a path held by a schema of project.json is
// never overwritten", never from the code under test. Real disk through the Node adapter (APFS on macOS).
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Project } from '@/common/types/storage/project';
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

const T0 = '2026-01-01T00:00:00.000Z';
const at = (iso: string) => ({ now: () => new Date(iso) });

function ok<T>(r: { ok: true; value: T } | { ok: false; error: unknown }): T {
  if (!r.ok) {
    throw new Error(`expected ok, got ${JSON.stringify(r.error)}`);
  }

  return r.value;
}

/** Node adapter that can run a hook after a write of a given path (an outside writer stepping in). */
class Hooked extends NodeFsAdapter {
  readonly writes: string[] = [];
  after: ((p: string) => Promise<void>) | null = null;
  override async writeText(p: string, text: string): Promise<void> {
    await super.writeText(p, text);
    this.writes.push(p);

    if (this.after) {
      await this.after(p);
    }
  }
}

const roots: string[] = [];

afterEach(async () => {
  for (const r of roots.splice(0)) {
    await fs.rm(r, { recursive: true, force: true });
  }
});

interface World {
  a: Hooked;
  dir: string;
  project: Project;
  schemaId: string;
  sFile: string; // relative, as in project.json
  cFile: string; // relative
  cAbs: string;
  mAbs: string;
}

async function world(name = 'Orders'): Promise<World> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ssd684-'));

  roots.push(root);
  const a = new Hooked();
  const p0 = ok(await createProject(a, { root, name: 'Proj' }, at(T0)));
  const created = ok(await createSchema({ adapter: a, project: p0 }, name, at(T0)));
  const project = ok(await openProject(a, p0.dir));
  const entry = project.manifest.schemas.find((e) => e.id === created.schema.id)!;
  const sFile = entry.file;
  // expectation of the C name from the spec (3.2.2): schemas/<stem>.json -> schemas/<stem>.contracts.json
  const cFile = sFile.replace(/\.json$/, '') + '.contracts.json';

  return {
    a,
    dir: project.dir,
    project,
    schemaId: created.schema.id,
    sFile,
    cFile,
    cAbs: path.join(project.dir, cFile),
    mAbs: path.join(project.dir, 'project.json'),
  };
}

/** Another writer appends an entry to project.json on disk (a copy of the first entry with a new id, name, file). */
async function addOnDisk(w: World, id: string, file: string, name = 'Ext'): Promise<void> {
  const m = JSON.parse(await fs.readFile(w.mAbs, 'utf8'));

  m.schemas.push({ ...m.schemas[0], id, file, name });
  await fs.writeFile(w.mAbs, JSON.stringify(m, null, 2) + '\n');
}

const CBYTES = '{\n  "formatVersion": 1,\n  "schemaId": "OUTSIDE",\n  "edges": {}\n}\n';
const readOr = (f: string) => fs.readFile(f, 'utf8').catch(() => 'MISSING');
const listing = async (w: World) => (await fs.readdir(path.join(w.dir, 'schemas'))).sort();

const writeOurs = (w: World, project = w.project) =>
  saveContracts(
    { adapter: w.a, project },
    { schemaId: w.schemaId, doc: emptyContractsFile(w.schemaId), base: { kind: 'ours' } },
    at(T0),
  );
const writeAbsent = (w: World, project = w.project) =>
  saveContracts(
    { adapter: w.a, project },
    { schemaId: w.schemaId, doc: emptyContractsFile(w.schemaId), base: { kind: 'absent' } },
    at(T0),
  );
const aside = (w: World, project = w.project) =>
  setAsideContracts({ adapter: w.a, project }, w.schemaId, at(T0));

type Run = (w: World) => Promise<{ ok: boolean }>;
const RUNS: [string, Run][] = [
  ['saveContracts base ours', writeOurs],
  ['saveContracts base absent', writeAbsent],
  ['setAsideContracts', aside],
];

describe('N1-N4 refused at the first write, on disk nothing changes (criterion 1)', () => {
  const variants: [string, (w: World) => string, 'contracts' | undefined][] = [
    ['exact path of C', (w) => w.cFile, undefined],
    ['upper-case spelling of C (one file on APFS)', (w) => w.cFile.toUpperCase(), undefined],
    [
      'twin: schema file without .json shares C',
      (w) => w.sFile.replace(/\.json$/, ''),
      'contracts',
    ],
  ];

  for (const [label, fileOf, clash] of variants) {
    for (const [runName, run] of RUNS) {
      it(`${label} / ${runName}`, async () => {
        const w = await world();

        await fs.writeFile(w.cAbs, CBYTES);
        await addOnDisk(w, 'sch_ext', fileOf(w));
        const mBefore = await fs.readFile(w.mAbs, 'utf8');
        const lsBefore = await listing(w);
        const memBefore = JSON.stringify(w.project);

        w.a.writes.length = 0;

        const r = (await run(w)) as { ok: boolean; error?: Record<string, unknown> };

        expect(r.ok).toBe(false);
        expect(r.error).toMatchObject({
          code: 'contracts_path_conflict',
          ownerId: 'sch_ext',
          ownerName: 'Ext',
        });

        if (clash) {
          expect(r.error).toHaveProperty('clash', clash);
          expect(r.error).toHaveProperty('ownerFile', fileOf(w));
        } else {
          expect(r.error).not.toHaveProperty('clash');
          expect(r.error).not.toHaveProperty('ownerFile');
        }

        expect(r).toMatchObject({ isWritten: false, aside: null });
        expect(w.a.writes).toEqual([]);
        expect(await fs.readFile(w.cAbs, 'utf8')).toBe(CBYTES);
        expect(await fs.readFile(w.mAbs, 'utf8')).toBe(mBefore);
        expect(await listing(w)).toEqual(lsBefore);
        expect(JSON.stringify(w.project)).toBe(memBefore);

        // idempotent: a repeated trigger refuses again, still nothing written
        const again = (await run(w)) as { ok: boolean; error?: Record<string, unknown> };

        expect(again.ok).toBe(false);
        expect(again.error).toMatchObject({ code: 'contracts_path_conflict', ownerId: 'sch_ext' });
        expect(w.a.writes).toEqual([]);
        expect(await fs.readFile(w.cAbs, 'utf8')).toBe(CBYTES);
      });
    }
  }

  it('NFD spelling of a non-ASCII C path (one file on APFS) / saveContracts base ours', async () => {
    const w0 = await world();
    // createSchema keeps ASCII only, so the entry gets a non-ASCII (NFC) file by an edit of project.json, then a reopen
    const m = JSON.parse(await fs.readFile(w0.mAbs, 'utf8'));
    const sNfc = 'schemas/café.json';

    await fs.rename(path.join(w0.dir, w0.sFile), path.join(w0.dir, sNfc));
    m.schemas[0].file = sNfc;
    await fs.writeFile(w0.mAbs, JSON.stringify(m, null, 2) + '\n');
    const project = ok(await openProject(w0.a, w0.dir));
    const cFile = 'schemas/café.contracts.json';
    const w: World = { ...w0, project, sFile: sNfc, cFile, cAbs: path.join(w0.dir, cFile) };
    const nfd = w.cFile.normalize('NFD');

    expect(nfd).not.toBe(w.cFile.normalize('NFC')); // control: the name has a composed letter
    await fs.writeFile(w.cAbs, CBYTES);
    await addOnDisk(w, 'sch_ext', nfd);
    w.a.writes.length = 0;
    const r = (await writeOurs(w)) as { ok: boolean; error?: Record<string, unknown> };

    expect(r.ok).toBe(false);
    expect(r.error).toMatchObject({ code: 'contracts_path_conflict', ownerId: 'sch_ext' });
    expect(w.a.writes).toEqual([]);
    expect(await fs.readFile(w.cAbs, 'utf8')).toBe(CBYTES);
  });

  it('C absent on disk, T.file = C: the write does not create T`s file (base absent)', async () => {
    const w = await world();

    await addOnDisk(w, 'sch_ext', w.cFile);
    w.a.writes.length = 0;
    const r = (await writeAbsent(w)) as { ok: boolean; error?: Record<string, unknown> };

    expect(r.ok).toBe(false);
    expect(r.error).toMatchObject({ code: 'contracts_path_conflict', ownerId: 'sch_ext' });
    expect(await readOr(w.cAbs)).toBe('MISSING');
  });
});

describe('P1 controls (positive)', () => {
  it('an added entry with another path: the write passes and project.json keeps T', async () => {
    const w = await world();

    await addOnDisk(w, 'sch_ext', 'schemas/ext.json');
    const r = await writeAbsent(w);

    expect(r.ok).toBe(true);
    expect(JSON.parse(await fs.readFile(w.cAbs, 'utf8')).schemaId).toBe(w.schemaId);
    const ids = JSON.parse(await fs.readFile(w.mAbs, 'utf8')).schemas.map(
      (e: { id: string }) => e.id,
    );

    expect(ids).toEqual([w.schemaId, 'sch_ext']);
  });

  it('no outside change: the write passes and writes C', async () => {
    const w = await world();
    const r = await writeAbsent(w);

    expect(r.ok).toBe(true);
    expect(JSON.parse(await fs.readFile(w.cAbs, 'utf8')).schemaId).toBe(w.schemaId);
  });
});

describe('Q1-Q3 the write queue', () => {
  it('Q1 T added between two queued writes of C: the first passes, the second refuses, C keeps the first', async () => {
    const w = await world();
    let fired = false;

    w.a.after = async (p) => {
      if (!fired && path.resolve(p) === path.resolve(w.cAbs)) {
        fired = true;
        await addOnDisk(w, 'sch_ext', w.cFile); // the outside writer steps in right after write 1 of C
      }
    };

    const doc1 = { ...emptyContractsFile(w.schemaId) };
    const p1 = saveContracts(
      { adapter: w.a, project: w.project },
      { schemaId: w.schemaId, doc: doc1, base: { kind: 'absent' } },
      at(T0),
    );
    const p2 = writeOurs(w); // queued with the same stale project
    const [r1, r2] = await Promise.all([p1, p2]);

    expect(fired).toBe(true);
    expect(r1.ok).toBe(true);
    expect(r2.ok).toBe(false);
    expect((r2 as { error: unknown }).error).toMatchObject({
      code: 'contracts_path_conflict',
      ownerId: 'sch_ext',
    });
    const cWrites = w.a.writes.filter((p) => path.resolve(p) === path.resolve(w.cAbs));

    expect(cWrites.length).toBe(1);
  });

  it('Q2 saveSchema and saveContracts queued together after an outside add: no deadlock, order kept, C refused', async () => {
    const w = await world();
    const schema = ok(await loadSchema(w.a, w.project, w.schemaId));

    await addOnDisk(w, 'sch_ext', w.cFile);
    w.a.writes.length = 0;
    const s = saveSchema({ adapter: w.a, project: w.project }, schema, at(T0));
    const c = writeOurs(w);
    const s2 = saveSchema({ adapter: w.a, project: w.project }, schema, at(T0));
    const [rs, rc, rs2] = await Promise.all([s, c, s2]);

    expect(rs.ok).toBe(true);
    expect(rc.ok).toBe(false);
    expect(rs2.ok).toBe(true);
    const rel = w.a.writes.map((p) => path.relative(w.dir, p));

    expect(rel).toEqual([w.sFile, 'project.json', w.sFile, 'project.json']);
    // T survives both manifest writes
    const ids = JSON.parse(await fs.readFile(w.mAbs, 'utf8')).schemas.map(
      (e: { id: string }) => e.id,
    );

    expect(ids).toContain('sch_ext');
  });

  it('Q3 the T entry arrives during a queued saveSchema (stamp merges it), the next C write of the stale project refuses', async () => {
    const w = await world();
    const schema = ok(await loadSchema(w.a, w.project, w.schemaId));
    let fired = false;

    w.a.after = async (p) => {
      if (!fired && path.resolve(p) === path.resolve(path.join(w.dir, w.sFile))) {
        fired = true;
        await addOnDisk(w, 'sch_ext', w.cFile);
      }
    };

    const s = saveSchema({ adapter: w.a, project: w.project }, schema, at(T0));
    const c = writeAbsent(w);
    const [rs, rc] = await Promise.all([s, c]);

    expect(fired).toBe(true);
    expect(rs.ok).toBe(true);
    expect(rc.ok).toBe(false);
    expect(await readOr(w.cAbs)).toBe('MISSING');
  });
});

// Recorded decisions, not criteria of SSD-678 (SSD-678 feed 13:20, concept "Запись манифеста при внешних правках"):
// these paths are NOT stopped, and the tests pin what the owner accepted so that a change of it is noticed.
describe('X accepted behaviour next to the check (decisions of the lead and the owner)', () => {
  const cText = async (w: World) => JSON.parse(await fs.readFile(w.cAbs, 'utf8'));

  it('X1 symlink alias: T.file is another string for the same file - paths are compared as strings (SSD-666), the write of C passes', async () => {
    const w = await world();

    await fs.writeFile(w.cAbs, CBYTES);
    await fs.symlink(path.basename(w.cAbs), path.join(w.dir, 'schemas', 'alias.json'));
    await addOnDisk(w, 'sch_ext', 'schemas/alias.json');
    const r = await writeOurs(w);

    expect(r.ok).toBe(true);
    expect((await cText(w)).schemaId).toBe(w.schemaId); // C was written (the alias reads the same bytes)
    expect(
      JSON.parse(await fs.readFile(w.mAbs, 'utf8')).schemas.map((x: { id: string }) => x.id),
    ).toEqual([w.schemaId, 'sch_ext']);
  });

  // SSD-710 (owner decision 20.12, variant A): an unreadable project.json is never written over; the write of C is
  // refused before C and its copy (`manifest_unreadable`, reason `corrupt`). Before SSD-710 the check went by memory
  // and the entry on disk was lost.
  it('X2 the added entry has a reserved id (constructor): project.json is invalid, the write of C is refused, nothing on disk changes (SSD-710)', async () => {
    const w = await world();

    await fs.writeFile(w.cAbs, CBYTES);
    await addOnDisk(w, 'constructor', w.cFile);
    const manifestBefore = await fs.readFile(w.mAbs, 'utf8');
    const schemasBefore = await listing(w);
    const r = await writeOurs(w);

    expect(r).toEqual({
      ok: false,
      error: { code: 'manifest_unreadable', reason: 'corrupt', path: w.mAbs },
      isWritten: false,
      aside: null,
    });
    expect(await fs.readFile(w.cAbs, 'utf8')).toBe(CBYTES); // C is not written
    expect(await fs.readFile(w.mAbs, 'utf8')).toBe(manifestBefore); // project.json byte for byte, the entry kept
    expect(await listing(w)).toEqual(schemasBefore); // no copy of C, no temporary file
    expect(Object.prototype.hasOwnProperty.call(Object.prototype, 'sch_ext')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(Object.prototype, 'file')).toBe(false);
  });

  // SSD-789 (G-10, G-40, 25.12.2026) replaced the decision of SSD-678 "memory wins": `file` is the one on disk.
  it('X3 an entry that memory already has is edited on disk to point at C of another schema: the write is refused, the edit stays', async () => {
    const w = await world();
    const two = ok(await createSchema({ adapter: w.a, project: w.project }, 'Second', at(T0)));
    const p = two.project;
    const m = JSON.parse(await fs.readFile(w.mAbs, 'utf8'));

    m.schemas[1].file = w.cFile;
    await fs.writeFile(w.mAbs, JSON.stringify(m, null, 2) + '\n');
    await fs.writeFile(w.cAbs, CBYTES);
    const manifestBefore = await fs.readFile(w.mAbs, 'utf8');
    const schemasBefore = await listing(w);
    const r = await writeOurs(w, p);

    expect(r).toMatchObject({
      ok: false,
      error: { code: 'contracts_path_conflict', path: w.cAbs, ownerId: two.schema.id },
      isWritten: false,
      aside: null,
    });
    expect(await fs.readFile(w.cAbs, 'utf8')).toBe(CBYTES);
    expect(await fs.readFile(w.mAbs, 'utf8')).toBe(manifestBefore); // the edit of the person is there
    expect(await listing(w)).toEqual(schemasBefore);
  });
});
