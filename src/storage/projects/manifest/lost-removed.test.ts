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
} from '@/storage/projects';
import { fileByOwnId } from '@/storage/projects/contracts/sweep';

/** A project with the schemas X, Y and Z, all as the window holds them. */
async function createStage() {
  const storage = new ScriptedStorage(new MemoryStorage());
  const empty = unwrap(await createProject(storage, { root: '/p', name: 'Chat' }));
  const createdX = unwrap(await createSchema({ adapter: storage, project: empty }, 'X'));
  const createdY = unwrap(await createSchema({ adapter: storage, project: createdX.project }, 'Y'));
  const created = unwrap(await createSchema({ adapter: storage, project: createdY.project }, 'Z'));
  const project = created.project;
  const dir = project.dir;
  const manifest = `${dir}/project.json`;
  const file = (stem: string) => `${dir}/schemas/${stem}.json`;

  interface Raw {
    id: string;
    schemas: { id: string; file: string }[];
  }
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

  const ids = { idX: createdX.schema.id, idY: createdY.schema.id, idZ: created.schema.id };

  return {
    storage,
    project,
    ids,
    createdX,
    createdY,
    createdZ: created,
    manifest,
    file,
    read,
    edit,
    drop,
  };
}

describe('a write names the schemas of the copy that are lost', () => {
  it('a save of another schema names them; one whose own file is in place comes back instead', async () => {
    const stage = await createStage();

    await stage.drop(stage.ids.idY, 'y');
    await stage.drop(stage.ids.idZ);
    const saved = await saveSchema(
      { adapter: stage.storage, project: stage.project },
      stage.createdX.schema,
    );

    expect(saved).toMatchObject({ ok: true, gone: [stage.ids.idY], restored: [stage.ids.idZ] });
    expect(saved).not.toHaveProperty('isLost');
  });

  it('nothing lost: the answer says nothing', async () => {
    const stage = await createStage();

    expect(
      await saveSchema({ adapter: stage.storage, project: stage.project }, stage.createdX.schema),
    ).not.toHaveProperty('gone');
    expect(
      await renameSchema(
        { adapter: stage.storage, project: stage.project },
        { schemaId: stage.ids.idY, name: 'Yy' },
      ),
    ).not.toHaveProperty('gone');
  });

  it('a failed project.json write names the saved schema too; the retry does not', async () => {
    const stage = await createStage();

    await stage.drop(stage.ids.idX, 'x');
    await stage.drop(stage.ids.idY, 'y');
    stage.storage.failOn('writeText', { match: stage.manifest });
    const first = await saveSchema(
      { adapter: stage.storage, project: stage.project },
      stage.createdX.schema,
    );

    expect(first).toMatchObject({ ok: false, error: { isSchemaWritten: true } });
    expect(first.ok ? [] : first.error.gone).toEqual([stage.ids.idY, stage.ids.idX]);
    const retry = await saveSchema(
      { adapter: stage.storage, project: stage.project },
      stage.createdX.schema,
    );

    expect(retry).toMatchObject({ ok: true, restored: [stage.ids.idX], gone: [stage.ids.idY] });
    expect(retry).not.toHaveProperty('isLost');
  });

  it('a file erased under its entry is no loss', async () => {
    const stage = await createStage();

    await stage.storage.inner.remove(stage.file('x'));
    stage.storage.failOn('writeText', { match: stage.manifest });
    const saved = await saveSchema(
      { adapter: stage.storage, project: stage.project },
      stage.createdX.schema,
    );

    expect(saved.ok ? null : saved.error).not.toHaveProperty('gone');
  });
});

describe('a refusal for a lost schema says so', () => {
  it('open: removed, with every lost schema', async () => {
    const stage = await createStage();

    await stage.drop(stage.ids.idX, 'x');
    await stage.drop(stage.ids.idY, 'y');
    const load = await loadSchema(stage.storage, stage.project, stage.ids.idY);

    expect(load).toMatchObject({
      ok: false,
      error: { code: 'not_found', isRemoved: true, gone: [stage.ids.idX, stage.ids.idY] },
    });
  });

  it('open: another schema at the file is a removal, a damaged file under an entry is not', async () => {
    const stage = await createStage();

    await stage.drop(stage.ids.idY);
    await stage.storage.inner.writeText(
      stage.file('y'),
      await stage.storage.inner.readText(stage.file('z')),
    );
    const taken = await loadSchema(stage.storage, stage.project, stage.ids.idY);

    expect(taken).toMatchObject({ ok: false, error: { isRemoved: true } });
    await stage.storage.inner.writeText(stage.file('x'), 'not json');
    const damaged = await loadSchema(stage.storage, stage.project, stage.ids.idX);

    expect(damaged.ok ? null : damaged.error).not.toHaveProperty('isRemoved');
  });

  it('rename: removed, nothing written', async () => {
    const stage = await createStage();

    await stage.drop(stage.ids.idY, 'y');
    const before = await stage.storage.inner.readText(stage.manifest);
    const renamed = await renameSchema(
      { adapter: stage.storage, project: stage.project },
      { schemaId: stage.ids.idY, name: 'New' },
    );

    expect(renamed).toMatchObject({ ok: false, error: { isRemoved: true, gone: [stage.ids.idY] } });
    expect(await stage.storage.inner.readText(stage.manifest)).toBe(before);
  });

  it('"Start over": the lost schema is named, an erased file is not', async () => {
    const stage = await createStage();

    await stage.storage.inner.remove(stage.file('x'));
    const erased = await setAsideContracts(
      { adapter: stage.storage, project: stage.project },
      stage.ids.idX,
    );

    expect(erased).toMatchObject({ ok: false, error: { isSchemaLost: true } });
    expect(erased.ok ? null : erased.error).not.toHaveProperty('gone');
    await stage.drop(stage.ids.idX);
    const removed = await setAsideContracts(
      { adapter: stage.storage, project: stage.project },
      stage.ids.idX,
    );

    expect(removed).toMatchObject({
      ok: false,
      error: { isSchemaLost: true, gone: [stage.ids.idX] },
    });
    expect(await stage.storage.inner.exists(`${stage.project.dir}/schemas/x.contracts.json`)).toBe(
      false,
    );
    expect(emptyContractsFile(stage.ids.idX).schemaId).toBe(stage.ids.idX);
  });
});

describe('two records of one file made outside', () => {
  /** Y's record is pointed at the file of X: the reading drops that record. */
  const point = async (stage: Awaited<ReturnType<typeof createStage>>) =>
    stage.edit((raw) => {
      raw.schemas.find((entry) => entry.id === stage.ids.idY)!.file = 'schemas/x.json';
    });

  it('y.json still there: Y is not lost, its record comes back with its own file', async () => {
    const stage = await createStage();

    await point(stage);
    const saved = await saveSchema(
      { adapter: stage.storage, project: stage.project },
      stage.createdZ.schema,
    );

    expect(saved).toMatchObject({ ok: true, restored: [stage.ids.idY] });
    expect(saved).not.toHaveProperty('gone');
  });

  it('y.json gone too: Y is lost, and its own save puts it back', async () => {
    const stage = await createStage();

    await point(stage);
    await stage.storage.inner.remove(stage.file('y'));
    const other = await saveSchema(
      { adapter: stage.storage, project: stage.project },
      stage.createdZ.schema,
    );

    expect(other).toMatchObject({ ok: true, gone: [stage.ids.idY] });
    const own = await saveSchema(
      { adapter: stage.storage, project: unwrap(other) },
      stage.createdY.schema,
    );

    expect(own).toMatchObject({ ok: true, isLost: true });
  });
});

describe('the unedited save of a schema held as removed writes only what is missing', () => {
  const save = (stage: Awaited<ReturnType<typeof createStage>>) =>
    saveSchema({ adapter: stage.storage, project: stage.project }, stage.createdX.schema, {
      shouldWriteOnlyMissing: true,
    });

  it('its own file without an entry: the entry alone', async () => {
    const stage = await createStage();

    await stage.drop(stage.ids.idX);
    const sheet = await stage.storage.inner.readText(stage.file('x'));

    await stage.storage.inner.writeText(stage.file('x'), `${sheet} `);
    const saved = await save(stage);

    expect(saved).toMatchObject({ ok: true, restored: [stage.ids.idX] });
    expect(await stage.storage.inner.readText(stage.file('x'))).toBe(`${sheet} `);
    expect((await stage.read()).schemas.map((schema) => schema.id)).toContain(stage.ids.idX);
  });

  it('a refusal of that entry says of no written file', async () => {
    const stage = await createStage();

    await stage.drop(stage.ids.idX);
    stage.storage.failOn('writeText', { match: stage.manifest });
    const saved = await save(stage);

    expect(saved).toMatchObject({ ok: false });
    expect(saved).not.toHaveProperty('error.schemaWritten');
    expect(saved).not.toHaveProperty('error.schemaLost');
  });

  it('without project.json the entry is missing too', async () => {
    const stage = await createStage();
    const sheet = await stage.storage.inner.readText(stage.file('x'));

    await stage.storage.inner.remove(stage.manifest);
    const saved = await save(stage);

    expect(saved).toMatchObject({ ok: true, restored: expect.arrayContaining([stage.ids.idX]) });
    expect(await stage.storage.inner.readText(stage.file('x'))).toBe(sheet);
    expect((await stage.read()).schemas).toHaveLength(3);
  });
});

interface ReadPoint {
  path: string;
  nth: number;
}

describe('rename of a schema whose entry is gone: the file read last decides', () => {
  type Stage = Awaited<ReturnType<typeof createStage>>;
  const bytes = async (stage: Stage, path: string) => {
    const isPresent = await stage.storage.inner.exists(path);

    return isPresent ? await stage.storage.inner.readText(path) : null;
  };

  async function asNewerVersion(stage: Stage) {
    const saved = await stage.storage.inner.readText(stage.file('x'));

    return JSON.stringify({ ...JSON.parse(saved), formatVersion: 999 });
  }

  /** Renames X; `change` comes before the `nth` read of `path`. */
  async function renameAround(stage: Stage, { path, nth }: ReadPoint, change: () => Promise<void>) {
    let reads = 0;
    const held = stage.storage.hold(
      'readBytes',
      (filePath) => filePath === path && ++reads === nth,
    );
    const renamed = renameSchema(
      { adapter: stage.storage, project: stage.project },
      { schemaId: stage.ids.idX, name: 'New' },
    );
    const at = await Promise.race([
      held.reached.then(() => 'reached'),
      renamed.then(() => 'the rename ended before that read'),
    ]);

    expect(at).toBe('reached');
    await change();
    const put = {
      idX: await bytes(stage, stage.file('x')),
      manifest: await bytes(stage, stage.manifest),
    };
    const from = stage.storage.log.length;

    held.release();
    const result = await renamed;
    const writes = stage.storage.log.slice(from).filter((call) => /^(write|remove)/.test(call.op));

    return { result, put, writes };
  }

  const sheetOfY = async (stage: Stage) =>
    (await stage.storage.inner.readText(stage.file('y'))) as string;
  const untouched = async (stage: Stage, result: Awaited<ReturnType<typeof renameAround>>) => {
    expect(result.writes).toEqual([]);
    expect(await bytes(stage, stage.file('x'))).toBe(result.put.idX);
    expect(await bytes(stage, stage.manifest)).toBe(result.put.manifest);
  };

  it.each([
    [2, 'Y with a record', true],
    [2, 'Y without one', false],
    [3, 'Y without a record', false],
    [3, 'Y with a BOM', false],
    [3, 'Y of a newer format', false],
  ] as const)(
    'before read %i of x.json lies %s: refused, X removed',
    async (nth, what, hasEntry) => {
      const stage = await createStage();

      await stage.drop(stage.ids.idX);
      let text = await sheetOfY(stage);

      if (what === 'Y with a BOM') {
        text = `\uFEFF${text}`;
      }

      if (what === 'Y of a newer format') {
        text = JSON.stringify({ ...JSON.parse(text), formatVersion: 999 });
      }

      const result = await renameAround(stage, { path: stage.file('x'), nth }, async () => {
        await stage.storage.inner.writeText(stage.file('x'), text);

        if (hasEntry) {
          await stage.edit((raw) => {
            raw.schemas.find((schema) => schema.id === stage.ids.idY)!.file = 'schemas/x.json';
          });
        }
      });

      expect(result.result).toMatchObject({
        ok: false,
        error: { code: 'schema_not_found', isRemoved: true, gone: [stage.ids.idX] },
      });
      await untouched(stage, result);
    },
  );

  it('the file is erased before the last read: not created, X removed', async () => {
    const stage = await createStage();

    await stage.drop(stage.ids.idX);
    const result = await renameAround(stage, { path: stage.file('x'), nth: 3 }, () =>
      stage.storage.inner.remove(stage.file('x')),
    );

    expect(result.result).toMatchObject({
      ok: false,
      error: { code: 'not_found', isRemoved: true },
    });
    await untouched(stage, result);
  });

  it.each([
    ['a sheet without an id', '{"formatVersion":1}', 'corrupt'],
    ['text that is no JSON', 'not json', 'corrupt'],
    ['nothing', '', 'corrupt'],
    ['X of a newer format', 'newer', 'newer_version'],
  ])('before the last read lies %s: refused, X not told as removed', async (_, text, code) => {
    const stage = await createStage();

    await stage.drop(stage.ids.idX);
    const put = text === 'newer' ? await asNewerVersion(stage) : text;
    const result = await renameAround(stage, { path: stage.file('x'), nth: 3 }, () =>
      stage.storage.inner.writeText(stage.file('x'), put),
    );

    expect(result.result).toMatchObject({ ok: false, error: { code } });
    expect(result.result.ok ? null : result.result.error).not.toHaveProperty('isRemoved');
    await untouched(stage, result);
  });

  it('the last read fails: refused, nothing written', async () => {
    const stage = await createStage();

    await stage.drop(stage.ids.idX);
    let reads = 0;

    stage.storage.failOn('readBytes', {
      match: (filePath) => filePath === stage.file('x') && ++reads === 3,
    });
    const from = stage.storage.log.length;
    const renamed = await renameSchema(
      { adapter: stage.storage, project: stage.project },
      { schemaId: stage.ids.idX, name: 'New' },
    );

    expect(renamed).toMatchObject({ ok: false, error: { code: 'io' } });
    expect(renamed.ok ? null : renamed.error).not.toHaveProperty('isRemoved');
    expect(stage.storage.log.slice(from).filter((call) => /^(write|remove)/.test(call.op))).toEqual(
      [],
    );
  });

  it('with other lost schemas: Y put at x.json while they are read stays, all are named', async () => {
    const stage = await createStage();

    await stage.drop(stage.ids.idX);
    const text = await sheetOfY(stage);

    await stage.drop(stage.ids.idY, 'y');
    await stage.drop(stage.ids.idZ, 'z');
    const result = await renameAround(stage, { path: stage.file('z'), nth: 1 }, () =>
      stage.storage.inner.writeText(stage.file('x'), text),
    );

    expect(result.result).toMatchObject({
      ok: false,
      error: { code: 'schema_not_found', isRemoved: true },
    });
    const gone = result.result.ok ? [] : result.result.error.gone;

    expect([...(gone ?? [])].sort()).toEqual([stage.ids.idX, stage.ids.idY, stage.ids.idZ].sort());
    await untouched(stage, result);
  });

  it.each([
    ['its entry is there', 1, false],
    ['its entry is gone', 3, true],
  ])('%s: x.json is read %i times before it is written', async (_, reads, isDropped) => {
    const stage = await createStage();

    if (isDropped) {
      await stage.drop(stage.ids.idX);
    }

    const from = stage.storage.log.length;

    expect(
      (
        await renameSchema(
          { adapter: stage.storage, project: stage.project },
          { schemaId: stage.ids.idX, name: 'New' },
        )
      ).ok,
    ).toBe(true);
    const made = stage.storage.log.slice(from);
    const write = made.findIndex(
      (call) => call.op === 'writeText' && call.path === stage.file('x'),
    );
    const before = made.slice(0, write);

    expect(
      before.filter((call) => call.op === 'readBytes' && call.path === stage.file('x')),
    ).toHaveLength(reads);
  });
});

describe('a contracts file in place of the sheet of a schema whose entry is gone', () => {
  type Stage = Awaited<ReturnType<typeof createStage>>;
  const contracts = (keys: object) => JSON.stringify({ formatVersion: 1, edges: {}, ...keys });

  async function saveOverY(stage: Stage, text: string) {
    await stage.drop(stage.ids.idY);
    await stage.storage.inner.writeText(stage.file('y'), text);

    return saveSchema({ adapter: stage.storage, project: stage.project }, stage.createdX.schema);
  }

  async function entryIds(stage: Stage) {
    const raw = await stage.read();

    return raw.schemas.map((entry) => entry.id);
  }

  it.each<[string, (stage: Stage) => string]>([
    ['of another schema of the project', (stage) => contracts({ schemaId: stage.ids.idZ })],
    ['of a schema outside the project', () => contracts({ schemaId: 'sch_gone' })],
    ['with a numeric id', () => contracts({ id: 1, schemaId: 'sch_gone' })],
  ])('the entry stays removed and the file untouched: contracts %s', async (_, textOf) => {
    const stage = await createStage();
    const text = textOf(stage);

    const saved = await saveOverY(stage, text);

    expect(saved).toMatchObject({ ok: true, gone: [stage.ids.idY] });
    expect(saved).not.toHaveProperty('restored');
    expect(await entryIds(stage)).not.toContain(stage.ids.idY);
    expect(await stage.storage.inner.readText(stage.file('y'))).toBe(text);
  });

  it.each<[string, (stage: Stage) => string]>([
    ['contracts of the schema itself', (stage) => contracts({ schemaId: stage.ids.idY })],
    ['a file without an owner', () => 'not json'],
    ['an id with U+FFFD', () => contracts({ id: 'sch_\uFFFD', schemaId: 'sch_gone' })],
    ['a schemaId with U+FFFD', () => contracts({ schemaId: 'sch_\uFFFD' })],
  ])('the entry comes back over %s', async (_, textOf) => {
    const stage = await createStage();

    const saved = await saveOverY(stage, textOf(stage));

    expect(saved).toMatchObject({ ok: true, restored: [stage.ids.idY] });
    expect(await entryIds(stage)).toContain(stage.ids.idY);
  });

  it('the entry comes back over a file that cannot be read', async () => {
    const stage = await createStage();

    stage.storage.failOn('readBytes', { match: stage.file('y') });
    const saved = await saveOverY(stage, contracts({ schemaId: 'sch_gone' }));

    expect(saved).toMatchObject({ ok: true, restored: [stage.ids.idY] });
  });

  it.each<[string, (stage: Stage) => string]>([
    ['of another schema', () => 'sch_gone'],
    ['of the schema itself', (stage) => stage.ids.idY],
  ])('a name made of the id does not bring the entry back over contracts %s', async (_, owner) => {
    const stage = await createStage();
    const { schemas } = stage.project.manifest;
    const file = fileByOwnId({ id: stage.ids.idY, file: 'schemas/y.json' }, schemas);
    const renamed = schemas.map((schema) =>
      schema.id === stage.ids.idY ? { ...schema, file } : schema,
    );
    const project = { ...stage.project, manifest: { ...stage.project.manifest, schemas: renamed } };

    await stage.drop(stage.ids.idY);
    await stage.storage.inner.writeText(
      `${stage.project.dir}/${file}`,
      contracts({ schemaId: owner(stage) }),
    );
    const saved = await saveSchema({ adapter: stage.storage, project }, stage.createdX.schema);

    expect(saved).toMatchObject({ ok: true, gone: [stage.ids.idY] });
  });
});
