import { describe, expect, it } from 'vitest';
import { emptyContractsFile } from '../../model/contracts';
import { MemoryStorage } from '../adapters/memory/memory-storage';
import { unwrap } from '../testing/results';
import { ScriptedStorage } from '../testing/scripted-storage';
import {
  createProject,
  createSchema,
  loadSchema,
  renameSchema,
  saveSchema,
  setAsideContracts,
} from '.';

/** A project with the schemas X, Y and Z, all as the window holds them. */
async function stage() {
  const storage = new ScriptedStorage(new MemoryStorage());
  const empty = unwrap(await createProject(storage, '/p', 'Chat'));
  const x = unwrap(await createSchema(storage, empty, 'X'));
  const y = unwrap(await createSchema(storage, x.project, 'Y'));
  const z = unwrap(await createSchema(storage, y.project, 'Z'));
  const project = z.project;
  const dir = project.dir;
  const manifest = `${dir}/project.json`;
  const file = (stem: string) => `${dir}/schemas/${stem}.json`;
  type Raw = { id: string; schemas: { id: string; file: string }[] };
  const read = async () => JSON.parse(await storage.inner.readText(manifest)) as Raw;
  const edit = async (change: (raw: Raw) => void) => {
    const raw = await read();
    change(raw);
    await storage.inner.writeText(manifest, JSON.stringify(raw));
  };
  const drop = async (id: string, stem?: string) => {
    await edit((raw) => {
      raw.schemas = raw.schemas.filter((entry) => entry.id !== id);
    });
    if (stem !== undefined) await storage.inner.remove(file(stem));
  };
  const ids = { x: x.schema.id, y: y.schema.id, z: z.schema.id };
  return { storage, project, ids, x, y, z, manifest, file, read, edit, drop };
}

describe('a write names the schemas of the copy that are lost (SSD-835, FR-9)', () => {
  it('a save of another schema names them; one whose own file is in place comes back instead', async () => {
    const s = await stage();
    await s.drop(s.ids.y, 'y');
    await s.drop(s.ids.z);
    const saved = await saveSchema(s.storage, s.project, s.x.schema);
    expect(saved).toMatchObject({ ok: true, gone: [s.ids.y], restored: [s.ids.z] });
    expect(saved).not.toHaveProperty('lost');
  });

  it('nothing lost: the answer says nothing', async () => {
    const s = await stage();
    expect(await saveSchema(s.storage, s.project, s.x.schema)).not.toHaveProperty('gone');
    expect(await renameSchema(s.storage, s.project, s.ids.y, 'Yy')).not.toHaveProperty('gone');
  });

  it('a failed project.json write names the saved schema too; the retry does not (G-30)', async () => {
    const s = await stage();
    await s.drop(s.ids.x, 'x');
    await s.drop(s.ids.y, 'y');
    s.storage.failOn('writeText', s.manifest);
    const first = await saveSchema(s.storage, s.project, s.x.schema);
    expect(first).toMatchObject({ ok: false, error: { schemaWritten: true } });
    expect(first.ok ? [] : first.error.gone).toEqual([s.ids.y, s.ids.x]);
    const retry = await saveSchema(s.storage, s.project, s.x.schema);
    expect(retry).toMatchObject({ ok: true, restored: [s.ids.x], gone: [s.ids.y] });
    expect(retry).not.toHaveProperty('lost');
  });

  it('a file erased under its entry is no loss', async () => {
    const s = await stage();
    await s.storage.inner.remove(s.file('x'));
    s.storage.failOn('writeText', s.manifest);
    const saved = await saveSchema(s.storage, s.project, s.x.schema);
    expect(saved.ok ? null : saved.error).not.toHaveProperty('gone');
  });
});

describe('a refusal for a lost schema says so (FR-13)', () => {
  it('open: removed, with every lost schema', async () => {
    const s = await stage();
    await s.drop(s.ids.x, 'x');
    await s.drop(s.ids.y, 'y');
    const load = await loadSchema(s.storage, s.project, s.ids.y);
    expect(load).toMatchObject({
      ok: false,
      error: { code: 'not_found', removed: true, gone: [s.ids.x, s.ids.y] },
    });
  });

  it('open: another schema at the file is a removal, a damaged file under an entry is not', async () => {
    const s = await stage();
    await s.drop(s.ids.y);
    await s.storage.inner.writeText(s.file('y'), await s.storage.inner.readText(s.file('z')));
    const taken = await loadSchema(s.storage, s.project, s.ids.y);
    expect(taken).toMatchObject({ ok: false, error: { removed: true } });
    await s.storage.inner.writeText(s.file('x'), 'not json');
    const damaged = await loadSchema(s.storage, s.project, s.ids.x);
    expect(damaged.ok ? null : damaged.error).not.toHaveProperty('removed');
  });

  it('rename: removed, nothing written', async () => {
    const s = await stage();
    await s.drop(s.ids.y, 'y');
    const before = await s.storage.inner.readText(s.manifest);
    const renamed = await renameSchema(s.storage, s.project, s.ids.y, 'New');
    expect(renamed).toMatchObject({ ok: false, error: { removed: true, gone: [s.ids.y] } });
    expect(await s.storage.inner.readText(s.manifest)).toBe(before);
  });

  it('"Start over": the lost schema is named, an erased file is not', async () => {
    const s = await stage();
    await s.storage.inner.remove(s.file('x'));
    const erased = await setAsideContracts(s.storage, s.project, s.ids.x);
    expect(erased).toMatchObject({ ok: false, error: { schemaLost: true } });
    expect(erased.ok ? null : erased.error).not.toHaveProperty('gone');
    await s.drop(s.ids.x);
    const removed = await setAsideContracts(s.storage, s.project, s.ids.x);
    expect(removed).toMatchObject({ ok: false, error: { schemaLost: true, gone: [s.ids.x] } });
    expect(await s.storage.inner.exists(`${s.project.dir}/schemas/x.contracts.json`)).toBe(false);
    expect(emptyContractsFile(s.ids.x).schemaId).toBe(s.ids.x);
  });
});

describe('two records of one file made outside (SSD-796)', () => {
  /** Y's record is pointed at the file of X: the reading drops that record. */
  const point = async (s: Awaited<ReturnType<typeof stage>>) =>
    s.edit((raw) => {
      raw.schemas.find((entry) => entry.id === s.ids.y)!.file = 'schemas/x.json';
    });

  it('y.json still there: Y is not lost, its record comes back with its own file', async () => {
    const s = await stage();
    await point(s);
    const saved = await saveSchema(s.storage, s.project, s.z.schema);
    expect(saved).toMatchObject({ ok: true, restored: [s.ids.y] });
    expect(saved).not.toHaveProperty('gone');
  });

  it('y.json gone too: Y is lost, and its own save puts it back', async () => {
    const s = await stage();
    await point(s);
    await s.storage.inner.remove(s.file('y'));
    const other = await saveSchema(s.storage, s.project, s.z.schema);
    expect(other).toMatchObject({ ok: true, gone: [s.ids.y] });
    const own = await saveSchema(s.storage, unwrap(other), s.y.schema);
    expect(own).toMatchObject({ ok: true, lost: true });
  });
});

describe('the unedited save of a schema held as removed writes only what is missing (SSD-835, G-53)', () => {
  const save = (s: Awaited<ReturnType<typeof stage>>) =>
    saveSchema(s.storage, s.project, s.x.schema, { onlyGone: true });

  it('its own file without an entry: the entry alone', async () => {
    const s = await stage();
    await s.drop(s.ids.x);
    const sheet = await s.storage.inner.readText(s.file('x'));
    await s.storage.inner.writeText(s.file('x'), `${sheet} `);
    const saved = await save(s);
    expect(saved).toMatchObject({ ok: true, restored: [s.ids.x] });
    expect(await s.storage.inner.readText(s.file('x'))).toBe(`${sheet} `);
    expect((await s.read()).schemas.map((e) => e.id)).toContain(s.ids.x);
  });

  it('a refusal of that entry says of no written file', async () => {
    const s = await stage();
    await s.drop(s.ids.x);
    s.storage.failOn('writeText', s.manifest);
    const saved = await save(s);
    expect(saved).toMatchObject({ ok: false });
    expect(saved).not.toHaveProperty('error.schemaWritten');
    expect(saved).not.toHaveProperty('error.schemaLost');
  });

  it('without project.json the entry is missing too', async () => {
    const s = await stage();
    const sheet = await s.storage.inner.readText(s.file('x'));
    await s.storage.inner.remove(s.manifest);
    const saved = await save(s);
    expect(saved).toMatchObject({ ok: true, restored: expect.arrayContaining([s.ids.x]) });
    expect(await s.storage.inner.readText(s.file('x'))).toBe(sheet);
    expect((await s.read()).schemas).toHaveLength(3);
  });
});
