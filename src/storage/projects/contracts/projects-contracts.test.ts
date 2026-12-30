import { describe, expect, it } from 'vitest';
import type { ProjectSchemaEntry } from '@/common/types/model/schema/project-file';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import { emptySchema } from '@/model';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { serializeProject, serializeSchema } from '@/storage/serialization';
import { unwrap } from '@/storage/testing/results';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { FIRST_DAY, clockAt } from '@/storage/testing/clock';
import {
  createProject,
  createSchema,
  deleteSchema,
  openProject,
  renameSchema,
} from '@/storage/projects/projects';
import { contractsFileOf } from './contracts';

// Project operations with the contracts file: create, delete, rename, open. See docs/contracts/architecture.md.

const ROOT = '/projects';
const DIR = '/projects/chat-app';
const SCHEMAS = `${DIR}/schemas`;

async function names(storage: StorageAdapter): Promise<string[]> {
  return (await storage.list(SCHEMAS)).map((entry) => entry.name);
}

function contractsText(schemaId: unknown): string {
  return JSON.stringify({ formatVersion: 1, schemaId, edges: {} });
}

/** A real contracts file of a schema that is not in any project of these tests. */
const ORPHAN = contractsText('sch_gone');

/** A project folder whose project.json lists exactly `files` (by file name) and whose schemas/ holds `onDisk`. */
async function projectWith(
  storage: StorageAdapter,
  listed: readonly string[],
  onDisk: readonly string[],
) {
  const created = unwrap(
    await createProject(storage, { root: ROOT, name: 'Chat App' }, clockAt(FIRST_DAY)),
  );
  const schemas: ProjectSchemaEntry[] = listed.map((file, i) => ({
    id: `sch_${i}`,
    file,
    name: `S${i}`,
  }));

  await storage.writeText(
    `${DIR}/project.json`,
    serializeProject({ ...created.manifest, schemas }),
  );

  // Every file of a contracts name is a real one: a test that keeps it then shows the rule, not the unknown owner
  for (const name of onDisk) {
    const text = /\.contracts\./i.test(name) ? ORPHAN : `text of ${name}`;

    await storage.writeText(`${SCHEMAS}/${name}`, text);
  }

  return { dir: created.dir, manifest: { ...created.manifest, schemas } };
}

describe('openProject leaves every contracts file alone (SSD-804)', () => {
  it.each([
    ['of a schema that is not in the project', ORPHAN],
    ['of a schema of the project under another name', contractsText('sch_0')],
    ['that is not JSON', 'not json'],
    ['without schemaId', '{"edges":{}}'],
    ['with U+FFFD in schemaId', contractsText('sch_\uFFFD')],
    ['of a newer format', '{"formatVersion":9,"schemaId":"sch_gone","edges":{}}'],
  ])('a file %s stays and is not touched, the temporary file goes', async (_label, content) => {
    const storage = new ScriptedStorage(new MemoryStorage());
    const backup = 'old.contracts.20261218T102030Z.bak.json';

    await projectWith(
      storage,
      ['schemas/b.json'],
      ['b.json', backup, '.old.contracts.json.k3j9x.tmp'],
    );
    await storage.writeText(`${SCHEMAS}/old.contracts.json`, content);
    storage.log.length = 0;
    unwrap(await openProject(storage, DIR));
    const touched = storage.log.filter(
      (call) => call.path.includes('.contracts.') && !call.path.endsWith('.tmp'),
    );

    expect(touched).toEqual([]);
    expect(await names(storage)).toEqual(['b.json', backup, 'old.contracts.json']);
    expect(await storage.readText(`${SCHEMAS}/old.contracts.json`)).toBe(content);
  });

  it.each([0, 1, 50])(
    'three calls, however many contracts files (%i): project.json and two listings',
    async (count) => {
      const storage = new ScriptedStorage(new MemoryStorage());
      const files = Array.from({ length: count }, (_, i) => `gone-${i}.contracts.json`);

      await projectWith(storage, [], files);
      storage.log.length = 0;
      unwrap(await openProject(storage, DIR));
      expect(storage.log.map((call) => `${call.op} ${call.path}`)).toEqual([
        `readText ${DIR}/project.json`,
        `list ${DIR}`,
        `list ${SCHEMAS}`,
      ]);
    },
  );

  it('a missing schemas folder is not an error', async () => {
    const storage = new MemoryStorage();

    await projectWith(storage, [], []);
    await storage.remove(SCHEMAS);
    expect(unwrap(await openProject(storage, DIR)).dir).toBe(DIR);
  });
});

// APFS folds more than ASCII case: U+00DF reads as "ss" and U+017F as "s". A path APFS sees as the file of a live
// schema is never removed or handed to a new schema, so `pathKey` folds as wide as APFS does.
const FOLDED_PAIRS = [
  ['straße', 'strasse'],
  ['ſx', 'sx'],
  ['stra\u1e9ee', 'strasse'],
  ['c\u1e9e', 'css'],
] as const;

describe.each(FOLDED_PAIRS)('paths compare as APFS folds them: %s and %s', (wide, plain) => {
  it.each([
    ['plain deleted, wide staying', `${plain}.json`, `${wide}.json`],
    ['wide deleted, plain staying', `${wide}.json`, `${plain}.json`],
  ])(
    'deleteSchema keeps the contracts file of the other live schema: %s',
    async (_, deleted, staying) => {
      const storage = new ScriptedStorage(new MemoryStorage());
      const project = await projectWith(storage, [`schemas/${deleted}`, `schemas/${staying}`], []);
      const contractsPath = contractsFileOf(deleted);

      await storage.writeText(`${SCHEMAS}/${contractsPath}`, 'contracts of the live schema');
      unwrap(await deleteSchema({ adapter: storage, project }, 'sch_0', clockAt(FIRST_DAY)));
      expect(await storage.readText(`${SCHEMAS}/${contractsPath}`)).toBe(
        'contracts of the live schema',
      );
    },
  );

  it('control: deleteSchema removes the contracts file when no live schema folds to its name', async () => {
    const storage = new ScriptedStorage(new MemoryStorage());
    const project = await projectWith(storage, [`schemas/${wide}.json`, 'schemas/b.json'], []);

    await storage.writeText(`${SCHEMAS}/${wide}.contracts.json`, 'x');
    unwrap(await deleteSchema({ adapter: storage, project }, 'sch_0', clockAt(FIRST_DAY)));
    expect(await names(storage)).toEqual([]);
  });

  it.each([
    ['an entry', [`schemas/${wide}.json`], []],
    ['an entry without .json', [`schemas/${wide}`], []],
    ['a schema file on disk', [], [`${wide}.json`]],
    ['a contracts file on disk', [], [`${wide}.contracts.json`]],
  ])(
    'createSchema does not hand out the name held by %s in the other form',
    async (_, listed, onDisk) => {
      const storage = new MemoryStorage();
      const project = await projectWith(storage, listed, onDisk);
      const made = unwrap(
        await createSchema({ adapter: storage, project }, plain, clockAt(FIRST_DAY)),
      );

      expect(made.project.manifest.schemas.at(-1)!.file).toBe(`schemas/${plain}-2.json`);
    },
  );
});

// U+1E9E lower-cases to U+00DF, which only a second pass turns into "ss". The key ends in NFC: without it "ss" plus an
// accent and the accented "s" (U+015B) of the other spelling get different keys.
const SHARP_ESS = ['stra\u1e9ee', 'stra\u00dfe', 'strasse'] as const;
const ALIASES: (readonly [string, string])[] = [
  ...SHARP_ESS.flatMap((left) =>
    SHARP_ESS.filter((right) => right !== left).map((right) => [left, right] as const),
  ),
  ['\u0390', '\u03aa\u0301'],
  ['\u03aa\u0301', '\u0390'],
  ['stra\u1e9e\u0301e', 'stra\u00df\u0301e'],
  ['stra\u00df\u0301e', 'stra\u1e9e\u0301e'],
];

describe.each(ALIASES)('one name on APFS: %s and %s', (entryForm, fileForm) => {
  it('deleteSchema keeps the contracts file of the other live schema', async () => {
    const storage = new ScriptedStorage(new MemoryStorage());
    const project = await projectWith(
      storage,
      [`schemas/${fileForm}.json`, `schemas/${entryForm}.json`],
      [],
    );

    await storage.writeText(
      `${SCHEMAS}/${fileForm}.contracts.json`,
      'contracts of the live schema',
    );
    unwrap(await deleteSchema({ adapter: storage, project }, 'sch_0', clockAt(FIRST_DAY)));
    expect(await storage.readText(`${SCHEMAS}/${fileForm}.contracts.json`)).toBe(
      'contracts of the live schema',
    );
  });
});

describe.each(['stra\u1e9ee', 'stra\u00dfe'])(
  'createSchema "strasse" with the schema file %s.json present',
  (existing) => {
    it('takes the next name and leaves the first schema alone', async () => {
      const storage = new MemoryStorage();
      const project = await projectWith(
        storage,
        [`schemas/${existing}.json`],
        [`${existing}.json`],
      );
      const made = unwrap(
        await createSchema({ adapter: storage, project }, 'strasse', clockAt(FIRST_DAY)),
      );

      expect(made.project.manifest.schemas.at(-1)!.file).toBe('schemas/strasse-2.json');
      expect(await storage.readText(`${SCHEMAS}/${existing}.json`)).toBe(
        `text of ${existing}.json`,
      );
      expect(await storage.exists(`${SCHEMAS}/strasse.json`)).toBe(false);
    });
  },
);

describe('createSchema and the contracts files', () => {
  it('writes the schema file only: no contracts file is created (FR-96)', async () => {
    const storage = new MemoryStorage();
    const project = unwrap(
      await createProject(storage, { root: ROOT, name: 'Chat App' }, clockAt(FIRST_DAY)),
    );

    unwrap(await createSchema({ adapter: storage, project }, 'Orders', clockAt(FIRST_DAY)));
    expect(await names(storage)).toEqual(['orders.json']);
  });

  it.each([
    ['a contracts file on disk', [], ['foo.contracts.json']],
    ['a contracts file on disk, other case', [], ['FOO.CONTRACTS.JSON']],
    ['an entry of project.json pointing at it', ['schemas/foo.contracts.json'], []],
    ['an entry pointing at it, other case', ['schemas/Foo.Contracts.json'], []],
  ] as const)('does not give a name taken by %s', async (_, listed, onDisk) => {
    const storage = new MemoryStorage();
    const project = await projectWith(storage, listed, onDisk);
    const made = unwrap(
      await createSchema({ adapter: storage, project }, 'Foo', clockAt(FIRST_DAY)),
    );

    expect(made.project.manifest.schemas.at(-1)!.file).toBe('schemas/foo-2.json');
    expect(await storage.exists(`${SCHEMAS}/foo.json`)).toBe(false);
    expect(await storage.exists(`${SCHEMAS}/foo-2.json`)).toBe(true);
  });

  it('skips every taken number: foo, foo-2 are both the owners of a contracts file', async () => {
    const storage = new MemoryStorage();
    const project = await projectWith(storage, [], ['foo.contracts.json', 'foo-2.contracts.json']);
    const made = unwrap(
      await createSchema({ adapter: storage, project }, 'Foo', clockAt(FIRST_DAY)),
    );

    expect(made.project.manifest.schemas.at(-1)!.file).toBe('schemas/foo-3.json');
  });

  it.each([
    ['schemas/orders', 'Orders', 'schemas/orders-2.json'],
    ['schemas/ORDERS', 'Orders', 'schemas/orders-2.json'],
    ['schemas/orders.json', 'Orders', 'schemas/orders-2.json'],
    ['schemas/sub/orders', 'Orders', 'schemas/orders.json'],
  ])(
    'an entry %s holds orders.contracts.json: the new schema "%s" does not share it',
    async (listed, title, expected) => {
      const storage = new MemoryStorage();
      const project = await projectWith(storage, [listed], []);
      const made = unwrap(
        await createSchema({ adapter: storage, project }, title, clockAt(FIRST_DAY)),
      );

      expect(made.project.manifest.schemas.at(-1)!.file).toBe(expected);
      const files = made.project.manifest.schemas.map((entry) =>
        contractsFileOf(entry.file.toLowerCase()),
      );

      expect(new Set(files).size).toBe(files.length);
    },
  );

  it('the pair schemas/a and schemas/a.json (one contracts file) holds a, a-2 free is a-2', async () => {
    const storage = new MemoryStorage();
    const project = await projectWith(storage, ['schemas/a'], ['a']);
    const made = unwrap(await createSchema({ adapter: storage, project }, 'A', clockAt(FIRST_DAY)));

    expect(made.project.manifest.schemas.at(-1)!.file).toBe('schemas/a-2.json');
  });

  it('a name that nobody holds is still the plain one; copies .bak.json do not hold a name', async () => {
    const storage = new MemoryStorage();
    const project = await projectWith(storage, [], ['bar.contracts.20261218T102030Z.bak.json']);
    const made = unwrap(
      await createSchema({ adapter: storage, project }, 'Bar', clockAt(FIRST_DAY)),
    );

    expect(made.project.manifest.schemas.at(-1)!.file).toBe('schemas/bar.json');
  });
});

describe('deleteSchema and the contracts file', () => {
  const setup = async (onDisk: readonly string[] = ['orders.json', 'orders.contracts.json']) => {
    const storage = new ScriptedStorage(new MemoryStorage());
    const project = await projectWith(
      storage,
      ['schemas/orders.json', 'schemas/other.json'],
      [...onDisk, 'other.json'],
    );

    if (onDisk.includes('orders.contracts.json')) {
      await storage.writeText(`${SCHEMAS}/orders.contracts.json`, contractsText('sch_0'));
    }

    storage.log.length = 0;

    return { storage, project };
  };

  it('removes the entry, the schema file and the contracts file, in this order', async () => {
    const { storage, project } = await setup();
    const result = unwrap(
      await deleteSchema({ adapter: storage, project }, 'sch_0', clockAt(FIRST_DAY)),
    );

    expect(result.manifest.schemas.map((entry) => entry.id)).toEqual(['sch_1']);
    expect(await names(storage)).toEqual(['other.json']);
    expect(
      storage.log
        .filter((call) => call.op === 'writeText' || call.op === 'remove')
        .map((call) => `${call.op} ${call.path.split('/').pop()}`),
    ).toEqual(['writeText project.json', 'remove orders.json', 'remove orders.contracts.json']);
  });

  it('is fine without a contracts file', async () => {
    const { storage, project } = await setup(['orders.json']);

    unwrap(await deleteSchema({ adapter: storage, project }, 'sch_0', clockAt(FIRST_DAY)));
    expect(await names(storage)).toEqual(['other.json']);
  });

  it('a failed removal of the contracts file does not fail the deletion; the next open leaves it (SSD-804)', async () => {
    const { storage, project } = await setup();

    storage.failOn('remove', { match: (path) => path.endsWith('orders.contracts.json') });
    const result = unwrap(
      await deleteSchema({ adapter: storage, project }, 'sch_0', clockAt(FIRST_DAY)),
    );

    expect(result.manifest.schemas.map((entry) => entry.id)).toEqual(['sch_1']);
    expect(await names(storage)).toEqual(['orders.contracts.json', 'other.json']);
    const reopened = unwrap(await openProject(storage, DIR));

    expect(reopened.manifest.schemas.map((entry) => entry.id)).toEqual(['sch_1']);
    expect(await names(storage)).toEqual(['orders.contracts.json', 'other.json']);
  });

  it('a failed removal of the schema file does not keep the contracts file', async () => {
    const { storage, project } = await setup();

    storage.failOn('remove', { match: (path) => path.endsWith('orders.json') });
    unwrap(await deleteSchema({ adapter: storage, project }, 'sch_0', clockAt(FIRST_DAY)));
    expect(await names(storage)).toEqual(['orders.json', 'other.json']);
  });

  it('writes project.json first: when it fails nothing is removed', async () => {
    const { storage, project } = await setup();

    storage.failOn('writeText', { match: `${DIR}/project.json` });
    expect(
      await deleteSchema({ adapter: storage, project }, 'sch_0', clockAt(FIRST_DAY)),
    ).toMatchObject({
      ok: false,
    });
    expect(await names(storage)).toEqual(['orders.contracts.json', 'orders.json', 'other.json']);
  });

  it('never removes a file that is the file of another schema', async () => {
    const storage = new ScriptedStorage(new MemoryStorage());
    const project = await projectWith(
      storage,
      ['schemas/orders.json', 'schemas/orders.contracts.json'],
      ['orders.json', 'orders.contracts.json'],
    );

    // The contracts of the deleted schema itself: the name alone keeps them
    await storage.writeText(`${SCHEMAS}/orders.contracts.json`, contractsText('sch_0'));
    unwrap(await deleteSchema({ adapter: storage, project }, 'sch_0', clockAt(FIRST_DAY)));
    expect(await names(storage)).toEqual(['orders.contracts.json']);
  });

  it('a file of another case that is the file of another schema stays too', async () => {
    const storage = new ScriptedStorage(new MemoryStorage());
    const project = await projectWith(
      storage,
      ['schemas/orders.json', 'schemas/Orders.Contracts.json'],
      ['orders.json', 'orders.contracts.json'],
    );

    // The contracts of the deleted schema itself: the name alone keeps them
    await storage.writeText(`${SCHEMAS}/orders.contracts.json`, contractsText('sch_0'));
    unwrap(await deleteSchema({ adapter: storage, project }, 'sch_0', clockAt(FIRST_DAY)));
    expect(await names(storage)).toEqual(['orders.contracts.json']);
  });
});

describe('deleteSchema keeps a contracts file that a schema still in the project holds', () => {
  // The contracts file of `schemas/a` and of `schemas/a.json` is the same file: it belongs to the one that stays
  it.each([
    ['schemas/a.json', 'schemas/a'],
    ['schemas/a', 'schemas/a.json'],
    ['schemas/A', 'schemas/a.json'],
    ['schemas/a.json', 'schemas/A'],
    ['schemas/cafe\u0301', 'schemas/caf\u00e9.json'],
    ['schemas/caf\u00e9.json', 'schemas/CAFE\u0301'],
  ])('deleting %s with %s staying keeps the file', async (deleted, staying) => {
    const storage = new ScriptedStorage(new MemoryStorage());
    const project = await projectWith(storage, [deleted, staying], []);
    // The file the deletion would remove, by its literal name
    const contractsPath = contractsFileOf(deleted).slice('schemas/'.length);

    await storage.writeText(`${SCHEMAS}/${contractsPath}`, 'contracts of the live schema');
    unwrap(await deleteSchema({ adapter: storage, project }, 'sch_0', clockAt(FIRST_DAY)));
    expect(await storage.readText(`${SCHEMAS}/${contractsPath}`)).toBe(
      'contracts of the live schema',
    );
  });

  it('control: with the other schema of another name the file is removed', async () => {
    const storage = new ScriptedStorage(new MemoryStorage());
    const project = await projectWith(storage, ['schemas/a.json', 'schemas/b.json'], []);

    await storage.writeText(`${SCHEMAS}/a.contracts.json`, 'x');
    unwrap(await deleteSchema({ adapter: storage, project }, 'sch_0', clockAt(FIRST_DAY)));
    expect(await names(storage)).toEqual([]);
  });
});

describe('deleteSchema looks inside the contracts file before it removes it (FR-8, FR-9, FR-12)', () => {
  const contractsPath = `${SCHEMAS}/b.contracts.json`;
  /** Schemas A (`sch_0`) and B (`sch_1`); the contracts file of the name of B holds `content`. */
  const setup = async (content: string) => {
    const storage = new ScriptedStorage(new MemoryStorage());
    const project = await projectWith(
      storage,
      ['schemas/a.json', 'schemas/b.json'],
      ['a.json', 'b.json'],
    );

    // A real schema file: one that does not say whose it is would stay next to the contracts of a live schema
    await storage.writeText(
      `${SCHEMAS}/b.json`,
      serializeSchema(emptySchema({ id: 'sch_1', name: 'S1', kind: 'architecture' })),
    );
    await storage.writeText(contractsPath, content);
    storage.log.length = 0;

    return { storage, project };
  };

  it('the contracts of a live schema under the name of the deleted one stay, read once', async () => {
    const { storage, project } = await setup(contractsText('sch_0'));

    unwrap(await deleteSchema({ adapter: storage, project }, 'sch_1', clockAt(FIRST_DAY)));
    expect(
      storage.log.filter((call) => call.path === contractsPath).map((call) => call.op),
    ).toEqual(['readBytes']);
    expect(
      storage.log.filter((call) => call.path === `${DIR}/project.json` && call.op === 'readText'),
    ).toHaveLength(1);
    expect(await storage.readText(contractsPath)).toBe(contractsText('sch_0'));
    expect(await names(storage)).toEqual(['a.json', 'b.contracts.json']);
  });

  it('a live schema another writer added counts, though the project in memory does not have it', async () => {
    const { storage, project } = await setup(contractsText('sch_0'));
    const stale = {
      ...project,
      manifest: { ...project.manifest, schemas: project.manifest.schemas.slice(1) },
    };

    unwrap(await deleteSchema({ adapter: storage, project: stale }, 'sch_1', clockAt(FIRST_DAY)));
    expect(await storage.readText(contractsPath)).toBe(contractsText('sch_0'));
  });

  it('a live id with U+FFFD is the owner all the same', async () => {
    const { storage, project } = await setup(contractsText('sch_\uFFFD'));
    const schemas = project.manifest.schemas.map((entry, i) =>
      i === 0 ? { ...entry, id: 'sch_\uFFFD' } : entry,
    );
    const renamed = { ...project, manifest: { ...project.manifest, schemas } };

    await storage.writeText(`${DIR}/project.json`, serializeProject(renamed.manifest));
    unwrap(await deleteSchema({ adapter: storage, project: renamed }, 'sch_1', clockAt(FIRST_DAY)));
    expect(await storage.readText(contractsPath)).toBe(contractsText('sch_\uFFFD'));
  });

  it.each([
    ['of the deleted schema', contractsText('sch_1')],
    ['of the deleted schema in a newer format', '{"formatVersion":9,"schemaId":"sch_1"}'],
    ['that is not JSON', 'not json'],
    ['that is empty', ''],
    ['that is an array', `[${contractsText('sch_0')}]`],
    ['without schemaId', '{"edges":{}}'],
    ['with a number as schemaId', contractsText(5)],
    ['with an empty schemaId', contractsText('')],
    ['with U+FFFD in schemaId', contractsText('sch_\uFFFD')],
  ])('a file %s goes with the schema', async (_label, content) => {
    const { storage, project } = await setup(content);

    unwrap(await deleteSchema({ adapter: storage, project }, 'sch_1', clockAt(FIRST_DAY)));
    expect(await names(storage)).toEqual(['a.json']);
  });

  it.each([
    ['of a schema that is gone', ORPHAN],
    ['of an id that differs in case', contractsText('SCH_1')],
    ['of the deleted id with a trailing space', contractsText('sch_1 ')],
    ['of "constructor"', contractsText('constructor')],
    ['of a gone schema in a newer format', '{"formatVersion":9,"schemaId":"sch_gone"}'],
    ['of a gone schema with the deleted id as `id`', '{"id":"sch_1","schemaId":"sch_gone"}'],
  ])('a file %s stays byte for byte, no copy (FR-4, SSD-804)', async (_label, content) => {
    const { storage, project } = await setup(content);
    const deleted = unwrap(
      await deleteSchema({ adapter: storage, project }, 'sch_1', clockAt(FIRST_DAY)),
    );

    expect(deleted.manifest.schemas.map((entry) => entry.id)).toEqual(['sch_0']);
    expect(await names(storage)).toEqual(['a.json', 'b.contracts.json']);
    expect(await storage.readText(contractsPath)).toBe(content);
  });

  it.each(['sch_1', 'sch_0'])(
    'a file that cannot be read stays, also through the next open (schemaId %s)',
    async (id) => {
      const { storage, project } = await setup(contractsText(id));

      storage.failOn('readBytes', { match: contractsPath });
      const deleted = unwrap(
        await deleteSchema({ adapter: storage, project }, 'sch_1', clockAt(FIRST_DAY)),
      );

      expect(deleted.manifest.schemas.map((entry) => entry.id)).toEqual(['sch_0']);
      expect(await names(storage)).toEqual(['a.json', 'b.contracts.json']);
      unwrap(await openProject(storage, DIR));
      expect(await storage.exists(contractsPath)).toBe(true);
    },
  );

  it('a folder of that name keeps what is in it', async () => {
    const { storage, project } = await setup('x');

    await storage.remove(contractsPath);
    await storage.mkdir(contractsPath);
    await storage.writeText(`${contractsPath}/keep.txt`, 'keep');
    unwrap(await deleteSchema({ adapter: storage, project }, 'sch_1', clockAt(FIRST_DAY)));
    unwrap(await openProject(storage, DIR));
    expect(await storage.readText(`${contractsPath}/keep.txt`)).toBe('keep');
  });
});

describe('renameSchema and the contracts file', () => {
  it('does not touch the contracts file: the file name stays, the file stays bound (FR-94)', async () => {
    const storage = new ScriptedStorage(new MemoryStorage());
    const project = await projectWith(storage, ['schemas/orders.json'], ['orders.contracts.json']);

    await storage.writeText(
      `${SCHEMAS}/orders.json`,
      serializeSchema(emptySchema({ id: 'sch_0', name: 'S0', kind: 'architecture' })),
    );
    await storage.writeText(`${SCHEMAS}/orders.contracts.json`, 'text of orders.contracts.json');
    storage.log.length = 0;
    const renamed = unwrap(
      await renameSchema(
        { adapter: storage, project },
        { schemaId: 'sch_0', name: 'Invoices' },
        clockAt(FIRST_DAY),
      ),
    );

    expect(renamed.manifest.schemas[0]).toMatchObject({
      file: 'schemas/orders.json',
      name: 'Invoices',
    });
    expect(storage.log.filter((call) => call.path.endsWith('orders.contracts.json'))).toEqual([]);
    expect(await storage.readText(`${SCHEMAS}/orders.contracts.json`)).toBe(
      'text of orders.contracts.json',
    );
  });
});
