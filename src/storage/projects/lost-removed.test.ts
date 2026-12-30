import { describe, expect, it } from 'vitest';
import { emptyContractsFile } from '@/model/contracts';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { unwrap } from '@/storage/testing/results';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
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
  const empty = unwrap(await createProject(storage, { root: '/p', name: 'Chat' }));
  const x = unwrap(await createSchema({ adapter: storage, project: empty }, 'X'));
  const y = unwrap(await createSchema({ adapter: storage, project: x.project }, 'Y'));
  const z = unwrap(await createSchema({ adapter: storage, project: y.project }, 'Z'));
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

    if (stem !== undefined) {
      await storage.inner.remove(file(stem));
    }
  };

  const ids = { x: x.schema.id, y: y.schema.id, z: z.schema.id };

  return { storage, project, ids, x, y, z, manifest, file, read, edit, drop };
}

describe('a write names the schemas of the copy that are lost (SSD-835, FR-9)', () => {
  it('a save of another schema names them; one whose own file is in place comes back instead', async () => {
    const s = await stage();

    await s.drop(s.ids.y, 'y');
    await s.drop(s.ids.z);
    const saved = await saveSchema({ adapter: s.storage, project: s.project }, s.x.schema);

    expect(saved).toMatchObject({ ok: true, gone: [s.ids.y], restored: [s.ids.z] });
    expect(saved).not.toHaveProperty('isLost');
  });

  it('nothing lost: the answer says nothing', async () => {
    const s = await stage();

    expect(
      await saveSchema({ adapter: s.storage, project: s.project }, s.x.schema),
    ).not.toHaveProperty('gone');
    expect(
      await renameSchema(
        { adapter: s.storage, project: s.project },
        { schemaId: s.ids.y, name: 'Yy' },
      ),
    ).not.toHaveProperty('gone');
  });

  it('a failed project.json write names the saved schema too; the retry does not (G-30)', async () => {
    const s = await stage();

    await s.drop(s.ids.x, 'x');
    await s.drop(s.ids.y, 'y');
    s.storage.failOn('writeText', { match: s.manifest });
    const first = await saveSchema({ adapter: s.storage, project: s.project }, s.x.schema);

    expect(first).toMatchObject({ ok: false, error: { isSchemaWritten: true } });
    expect(first.ok ? [] : first.error.gone).toEqual([s.ids.y, s.ids.x]);
    const retry = await saveSchema({ adapter: s.storage, project: s.project }, s.x.schema);

    expect(retry).toMatchObject({ ok: true, restored: [s.ids.x], gone: [s.ids.y] });
    expect(retry).not.toHaveProperty('isLost');
  });

  it('a file erased under its entry is no loss', async () => {
    const s = await stage();

    await s.storage.inner.remove(s.file('x'));
    s.storage.failOn('writeText', { match: s.manifest });
    const saved = await saveSchema({ adapter: s.storage, project: s.project }, s.x.schema);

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
      error: { code: 'not_found', isRemoved: true, gone: [s.ids.x, s.ids.y] },
    });
  });

  it('open: another schema at the file is a removal, a damaged file under an entry is not', async () => {
    const s = await stage();

    await s.drop(s.ids.y);
    await s.storage.inner.writeText(s.file('y'), await s.storage.inner.readText(s.file('z')));
    const taken = await loadSchema(s.storage, s.project, s.ids.y);

    expect(taken).toMatchObject({ ok: false, error: { isRemoved: true } });
    await s.storage.inner.writeText(s.file('x'), 'not json');
    const damaged = await loadSchema(s.storage, s.project, s.ids.x);

    expect(damaged.ok ? null : damaged.error).not.toHaveProperty('isRemoved');
  });

  it('rename: removed, nothing written', async () => {
    const s = await stage();

    await s.drop(s.ids.y, 'y');
    const before = await s.storage.inner.readText(s.manifest);
    const renamed = await renameSchema(
      { adapter: s.storage, project: s.project },
      { schemaId: s.ids.y, name: 'New' },
    );

    expect(renamed).toMatchObject({ ok: false, error: { isRemoved: true, gone: [s.ids.y] } });
    expect(await s.storage.inner.readText(s.manifest)).toBe(before);
  });

  it('"Start over": the lost schema is named, an erased file is not', async () => {
    const s = await stage();

    await s.storage.inner.remove(s.file('x'));
    const erased = await setAsideContracts({ adapter: s.storage, project: s.project }, s.ids.x);

    expect(erased).toMatchObject({ ok: false, error: { isSchemaLost: true } });
    expect(erased.ok ? null : erased.error).not.toHaveProperty('gone');
    await s.drop(s.ids.x);
    const removed = await setAsideContracts({ adapter: s.storage, project: s.project }, s.ids.x);

    expect(removed).toMatchObject({ ok: false, error: { isSchemaLost: true, gone: [s.ids.x] } });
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
    const saved = await saveSchema({ adapter: s.storage, project: s.project }, s.z.schema);

    expect(saved).toMatchObject({ ok: true, restored: [s.ids.y] });
    expect(saved).not.toHaveProperty('gone');
  });

  it('y.json gone too: Y is lost, and its own save puts it back', async () => {
    const s = await stage();

    await point(s);
    await s.storage.inner.remove(s.file('y'));
    const other = await saveSchema({ adapter: s.storage, project: s.project }, s.z.schema);

    expect(other).toMatchObject({ ok: true, gone: [s.ids.y] });
    const own = await saveSchema({ adapter: s.storage, project: unwrap(other) }, s.y.schema);

    expect(own).toMatchObject({ ok: true, isLost: true });
  });
});

describe('the unedited save of a schema held as removed writes only what is missing (SSD-835, G-53)', () => {
  const save = (s: Awaited<ReturnType<typeof stage>>) =>
    saveSchema({ adapter: s.storage, project: s.project }, s.x.schema, {
      shouldWriteOnlyMissing: true,
    });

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
    s.storage.failOn('writeText', { match: s.manifest });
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

describe('rename of a schema whose entry is gone: the file read last decides (SSD-944)', () => {
  type Stage = Awaited<ReturnType<typeof stage>>;
  const bytes = async (s: Stage, path: string) =>
    (await s.storage.inner.exists(path)) ? await s.storage.inner.readText(path) : null;

  /** Renames X; `change` comes before the `nth` read of `path`. */
  async function renameAround(s: Stage, path: string, nth: number, change: () => Promise<void>) {
    let reads = 0;
    const held = s.storage.hold('readBytes', (p) => p === path && ++reads === nth);
    const renamed = renameSchema(
      { adapter: s.storage, project: s.project },
      { schemaId: s.ids.x, name: 'New' },
    );
    const at = await Promise.race([
      held.reached.then(() => 'reached'),
      renamed.then(() => 'the rename ended before that read'),
    ]);

    expect(at).toBe('reached');
    await change();
    const put = { x: await bytes(s, s.file('x')), manifest: await bytes(s, s.manifest) };
    const from = s.storage.log.length;

    held.release();
    const result = await renamed;
    const writes = s.storage.log.slice(from).filter((call) => /^(write|remove)/.test(call.op));

    return { result, put, writes };
  }

  const sheetOfY = async (s: Stage) => (await s.storage.inner.readText(s.file('y'))) as string;
  const untouched = async (s: Stage, r: Awaited<ReturnType<typeof renameAround>>) => {
    expect(r.writes).toEqual([]);
    expect(await bytes(s, s.file('x'))).toBe(r.put.x);
    expect(await bytes(s, s.manifest)).toBe(r.put.manifest);
  };

  it.each([
    [2, 'Y with a record', true],
    [2, 'Y without one', false],
    [3, 'Y without a record', false],
    [3, 'Y with a BOM', false],
    [3, 'Y of a newer format', false],
  ] as const)('before read %i of x.json lies %s: refused, X removed', async (nth, what, entry) => {
    const s = await stage();

    await s.drop(s.ids.x);
    let text = await sheetOfY(s);

    if (what === 'Y with a BOM') {
      text = `\uFEFF${text}`;
    }

    if (what === 'Y of a newer format') {
      text = JSON.stringify({ ...JSON.parse(text), formatVersion: 999 });
    }

    const r = await renameAround(s, s.file('x'), nth, async () => {
      await s.storage.inner.writeText(s.file('x'), text);

      if (entry) {
        await s.edit((raw) => {
          raw.schemas.find((e) => e.id === s.ids.y)!.file = 'schemas/x.json';
        });
      }
    });

    expect(r.result).toMatchObject({
      ok: false,
      error: { code: 'schema_not_found', isRemoved: true, gone: [s.ids.x] },
    });
    await untouched(s, r);
  });

  it('the file is erased before the last read: not created, X removed', async () => {
    const s = await stage();

    await s.drop(s.ids.x);
    const r = await renameAround(s, s.file('x'), 3, () => s.storage.inner.remove(s.file('x')));

    expect(r.result).toMatchObject({ ok: false, error: { code: 'not_found', isRemoved: true } });
    await untouched(s, r);
  });

  it.each([
    ['a sheet without an id', '{"formatVersion":1}', 'corrupt'],
    ['text that is no JSON', 'not json', 'corrupt'],
    ['nothing', '', 'corrupt'],
    ['X of a newer format', 'newer', 'newer_version'],
  ])('before the last read lies %s: refused, X not told as removed', async (_n, text, code) => {
    const s = await stage();

    await s.drop(s.ids.x);
    const put =
      text === 'newer'
        ? JSON.stringify({
            ...JSON.parse(await s.storage.inner.readText(s.file('x'))),
            formatVersion: 999,
          })
        : text;
    const r = await renameAround(s, s.file('x'), 3, () =>
      s.storage.inner.writeText(s.file('x'), put),
    );

    expect(r.result).toMatchObject({ ok: false, error: { code } });
    expect(r.result.ok ? null : r.result.error).not.toHaveProperty('isRemoved');
    await untouched(s, r);
  });

  it('the last read fails: refused, nothing written', async () => {
    const s = await stage();

    await s.drop(s.ids.x);
    let reads = 0;

    s.storage.failOn('readBytes', { match: (p) => p === s.file('x') && ++reads === 3 });
    const from = s.storage.log.length;
    const renamed = await renameSchema(
      { adapter: s.storage, project: s.project },
      { schemaId: s.ids.x, name: 'New' },
    );

    expect(renamed).toMatchObject({ ok: false, error: { code: 'io' } });
    expect(renamed.ok ? null : renamed.error).not.toHaveProperty('isRemoved');
    expect(s.storage.log.slice(from).filter((c) => /^(write|remove)/.test(c.op))).toEqual([]);
  });

  it('with other lost schemas: Y put at x.json while they are read stays, all are named', async () => {
    const s = await stage();

    await s.drop(s.ids.x);
    const text = await sheetOfY(s);

    await s.drop(s.ids.y, 'y');
    await s.drop(s.ids.z, 'z');
    const r = await renameAround(s, s.file('z'), 1, () =>
      s.storage.inner.writeText(s.file('x'), text),
    );

    expect(r.result).toMatchObject({
      ok: false,
      error: { code: 'schema_not_found', isRemoved: true },
    });
    // the one found by the last read is named after the others
    const gone = r.result.ok ? [] : r.result.error.gone;

    expect([...(gone ?? [])].sort()).toEqual([s.ids.x, s.ids.y, s.ids.z].sort());
    await untouched(s, r);
  });

  it.each([
    ['its entry is there', 1, false],
    ['its entry is gone', 3, true],
  ])('%s: x.json is read %i times before it is written (NFR-1)', async (_n, reads, dropped) => {
    const s = await stage();

    if (dropped) {
      await s.drop(s.ids.x);
    }

    const from = s.storage.log.length;

    expect(
      (
        await renameSchema(
          { adapter: s.storage, project: s.project },
          { schemaId: s.ids.x, name: 'New' },
        )
      ).ok,
    ).toBe(true);
    const made = s.storage.log.slice(from);
    const write = made.findIndex((c) => c.op === 'writeText' && c.path === s.file('x'));
    const before = made.slice(0, write);

    expect(before.filter((c) => c.op === 'readBytes' && c.path === s.file('x'))).toHaveLength(
      reads,
    );
  });
});
