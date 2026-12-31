import { describe, expect, it } from 'vitest';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import type { ProjectResult } from '@/common/types/storage/projects/project';
import { unwrap } from '@/storage/testing/results';
import { unmarkedBase } from '@/storage/testing/contracts-base';
import { saveContracts, setAsideContracts } from './contracts';
import {
  DIR,
  type Fixture,
  setup,
  docOf,
  textOf,
  put,
  withoutManifestRead,
  names,
  errorOf,
} from './testing/room';

interface ClashFields {
  clash: string | undefined;
  file: string;
}

/** A clash with a schema file names no `clash`; one with a contracts file names it and the entry file. */
function expectClashFields(error: object, { clash, file }: ClashFields) {
  if (clash === undefined) {
    expect(error).not.toHaveProperty('clash');
    expect(error).not.toHaveProperty('ownerFile');
  } else {
    expect(error).toHaveProperty('clash', clash);
    expect(error).toHaveProperty('ownerFile', file);
  }
}

describe('a write of the contracts counts the entries another writer added to project.json', () => {
  const MANIFEST = `${DIR}/project.json`;

  /** The entry `entry` appears in `project.json` on disk, while `project` in memory does not know it. */
  async function addOnDisk(
    storage: StorageAdapter,
    entry: { id: string; file: string; name: string },
  ): Promise<string> {
    const manifest = JSON.parse(await storage.readText(MANIFEST)) as { schemas: unknown[] };

    manifest.schemas.push(entry);
    await storage.writeText(MANIFEST, JSON.stringify(manifest));

    return storage.readText(MANIFEST);
  }

  const attempts = {
    'saveContracts, base ours': (fixture: Fixture) =>
      saveContracts(
        { adapter: fixture.storage, project: fixture.project },
        {
          schemaId: fixture.schema.id,
          doc: docOf(fixture.schema.id, { e_2: [] }),
          base: unmarkedBase(docOf(fixture.schema.id)),
        },
      ),
    'saveContracts, base absent': (fixture: Fixture) =>
      saveContracts(
        { adapter: fixture.storage, project: fixture.project },
        { schemaId: fixture.schema.id, doc: docOf(fixture.schema.id), base: { kind: 'absent' } },
      ),
    setAsideContracts: (fixture: Fixture) =>
      setAsideContracts({ adapter: fixture.storage, project: fixture.project }, fixture.schema.id),
  };

  describe.each([
    ['schemas/orders.contracts.json', undefined],
    ['schemas/Orders.Contracts.JSON', undefined],
    ['schemas/orders', 'contracts'],
  ] as const)('the added entry has the file %s', (file, clash) => {
    it.each(Object.entries(attempts))(
      '%s: refused at the first call, the files stay as they are',
      async (_name, run) => {
        const fixture = await setup();
        const { storage, contractsPath } = fixture;
        const contractsBytes = textOf(docOf(fixture.schema.id));

        await put(storage, contractsPath, contractsBytes);
        const manifestBefore = await addOnDisk(storage, { id: 'sch_ext', file, name: 'Ext' });
        const memoryBefore = JSON.stringify(fixture.project);

        storage.log.length = 0;

        const result = await run(fixture);

        const error = errorOf(result as ProjectResult<unknown> & { ok: false });

        expect(error).toMatchObject({
          code: 'contracts_path_conflict',
          path: contractsPath,
          ownerName: 'Ext',
          ownerId: 'sch_ext',
        });

        expectClashFields(error, { clash, file });

        expect(result).toMatchObject({ ok: false, isWritten: false, aside: null });
        expect(withoutManifestRead(storage)).toEqual([]);
        expect(await storage.readText(contractsPath)).toBe(contractsBytes);
        expect(await storage.readText(MANIFEST)).toBe(manifestBefore);
        expect(await names(storage)).toEqual(['orders.contracts.json', 'orders.json']);
        expect(JSON.stringify(fixture.project)).toBe(memoryBefore);
      },
    );
  });

  it('control: an added entry of another path does not stop the write, and the stamp brings it in', async () => {
    const fixture = await setup();
    const { storage, project, schema, contractsPath } = fixture;

    await addOnDisk(storage, { id: 'sch_ext', file: 'schemas/ext.json', name: 'Ext' });
    const doc = docOf(schema.id, { e_2: [] });
    const saved = unwrap(
      await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc, base: { kind: 'absent' } },
      ),
    );

    expect(await storage.readText(contractsPath)).toBe(textOf(doc));
    expect(saved.project.manifest.schemas.map((entry) => entry.id)).toEqual([schema.id, 'sch_ext']);
  });

  it('control: no outside change, the write passes as before', async () => {
    const { storage, project, schema, contractsPath } = await setup();
    const doc = docOf(schema.id);

    unwrap(
      await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc, base: { kind: 'absent' } },
      ),
    );
    expect(await storage.readText(contractsPath)).toBe(textOf(doc));
  });

  it.each(['{не json', '', '{"formatVersion":1,"id":"prj_1","name":"P"}'])(
    'a project.json on disk that cannot be read as a manifest (%j): the write is refused before the contracts file, nothing is written',
    async (garbage) => {
      const { storage, project, schema, contractsPath } = await setup();

      await storage.writeText(MANIFEST, garbage);
      const saved = await saveContracts(
        { adapter: storage, project },
        {
          schemaId: schema.id,
          doc: docOf(schema.id),
          base: {
            kind: 'absent',
          },
        },
      );

      expect(saved).toEqual({
        ok: false,
        error: { code: 'manifest_unreadable', reason: 'corrupt', path: MANIFEST },
        isWritten: false,
        aside: null,
      });
      expect(await storage.exists(contractsPath)).toBe(false);
      expect(await storage.readText(MANIFEST)).toBe(garbage);
    },
  );

  it('a project.json that fails to read: the write is refused before the contracts file, nothing is written', async () => {
    const { storage, project, schema, contractsPath } = await setup();

    storage.failOn('readText', { match: MANIFEST });
    const saved = await saveContracts(
      { adapter: storage, project },
      {
        schemaId: schema.id,
        doc: docOf(schema.id),
        base: {
          kind: 'absent',
        },
      },
    );

    expect(saved).toEqual({
      ok: false,
      error: { code: 'manifest_unreadable', reason: 'io', path: MANIFEST },
      isWritten: false,
      aside: null,
    });
    expect(await storage.exists(contractsPath)).toBe(false);
  });
});
