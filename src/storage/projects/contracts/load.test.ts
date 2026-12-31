import { describe, expect, it } from 'vitest';
import { emptySchema } from '@/model';
import { serializeSchema } from '@/storage/serialization';
import { unwrap } from '@/storage/testing/results';
import { FIRST_DAY, clockAt } from '@/storage/testing/clock';
import { createSchema } from '@/storage/projects/projects';
import { readBase, unmarkedBase } from '@/storage/testing/contracts-base';
import { pathKey } from './sweep';
import { contractsFileOf, loadContracts, saveContracts, setAsideContracts } from './contracts';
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
  errorOf,
} from './testing/room';

/** A write of a window that had read its own file. */
function overOwn(schemaId: string) {
  return { schemaId, doc: docOf(schemaId), base: unmarkedBase(docOf(schemaId)) };
}

describe('loadContracts', () => {
  it('ours: the file of the schema with its own id', async () => {
    const { storage, project, schema, contractsPath } = await setup();
    const doc = docOf(schema.id);

    await put(storage, contractsPath, textOf(doc));
    expect(unwrap(await loadContracts({ adapter: storage, project }, schema.id))).toEqual({
      kind: 'ours',
      doc,
    });
  });

  it('absent: no file; nothing is written', async () => {
    const { storage, project, schema } = await setup();

    expect(unwrap(await loadContracts({ adapter: storage, project }, schema.id))).toEqual({
      kind: 'absent',
    });
    expect(storage.log.filter((call) => call.op !== 'readText' && call.op !== 'exists')).toEqual(
      [],
    );
  });

  it('absent: the schemas folder itself is missing', async () => {
    const { storage, project, schema } = await setup();

    await storage.remove(SCHEMAS);
    expect(unwrap(await loadContracts({ adapter: storage, project }, schema.id))).toEqual({
      kind: 'absent',
    });
  });

  it('leftover: the file of a schema that is not in the project', async () => {
    const { storage, project, schema, contractsPath } = await setup();

    await put(storage, contractsPath, textOf(docOf('sch_gone')));
    expect(unwrap(await loadContracts({ adapter: storage, project }, schema.id))).toEqual({
      kind: 'leftover',
      ownerId: 'sch_gone',
    });
  });

  it('foreign: the file of another live schema of the project', async () => {
    const { storage, project, schema, contractsPath } = await setup();
    const second = unwrap(
      await createSchema({ adapter: storage, project }, 'Billing', clockAt(FIRST_DAY)),
    );

    await put(storage, contractsPath, textOf(docOf(second.schema.id)));
    expect(
      unwrap(await loadContracts({ adapter: storage, project: second.project }, schema.id)),
    ).toEqual({
      kind: 'foreign',
      ownerId: second.schema.id,
    });
  });

  describe('corrupt: the error carries the path and the file stays as it is', () => {
    const cases: [string, string][] = [
      ['not JSON', '{не json'],
      ['an empty file', ''],
      ['the wrong shape', '{"formatVersion":1,"schemaId":"x"}'],
      ['a root that is not an object', '[1,2]'],
      ['the reserved key', '{"formatVersion":1,"schemaId":"x","edges":{"__proto__":[]}}'],
      ['contracts that are not a list', '{"formatVersion":1,"schemaId":"x","edges":{"e":{}}}'],
      [
        'a file of another kind: a schema',
        serializeSchema(emptySchema({ id: 'sch_x', name: 'N', kind: 'architecture' })),
      ],
      [
        'a file of another kind: project.json',
        '{"formatVersion":1,"id":"prj_1","name":"P","schemas":[]}',
      ],
    ];

    it.each(cases)('%s', async (_name, text) => {
      const { storage, project, schema, contractsPath } = await setup();

      await put(storage, contractsPath, text);
      storage.log.length = 0;
      const error = errorOf(await loadContracts({ adapter: storage, project }, schema.id));

      expect(error.code).toBe('corrupt');
      expect(error.path).toBe(contractsPath);
      expect(error.formatErrors?.length).toBeGreaterThan(0);
      expect(await storage.readText(contractsPath)).toBe(text);
      expect(storage.log.filter((call) => call.op === 'writeText' || call.op === 'remove')).toEqual(
        [],
      );
    });
  });

  it('newer_version: a file of version 2 is reported and left alone', async () => {
    const { storage, project, schema, contractsPath } = await setup();
    const text = '{"formatVersion":2,"schemaId":"x","edges":{},"somethingNew":true}';

    await put(storage, contractsPath, text);
    const error = errorOf(await loadContracts({ adapter: storage, project }, schema.id));

    expect(error).toMatchObject({ code: 'newer_version', path: contractsPath });
    expect(await storage.readText(contractsPath)).toBe(text);
  });

  it('io: a read that fails, and a folder where the file should be', async () => {
    const { storage, project, schema, contractsPath } = await setup();

    await put(storage, contractsPath, textOf(docOf(schema.id)));
    storage.failOn('readText', { match: contractsPath });
    expect(errorOf(await loadContracts({ adapter: storage, project }, schema.id))).toMatchObject({
      code: 'io',
      path: contractsPath,
      storageCode: 'io',
    });
    await storage.remove(contractsPath);
    await storage.mkdir(contractsPath);
    expect(errorOf(await loadContracts({ adapter: storage, project }, schema.id))).toMatchObject({
      code: 'io',
      path: contractsPath,
    });
  });

  it('schema_not_found and unsafe_path come from the schema entry, as for loadSchema', async () => {
    const { storage, project } = await setup();

    expect(errorOf(await loadContracts({ adapter: storage, project }, 'sch_nope')).code).toBe(
      'schema_not_found',
    );
    const bad = withSchemas(project, [{ id: 'sch_bad', file: '../x.json', name: 'Bad' }]);

    expect(errorOf(await loadContracts({ adapter: storage, project: bad }, 'sch_bad')).code).toBe(
      'unsafe_path',
    );
  });

  describe('contracts_path_conflict: no read and no write', () => {
    it.each(['schemas/orders.contracts.json', 'schemas/Orders.Contracts.JSON'])(
      'another schema has the file %s',
      async (otherFile) => {
        const { storage, project, schema, contractsPath } = await setup();
        const crowded = withSchemas(project, [
          ...project.manifest.schemas,
          { id: 'sch_other', file: otherFile, name: 'Other' },
        ]);

        await put(storage, contractsPath, textOf(docOf('sch_other')));
        storage.log.length = 0;
        const error = errorOf(
          await loadContracts({ adapter: storage, project: crowded }, schema.id),
        );

        expect(error).toMatchObject({
          code: 'contracts_path_conflict',
          path: contractsPath,
          ownerName: 'Other',
          ownerId: 'sch_other',
        });
        expect(storage.log).toEqual([]);
      },
    );

    it('two schemas with one name: ownerId is the id of the one that holds the file', async () => {
      const { storage, project, schema } = await setup();
      const crowded = withSchemas(project, [
        ...project.manifest.schemas,
        { id: 'sch_twin1', file: 'schemas/t1.json', name: 'Twin' },
        { id: 'sch_twin2', file: 'schemas/orders.contracts.json', name: 'Twin' },
      ]);

      expect(
        errorOf(await loadContracts({ adapter: storage, project: crowded }, schema.id)),
      ).toMatchObject({
        code: 'contracts_path_conflict',
        ownerName: 'Twin',
        ownerId: 'sch_twin2',
      });
    });

    it('another schema has the file named with the other Unicode form (NFD against NFC)', async () => {
      const { storage, project } = await setup();
      const crowded = withSchemas(project, [
        { id: 'sch_a', file: 'schemas/caf\u00e9.json', name: 'A' },
        { id: 'sch_b', file: 'schemas/cafe\u0301.contracts.json', name: 'B' },
      ]);

      storage.log.length = 0;
      expect(
        errorOf(await loadContracts({ adapter: storage, project: crowded }, 'sch_a')),
      ).toMatchObject({
        code: 'contracts_path_conflict',
        ownerName: 'B',
      });
      expect(storage.log).toEqual([]);
    });

    it.each([
      ['stra\u00dfe', 'strasse'],
      ['strasse', 'stra\u00dfe'],
      ['\u017fx', 'sx'],
      ['sx', '\u017fx'],
      ['stra\u1e9ee', 'stra\u00dfe'],
      ['stra\u00dfe', 'stra\u1e9ee'],
      ['stra\u1e9ee', 'strasse'],
      ['strasse', 'stra\u1e9ee'],
      ['\u0390', '\u03aa\u0301'],
      ['\u03aa\u0301', '\u0390'],
      ['stra\u1e9e\u0301e', 'stra\u00df\u0301e'],
      ['stra\u00df\u0301e', 'stra\u1e9e\u0301e'],
    ])(
      'another schema has the file named with the APFS fold: %s against %s',
      async (own, other) => {
        const { storage, project } = await setup();
        const crowded = withSchemas(project, [
          { id: 'sch_a', file: `schemas/${own}.json`, name: 'A' },
          { id: 'sch_b', file: `schemas/${other}.contracts.json`, name: 'B' },
        ]);

        storage.log.length = 0;
        expect(
          errorOf(await loadContracts({ adapter: storage, project: crowded }, 'sch_a')),
        ).toMatchObject({
          code: 'contracts_path_conflict',
          ownerName: 'B',
        });
        expect(storage.log).toEqual([]);
      },
    );

    it('the three functions refuse the same way, before the first storage call', async () => {
      const { storage, project, schema, contractsPath } = await setup();
      const crowded = withSchemas(project, [
        ...project.manifest.schemas,
        { id: 'sch_other', file: 'schemas/orders.contracts.json', name: 'Other' },
      ]);
      const before = await storage.readText(`${DIR}/project.json`);

      storage.log.length = 0;

      for (const result of [
        await loadContracts({ adapter: storage, project: crowded }, schema.id),
        await saveContracts(
          { adapter: storage, project: crowded },
          { schemaId: schema.id, doc: docOf(schema.id), base: { kind: 'absent' } },
        ),
        await saveContracts(
          { adapter: storage, project: crowded },
          { schemaId: schema.id, doc: docOf(schema.id), base: unmarkedBase(docOf(schema.id)) },
        ),
        await setAsideContracts({ adapter: storage, project: crowded }, schema.id),
      ]) {
        expect(errorOf(result)).toMatchObject({
          code: 'contracts_path_conflict',
          ownerName: 'Other',
        });
      }

      expect(storage.log).toEqual([]);
      expect(await storage.exists(contractsPath)).toBe(false);
      expect(await storage.readText(`${DIR}/project.json`)).toBe(before);
    });
  });

  describe('contracts_path_conflict, two entries with one contracts file: both refused', () => {
    it.each([
      ['schemas/a.json', 'schemas/a', 'a.contracts.json'],
      ['schemas/straße.json', 'schemas/strasse.json', 'strasse.contracts.json'],
    ])('entries %s and %s', async (fileA, fileB, contractsName) => {
      const { storage, project } = await setup();
      const crowded = withSchemas(project, [
        { id: 'sch_a', file: fileA, name: 'A' },
        { id: 'sch_b', file: fileB, name: 'B' },
      ]);

      // The two files are one on the disk of the folder, whichever way the names are written
      expect(pathKey(contractsFileOf(fileA))).toBe(pathKey(contractsFileOf(fileB)));
      const path = `${SCHEMAS}/${contractsName}`;
      const bytes = textOf(docOf('sch_a'));

      await put(storage, path, bytes);
      const manifest = await storage.readText(`${DIR}/project.json`);

      storage.log.length = 0;

      for (const [own, other, ownName, ownFile] of [
        ['sch_a', 'sch_b', 'B', fileB],
        ['sch_b', 'sch_a', 'A', fileA],
      ] as const) {
        const place = { adapter: storage, project: crowded };
        const refused = [
          await loadContracts(place, own),
          await saveContracts(place, overOwn(own)),
          await saveContracts(place, { schemaId: own, doc: docOf(own), base: { kind: 'absent' } }),
          await setAsideContracts(place, own),
        ];

        for (const result of refused) {
          expect(errorOf(result)).toMatchObject({
            code: 'contracts_path_conflict',
            ownerName: ownName,
            ownerId: other,
            clash: 'contracts',
            ownerFile: ownFile,
          });
        }
      }

      expect(storage.log).toEqual([]);
      expect(await storage.readText(path)).toBe(bytes);
      expect((await names(storage)).filter((name) => name.includes('contracts'))).toEqual([
        contractsName,
      ]);
      expect(await storage.readText(`${DIR}/project.json`)).toBe(manifest);
    });

    it('the refusal does not depend on the order of the entries', async () => {
      const { storage, project } = await setup();
      const entries = [
        { id: 'sch_a', file: 'schemas/a.json', name: 'A' },
        { id: 'sch_b', file: 'schemas/a', name: 'B' },
      ];

      for (const order of [entries, [...entries].reverse()]) {
        const crowded = withSchemas(project, order);

        expect(
          errorOf(await loadContracts({ adapter: storage, project: crowded }, 'sch_a')),
        ).toMatchObject({
          ownerId: 'sch_b',
        });
        expect(
          errorOf(await loadContracts({ adapter: storage, project: crowded }, 'sch_b')),
        ).toMatchObject({
          ownerId: 'sch_a',
        });
      }
    });

    it('the clash with the schema file of another entry has no `clash` field', async () => {
      const { storage, project, schema } = await setup();
      const crowded = withSchemas(project, [
        ...project.manifest.schemas,
        { id: 'sch_other', file: 'schemas/orders.contracts.json', name: 'Other' },
      ]);
      const error = errorOf(await loadContracts({ adapter: storage, project: crowded }, schema.id));

      expect(error.ownerId).toBe('sch_other');
      expect(error).not.toHaveProperty('clash');
      expect(error).not.toHaveProperty('ownerFile');
    });

    it('an entry without a pair reads and writes as before', async () => {
      const { storage, project } = await setup();
      const crowded = withSchemas(project, [
        { id: 'sch_a', file: 'schemas/a.json', name: 'A' },
        { id: 'sch_b', file: 'schemas/b.json', name: 'B' },
      ]);

      await onDiskToo(storage, crowded);
      const path = `${SCHEMAS}/a.contracts.json`;

      await put(storage, path, textOf(docOf('sch_a')));
      expect(
        unwrap(await loadContracts({ adapter: storage, project: crowded }, 'sch_a')).kind,
      ).toBe('ours');
      expect(
        unwrap(await loadContracts({ adapter: storage, project: crowded }, 'sch_b')).kind,
      ).toBe('absent');
      const doc = docOf('sch_a', { e_2: [] });

      unwrap(
        await saveContracts(
          { adapter: storage, project: crowded },
          { schemaId: 'sch_a', doc, base: await readBase(storage, crowded, 'sch_a') },
        ),
      );
      expect(await storage.readText(path)).toBe(textOf(doc));
    });
  });

  it('waits for the writes of the project started before it', async () => {
    const { storage, project, schema, contractsPath } = await setup();

    await put(storage, contractsPath, textOf(docOf(schema.id)));
    const base = await readBase(storage, project, schema.id);
    const held = storage.hold('writeText', contractsPath);
    const next = docOf(schema.id, { e_2: [{ id: 'c_2', form: 'generic', operation: 'op' }] });
    const saving = saveContracts(
      { adapter: storage, project },
      { schemaId: schema.id, doc: next, base },
    );

    await held.reached;
    // The read must start after the write has ended: both are seen at the inner storage, in the order they reach it
    const inner = storage.inner;
    const innerWrite = inner.writeText.bind(inner);
    const innerRead = inner.readText.bind(inner);
    let isWriteDone = false;
    let isWriteDoneAtRead: boolean | null = null;

    inner.writeText = async (path, text) => {
      await innerWrite(path, text);

      if (path === contractsPath) {
        isWriteDone = true;
      }
    };

    inner.readText = (path) => {
      if (path === contractsPath) {
        isWriteDoneAtRead = isWriteDone;
      }

      return innerRead(path);
    };

    storage.log.length = 0;
    const loading = loadContracts({ adapter: storage, project }, schema.id);

    held.release();
    unwrap(await saving);
    expect(unwrap(await loading)).toEqual({ kind: 'ours', doc: next });
    expect(isWriteDoneAtRead).toBe(true);
    expect(
      storage.log.filter((call) => call.op === 'readText' && call.path === contractsPath),
    ).toHaveLength(1);
  });
});
