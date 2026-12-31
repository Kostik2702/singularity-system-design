import { describe, expect, it } from 'vitest';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { unmarkedBase } from '@/storage/testing/contracts-base';
import { saveContracts, setAsideContracts } from './contracts';
import { DIR, SCHEMAS, setup, docOf, textOf, put, withSchemas, onDiskToo } from './testing/room';

describe('the schema file under an entry that is whole', () => {
  const writes = (storage: ScriptedStorage) =>
    storage.log.filter((call) => call.op.startsWith('write') || call.op === 'remove');

  type Made = Awaited<ReturnType<typeof setup>>;
  const file = `${SCHEMAS}/orders.json`;
  const rows: [string, string, (made: Made) => Promise<void> | void][] = [
    [
      'another schema',
      'schema_mismatch',
      (prepared) => prepared.storage.writeText(file, '{"id":"sch_third"}'),
    ],
    [
      'a newer format',
      'newer_version',
      (prepared) =>
        prepared.storage.writeText(file, JSON.stringify({ ...prepared.schema, formatVersion: 99 })),
    ],
    [
      'a failed read',
      'io',
      (prepared) =>
        prepared.storage.failOn('readBytes', { match: (path) => path === file, times: Infinity }),
    ],
  ];

  it.each(rows)('%s: %s, no copy and nothing written', async (_, code, apply) => {
    for (const manifest of ['whole', 'absent']) {
      const made = await setup();
      const { storage, project, schema, contractsPath } = made;

      await put(storage, contractsPath, textOf(docOf(schema.id)));

      if (manifest === 'absent') {
        await storage.remove(`${DIR}/project.json`);
      }

      await apply(made);
      storage.log.length = 0;

      for (const result of [
        await saveContracts(
          { adapter: storage, project },
          { schemaId: schema.id, doc: docOf(schema.id), base: unmarkedBase(docOf(schema.id)) },
        ),
        await setAsideContracts({ adapter: storage, project }, schema.id),
      ]) {
        expect(result, manifest).toMatchObject({
          ok: false,
          error: { code },
          isWritten: false,
          aside: null,
        });
      }

      expect(writes(storage), manifest).toEqual([]);
    }
  });

  it('no project.json and no schema file: refused, the schema is to be saved first', async () => {
    const { storage, project, schema } = await setup();

    await storage.remove(`${DIR}/project.json`);
    await storage.remove(file);
    expect(
      await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc: docOf(schema.id), base: unmarkedBase(docOf(schema.id)) },
      ),
    ).toMatchObject({
      ok: false,
      isWritten: false,
      error: { code: 'schema_not_found', isSchemaLost: true },
    });
  });

  /** "Start over" told about another file than `project.json` names now; `there` is what lies at the new one. */
  it.each([
    ['nothing', null, 'contracts_path_conflict'],
    ['its own contracts', null, 'contracts_path_conflict'],
    ['the contracts of a live schema', 'sch_live', 'schema_mismatch'],
  ])(
    'the file the user was told about is another now, %s there: refused',
    async (name, owner, code) => {
      const { storage, project, schema, contractsPath } = await setup();
      const moved = `${SCHEMAS}/moved.contracts.json`;

      await storage.writeText(`${SCHEMAS}/moved.json`, await storage.readText(file));

      if (name !== 'nothing') {
        await put(storage, moved, textOf(docOf(owner ?? schema.id)));
      }

      const entry = project.manifest.schemas[0]!;
      const listed = [{ ...entry, file: 'schemas/moved.json' }];

      if (owner) {
        listed.push({ id: owner, file: 'schemas/live.json', name: 'Live' });
      }

      const now = withSchemas(project, listed);

      await onDiskToo(storage, now);
      await put(storage, contractsPath, textOf(docOf(schema.id)));
      storage.log.length = 0;

      const result = await setAsideContracts({ adapter: storage, project: now }, schema.id, {
        file: 'schemas/orders.contracts.json',
      });

      expect(result).toMatchObject({ ok: false, error: { code }, isWritten: false, aside: null });
      expect(writes(storage)).toEqual([]);
    },
  );
});
