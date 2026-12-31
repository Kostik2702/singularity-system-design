import { describe, expect, it } from 'vitest';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import { serializeSchema } from '@/storage/serialization';
import { unwrap } from '@/storage/testing/results';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { LATER_DAY, clockAt } from '@/storage/testing/clock';
import { readBase, unmarkedBase } from '@/storage/testing/contracts-base';
import { saveContracts, setAsideContracts } from './contracts';
import {
  DIR,
  SCHEMAS,
  setup,
  docOf,
  textOf,
  put,
  names,
  withSchemas,
  onDiskToo,
} from './testing/room';

describe('the contracts of a schema that another writer deleted or moved', () => {
  const MANIFEST = `${DIR}/project.json`;
  const gone = async () => {
    const made = await setup();

    await onDiskToo(made.storage, withSchemas(made.project, []));

    return { ...made, file: `${SCHEMAS}/orders.json` };
  };

  const writes = (storage: ScriptedStorage) =>
    storage.log.filter((call) => call.op.startsWith('write') || call.op === 'remove');

  type Break = (made: Awaited<ReturnType<typeof gone>>) => Promise<void> | void;
  const rows: [string, Break][] = [
    [
      'schema_not_found',
      async (prepared) => {
        await prepared.storage.remove(prepared.file);
        await prepared.storage.remove(prepared.contractsPath);
      },
    ],
    [
      'schema_mismatch',
      (prepared) => prepared.storage.writeText(prepared.file, '{"id":"sch_third"}'),
    ],
    [
      'newer_version',
      (prepared) =>
        prepared.storage.writeText(
          prepared.file,
          JSON.stringify({ ...prepared.schema, formatVersion: 99 }),
        ),
    ],
    [
      'io',
      (prepared) =>
        prepared.storage.failOn('readBytes', {
          match: (path) => path === prepared.file,
          times: Infinity,
        }),
    ],
  ];

  it.each(rows)('%s: neither a write nor "Start over" writes anything', async (code, apply) => {
    const made = await gone();
    const { storage, project, schema, contractsPath } = made;

    await put(storage, contractsPath, textOf(docOf(schema.id)));
    await apply(made);
    storage.log.length = 0;

    for (const result of [
      await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc: docOf(schema.id), base: unmarkedBase(docOf(schema.id)) },
      ),
      await setAsideContracts({ adapter: storage, project }, schema.id),
    ]) {
      expect(result).toMatchObject({ ok: false, error: { code }, isWritten: false, aside: null });
    }

    expect(writes(storage)).toEqual([]);
  });

  it('the file is gone and its contracts lie there: they are written, project.json is not', async () => {
    const { storage, project, schema, file, contractsPath } = await gone();

    await put(storage, contractsPath, textOf(docOf(schema.id)));
    await storage.remove(file);
    storage.log.length = 0;

    const result = await saveContracts(
      { adapter: storage, project },
      {
        schemaId: schema.id,
        doc: docOf(schema.id),
        base: unmarkedBase(docOf(schema.id)),
      },
    );

    expect(result).toMatchObject({ ok: true, isLost: true, value: { aside: null } });
    expect(result.ok && result.value.project).toBe(project);
    expect(writes(storage).map((call) => call.path)).toEqual([contractsPath]);

    // "Start over" has no such exception
    expect(await setAsideContracts({ adapter: storage, project }, schema.id)).toMatchObject({
      ok: false,
      error: { code: 'schema_not_found', isSchemaLost: true },
    });
  });

  it('the file of the schema is there: the write passes and the entry comes back', async () => {
    const { storage, project, schema } = await gone();
    const doc = docOf(schema.id);

    unwrap(
      await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc, base: unmarkedBase(doc) },
        clockAt(LATER_DAY),
      ),
    );

    expect(JSON.parse(await storage.readText(MANIFEST)).schemas).toMatchObject([{ id: schema.id }]);
  });

  /**
   * The files and the entry of the schema were moved to `moved.*` elsewhere; `there` lies at the new contracts path.
   */
  const moved = async (there: string | null) => {
    const made = await setup();
    const { storage, project, schema, contractsPath } = made;
    const entry = { ...project.manifest.schemas[0]!, file: 'schemas/moved.json' };
    const other = { id: 'sch_other', file: 'schemas/other.json', name: 'Other' };

    await onDiskToo(storage, withSchemas(project, [entry, other]));
    await put(storage, `${SCHEMAS}/moved.json`, serializeSchema(schema));
    await put(storage, contractsPath, textOf(docOf(schema.id)));
    const target = `${SCHEMAS}/moved.contracts.json`;

    if (there !== null) {
      await put(storage, target, there);
    }

    const base = await readBase(storage, project, schema.id);

    return { ...made, target, base };
  };

  const copies = async (storage: StorageAdapter): Promise<string[]> =>
    (await names(storage)).filter((name) => name.endsWith('.bak.json'));

  it.each([
    ['nothing there: written, no copy', null, 0],
    ['its own file there: written, no copy', 'own', 0],
    ['a file that is not JSON there: written, one copy', '{', 1],
    ['the file of no schema of the project there: written, one copy', textOf(docOf('sch_gone')), 1],
  ])('ours moved, %s', async (_, there, count) => {
    const made = await moved(null);
    const { storage, project, schema, target, base } = made;

    if (there !== null) {
      await put(storage, target, there === 'own' ? textOf(docOf(schema.id)) : there);
    }

    const doc = docOf(schema.id, { e_2: [] });

    const saved = unwrap(
      await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc, base },
        clockAt(LATER_DAY),
      ),
    );

    await expect(storage.readText(target)).resolves.toBe(textOf(doc));
    expect(await copies(storage)).toHaveLength(count);
    expect(saved.project.manifest.schemas[0]!.file).toBe('schemas/moved.json');
  });

  it('ours moved onto the contracts of another schema: schema_mismatch, both files as they were', async () => {
    const theirs = textOf(docOf('sch_other'));
    const { storage, project, schema, target, base } = await moved(theirs);

    storage.log.length = 0;

    for (const result of [
      await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc: docOf(schema.id), base },
        clockAt(LATER_DAY),
      ),
      await setAsideContracts({ adapter: storage, project }, schema.id, clockAt(LATER_DAY)),
    ]) {
      expect(result).toMatchObject({
        ok: false,
        error: { code: 'schema_mismatch', path: target, schemaId: 'sch_other' },
        isWritten: false,
        aside: null,
      });
    }

    expect(writes(storage)).toEqual([]);
  });

  it('the mark of the file read at the old path is not taken for the one at the new path', async () => {
    const { storage, project, schema, target, base } = await moved(null);
    const mark = base.kind === 'ours' ? base.mark : null;

    await put(storage, target, textOf(docOf(schema.id, { e_2: [] })));
    storage.setFileMark(target, mark);
    storage.log.length = 0;

    const saved = unwrap(
      await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc: docOf(schema.id), base },
        clockAt(LATER_DAY),
      ),
    );

    expect(storage.log.filter((call) => call.path === target).map((call) => call.op)).toEqual([
      'fileMark',
      'readBytes',
      'fileMark',
      'writeText',
      'fileMark',
    ]);
    expect(saved.aside).not.toBeNull();
  });

  it.each(['write', 'start over'])(
    'the path given away between the two reads (%s): the file is removed, written false',
    async (operation) => {
      const { storage, project, schema, contractsPath } = await setup();

      await put(storage, contractsPath, textOf(docOf(schema.id)));
      const read = storage.readText.bind(storage);
      let reads = 0;

      storage.readText = async (path) => {
        const text = await read(path);

        if (path === MANIFEST && ++reads === 1) {
          await storage.inner.writeText(
            MANIFEST,
            JSON.stringify({
              ...project.manifest,
              schemas: [{ id: 'sch_y', file: 'schemas/orders.json', name: 'Y' }],
            }),
          );
        }

        return text;
      };

      const place = { adapter: storage, project };
      const written = {
        schemaId: schema.id,
        doc: docOf(schema.id),
        base: unmarkedBase(docOf(schema.id)),
      } as const;
      const result =
        operation === 'write'
          ? await saveContracts(place, written)
          : await setAsideContracts(place, schema.id, clockAt(LATER_DAY));

      expect(result).toMatchObject({
        ok: false,
        error: { code: 'contracts_path_conflict', ownerId: 'sch_y' },
        isWritten: false,
      });
      expect((await names(storage)).includes('orders.contracts.json')).toBe(false);
      expect(await copies(storage)).toHaveLength(operation === 'write' ? 0 : 1);
    },
  );
});
