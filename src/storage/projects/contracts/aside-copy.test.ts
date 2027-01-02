import { describe, expect, it } from 'vitest';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import { serializeSchema } from '@/storage/serialization';
import { unwrap } from '@/storage/testing/results';
import { LATER_DAY, clockAt } from '@/storage/testing/clock';
import { isAsideTailKey, pathKey } from './sweep';
import { asideName } from './sweep/aside-copy';
import {
  contractsFileOf,
  isReservedContractsName,
  saveContracts,
  setAsideContracts,
} from './contracts';
import {
  DIR,
  SCHEMAS,
  STAMP,
  RETRY_TIME,
  setup,
  docOf,
  textOf,
  put,
  names,
  withSchemas,
  onDiskToo,
  errorOf,
} from './testing/room';

describe('contractsFileOf', () => {
  it.each([
    ['schemas/a.json', 'schemas/a.contracts.json'],
    ['schemas/a.b.json', 'schemas/a.b.contracts.json'],
    ['schemas/a', 'schemas/a.contracts.json'],
    ['schemas/a.JSON', 'schemas/a.JSON.contracts.json'],
    ['schemas/a.contracts.json', 'schemas/a.contracts.contracts.json'],
    ['schemas/.json', 'schemas/.contracts.json'],
  ])('%s -> %s', (file, expected) => {
    expect(contractsFileOf(file)).toBe(expected);
  });
});

describe('isReservedContractsName', () => {
  it.each([
    'a.contracts.json',
    '.contracts.json',
    'a.b.contracts.json',
    'a.contracts.20261218T102030Z.bak.json',
    'a.contracts.20261218T102030Z-2.bak.json',
    'a.contracts.20261218T102030Z-13.bak.json',
    'a.contracts.20261218t102030z.bak.json',
    'a.contracts.contracts.20261218T102030Z.bak.json',
    'A.CONTRACTS.20261218T102030Z-2.BAK.JSON',
    'a.contracts.20261218T102030Z.Bak.Json',
  ])('%s is reserved', (name) => {
    expect(isReservedContractsName(name)).toBe(true);
  });

  it.each([
    'a.json',
    'a.contracts',
    'a.contracts.json.bak',
    'a.contracts.bak.json',
    'a.contracts.2026121T102030Z.bak.json',
    'a.contracts.20261218T102030.bak.json',
    'a.contracts.20261218T102030Z-.bak.json',
    'a.contracts.20261218t102030.BAK.JSON',
    'a.contracts.20261218T102030Z-.BAK.JSON',
    'a.contracts.20261218T102030Z-2-3.bak.json',
    'a.contracts.20261218T102030Z-0.bak.json',
    'a.contracts.20261218T102030Z-01.bak.json',
    'a.contracts.20261218T102030Z-1.bak.json',
    'a.contracts.20261218T102030Z-02.bak.json',
    'a.contracts.20261218T102030Z--2.bak.json',
    'contracts.json',
    '.a.contracts.json.k3j9.tmp',
  ])('%s is not reserved', (name) => {
    expect(isReservedContractsName(name)).toBe(false);
  });
});

describe('the one rule of the copy name (contracts/sweep)', () => {
  it('asideName writes <stem>.<stamp>[-n].bak.json: no number for the first, -n from 2', () => {
    expect(asideName('a.contracts', STAMP, 1)).toBe(`a.contracts.${STAMP}.bak.json`);
    expect(asideName('a.contracts', STAMP, 2)).toBe(`a.contracts.${STAMP}-2.bak.json`);
    expect(asideName('a.contracts', STAMP, 13)).toBe(`a.contracts.${STAMP}-13.bak.json`);
  });

  it.each([1, 2, 3, 10, 123])(
    'a name asideName makes (n = %i) is a copy, in any case',
    (attempt) => {
      const name = asideName('a.contracts', STAMP, attempt);

      expect(isAsideTailKey(pathKey(name).slice('a.contracts.'.length))).toBe(true);
      expect(isReservedContractsName(name)).toBe(true);
      expect(isReservedContractsName(name.toUpperCase())).toBe(true);
      expect(isReservedContractsName(name.toLowerCase())).toBe(true);
    },
  );

  it.each([
    '',
    '.bak.json',
    '20261218T102030Z.bak',
    '2026121T102030Z.bak.json',
    'x20261218t102030z.bak.json',
  ])('isAsideTailKey rejects %j', (tail) => {
    expect(isAsideTailKey(tail)).toBe(false);
  });
});

// A copy is the bytes that lay on disk, not a re-encoded text
describe('a copy of a file that is not clean UTF-8 is byte for byte', () => {
  const utf8 = (text: string): number[] => [...new TextEncoder().encode(text)];
  const cases: [string, number[]][] = [
    ['UTF-8', utf8('{"a":"Привіт"}')],
    ['UTF-8 with a BOM, broken JSON', [0xef, 0xbb, 0xbf, ...utf8('{ broken')]],
    [
      'cp1251 JSON',
      [0x7b, 0x22, 0x61, 0x22, 0x3a, 0x22, 0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2, 0x22, 0x7d],
    ],
    [
      'binary with invalid UTF-8 and NUL',
      [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xff, 0x00],
    ],
  ];
  const copyOf = async (storage: StorageAdapter): Promise<string> => {
    const copies = (await names(storage)).filter((name) => name.endsWith('.bak.json'));

    expect(copies).toHaveLength(1);

    return `${SCHEMAS}/${copies[0]}`;
  };

  it.each(cases)('"Start over": %s', async (_name, bytes) => {
    const { storage, project, schema, contractsPath } = await setup();

    await storage.writeBytes(contractsPath, new Uint8Array(bytes));
    const result = unwrap(
      await setAsideContracts({ adapter: storage, project }, schema.id, clockAt(LATER_DAY)),
    );

    expect([...(await storage.readBytes(await copyOf(storage)))]).toEqual(bytes);
    expect(await storage.readText(contractsPath)).toBe(textOf(result.doc));
  });

  it.each(cases)('a file that appeared under a base other than ours: %s', async (_name, bytes) => {
    const { storage, project, schema, contractsPath } = await setup();

    await storage.writeBytes(contractsPath, new Uint8Array(bytes));
    const doc = docOf(schema.id);

    unwrap(
      await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc, base: { kind: 'absent' } },
        clockAt(LATER_DAY),
      ),
    );
    expect([...(await storage.readBytes(await copyOf(storage)))]).toEqual(bytes);
    expect(await storage.readText(contractsPath)).toBe(textOf(doc));
  });

  it('a valid file with a BOM is copied with the BOM', async () => {
    const { storage, project, schema, contractsPath } = await setup();
    const bytes = [0xef, 0xbb, 0xbf, ...utf8(textOf(docOf(schema.id)))];

    await storage.writeBytes(contractsPath, new Uint8Array(bytes));
    unwrap(await setAsideContracts({ adapter: storage, project }, schema.id, clockAt(LATER_DAY)));
    expect([...(await storage.readBytes(await copyOf(storage)))]).toEqual(bytes);
  });

  it.each(cases)('a failed copy leaves the original bytes untouched: %s', async (_name, bytes) => {
    const { storage, project, schema, contractsPath } = await setup();

    await storage.writeBytes(contractsPath, new Uint8Array(bytes));
    storage.failOn('writeBytes', { match: (path) => path.endsWith('.bak.json'), times: 2 });
    expect(
      errorOf(await setAsideContracts({ adapter: storage, project }, schema.id, clockAt(LATER_DAY)))
        .code,
    ).toBe('io');
    expect(
      errorOf(
        await saveContracts(
          { adapter: storage, project },
          { schemaId: schema.id, doc: docOf(schema.id), base: { kind: 'absent' } },
        ),
      ).code,
    ).toBe('io');
    expect([...(await storage.readBytes(contractsPath))]).toEqual(bytes);
    expect(await names(storage)).toEqual(['orders.contracts.json', 'orders.json']);
  });
});

// `reuseAside` is a copy of the contracts file of this schema, not any path that holds the same bytes.
describe('reuseAside is accepted only for a copy of the contracts file of this schema', () => {
  const bytesOf = (text: string): Uint8Array => new TextEncoder().encode(text);
  const own = `${SCHEMAS}/orders.contracts.${STAMP}.bak.json`;
  const fresh = `${SCHEMAS}/orders.contracts.20261218T102045Z.bak.json`;
  const later = (reuseAside: string) => ({ now: () => new Date(RETRY_TIME), reuseAside });

  const mkdirs = async (storage: StorageAdapter, dir: string): Promise<void> => {
    if (dir !== SCHEMAS) {
      await storage.mkdir(dir);
    }
  };

  /** The project with a broken contracts file ('old') and a file at `reuse` that holds the very same bytes. */
  async function withLookalike(reuse: string) {
    const fixture = await setup();

    await put(fixture.storage, fixture.contractsPath, 'old');
    await mkdirs(fixture.storage, reuse.slice(0, reuse.lastIndexOf('/')));
    await fixture.storage.writeBytes(reuse, bytesOf('old'));
    fixture.storage.log.length = 0;

    return fixture;
  }

  const refused: Array<[string, string]> = [
    [
      'a folder other than the one of the file (the project folder)',
      `${DIR}/orders.contracts.${STAMP}.bak.json`,
    ],
    ['a folder below the one of the file', `${SCHEMAS}/sub/orders.contracts.${STAMP}.bak.json`],
    ['the copy of another schema of the project', `${SCHEMAS}/billing.contracts.${STAMP}.bak.json`],
    [
      'the copy of a file whose stem only starts like ours',
      `${SCHEMAS}/orders-old.contracts.${STAMP}.bak.json`,
    ],
    ['a name that is not a copy name (notes.json)', `${SCHEMAS}/notes.json`],
    ['a copy name without the stamp', `${SCHEMAS}/orders.contracts.bak.json`],
    ['something in front of the stamp', `${SCHEMAS}/orders.contracts.x${STAMP}.bak.json`],
    ['a stamp of the wrong shape', `${SCHEMAS}/orders.contracts.2026-12-18.bak.json`],
    [
      'a copy name with something after the extension',
      `${SCHEMAS}/orders.contracts.${STAMP}.bak.json.txt`,
    ],
    ['a clash number that is not a number', `${SCHEMAS}/orders.contracts.${STAMP}-x.bak.json`],
    ['two clash numbers (-2-3)', `${SCHEMAS}/orders.contracts.${STAMP}-2-3.bak.json`],
    ['clash number 0', `${SCHEMAS}/orders.contracts.${STAMP}-0.bak.json`],
    ['a clash number with a leading zero', `${SCHEMAS}/orders.contracts.${STAMP}-01.bak.json`],
    [
      'clash number 1 (freeAsidePath never makes it)',
      `${SCHEMAS}/orders.contracts.${STAMP}-1.bak.json`,
    ],
  ];

  describe.each(refused)('saveContracts: %s', (_title, reuse) => {
    it('is not read and not written: a copy of its own', async () => {
      const { storage, project, schema } = await withLookalike(reuse);
      const saved = await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc: docOf(schema.id), base: { kind: 'absent' } },
        later(reuse),
      );

      expect(saved).toMatchObject({ ok: true, value: { aside: fresh } });
      expect(await storage.readText(fresh)).toBe('old');
      expect(storage.log.filter((call) => call.path === reuse)).toEqual([]);
      expect(await storage.readText(reuse)).toBe('old');
    });
  });

  describe.each(refused)('setAsideContracts: %s', (_title, reuse) => {
    it('is not read and not written: a copy of its own', async () => {
      const { storage, project, schema } = await withLookalike(reuse);
      const done = await setAsideContracts({ adapter: storage, project }, schema.id, later(reuse));

      expect(done).toMatchObject({ ok: true, value: { aside: fresh } });
      expect(await storage.readText(fresh)).toBe('old');
      expect(storage.log.filter((call) => call.path === reuse)).toEqual([]);
    });
  });

  it('a lookalike in the project folder after a real failure: the failed copy of the contracts file is not mistaken for it', async () => {
    const { storage, project, schema, contractsPath } = await setup();

    await put(storage, contractsPath, 'old');
    storage.failOn('writeText', { match: contractsPath });
    const failed = await saveContracts(
      { adapter: storage, project },
      { schemaId: schema.id, doc: docOf(schema.id), base: { kind: 'absent' } },
      clockAt(LATER_DAY),
    );

    expect(failed).toMatchObject({ ok: false, isWritten: false, aside: own });
    const saved = await saveContracts(
      { adapter: storage, project },
      { schemaId: schema.id, doc: docOf(schema.id), base: { kind: 'absent' } },
      later(own),
    );

    expect(saved).toMatchObject({ ok: true, value: { aside: own } });
    expect(await names(storage)).toContain(`orders.contracts.${STAMP}.bak.json`);
    expect(
      (await names(storage)).filter((name) => name.toLowerCase().endsWith('.bak.json')),
    ).toHaveLength(1);
  });

  it.each([
    ['upper case', `${SCHEMAS}/ORDERS.CONTRACTS.${STAMP}.BAK.JSON`],
    ['a clash number', `${SCHEMAS}/orders.contracts.${STAMP}-2.bak.json`],
    ['the stamp in lower case', `${SCHEMAS}/orders.contracts.${STAMP.toLowerCase()}.bak.json`],
  ])('a copy of this file is accepted: %s', async (_title, reuse) => {
    const { storage, project, schema } = await withLookalike(reuse);
    const saved = await saveContracts(
      { adapter: storage, project },
      { schemaId: schema.id, doc: docOf(schema.id), base: { kind: 'absent' } },
      later(reuse),
    );

    expect(saved).toMatchObject({ ok: true, value: { aside: reuse } });
    expect(
      (await names(storage)).filter((name) => name.toLowerCase().endsWith('.bak.json')),
    ).toHaveLength(1);
  });

  it('setAsideContracts accepts the copy of this file as before', async () => {
    const { storage, project, schema } = await withLookalike(own);
    const done = await setAsideContracts({ adapter: storage, project }, schema.id, later(own));

    expect(done).toMatchObject({ ok: true, value: { aside: own } });
    expect(
      (await names(storage)).filter((name) => name.toLowerCase().endsWith('.bak.json')),
    ).toEqual([`orders.contracts.${STAMP}.bak.json`]);
  });

  it('a schema in a nested folder: its copy next to its file is accepted, the one in schemas/ is not', async () => {
    const { storage, project, schema } = await setup();
    const nested = withSchemas(project, [
      { ...project.manifest.schemas[0]!, file: 'schemas/sub/orders.json' },
    ]);
    const nestedContractsPath = `${SCHEMAS}/sub/orders.contracts.json`;
    const nestedCopy = `${SCHEMAS}/sub/orders.contracts.${STAMP}.bak.json`;

    await storage.mkdir(`${SCHEMAS}/sub`);
    await put(storage, `${SCHEMAS}/sub/orders.json`, serializeSchema(schema));
    await put(storage, nestedContractsPath, 'old');
    await storage.writeBytes(nestedCopy, bytesOf('old'));
    await storage.writeBytes(own, bytesOf('old'));
    await onDiskToo(storage, nested);
    const wrong = await saveContracts(
      { adapter: storage, project: nested },
      { schemaId: schema.id, doc: docOf(schema.id), base: { kind: 'absent' } },
      later(own),
    );

    expect(wrong).toMatchObject({
      ok: true,
      value: { aside: `${SCHEMAS}/sub/orders.contracts.20261218T102045Z.bak.json` },
    });
    await put(storage, nestedContractsPath, 'old');
    const right = await saveContracts(
      { adapter: storage, project: nested },
      { schemaId: schema.id, doc: docOf(schema.id), base: { kind: 'absent' } },
      later(nestedCopy),
    );

    expect(right).toMatchObject({ ok: true, value: { aside: nestedCopy } });
  });
});
