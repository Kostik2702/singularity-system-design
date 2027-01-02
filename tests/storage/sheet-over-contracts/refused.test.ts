// @vitest-environment node
// A sheet is never written over a contracts file: what the storage answers, which calls it makes, and that every file
// of the project stays as it was. Answers and calls are typed from the requirement.
import { describe, expect, it } from 'vitest';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import {
  contractsOf,
  markOf,
  ok,
  schemaOf,
  toJsonText,
} from '@tests/storage/stale-project/support';
import {
  MANIFEST,
  ORDER_CONTRACTS,
  PAYMENT_CONTRACTS,
  CONTRACTS_NOBODY,
  OWNERLESS,
  SCHEMA_A,
  SCHEMA_B,
  SHEET,
  callsOf,
  contracts,
  paymentContracts,
  openOver,
  refusalOf as contractsNamedBy,
  saveUnedited,
  shop,
  whole,
} from './support';
import type { OpenShop } from './support';

const MOVED = 'schemas/moved.json';

/** The answer names the place too: what the window holds of the sheet is not on the disk. */
function refusalOf(...named: Parameters<typeof contractsNamedBy>) {
  return { ...contractsNamedBy(...named), foreignAt: 'schema' };
}

/** `[what lies there, { content, schemaId }]` */
const CONTRACTS_FILES: [string, { content: string; schemaId: string }][] = [
  ['contracts of another diagram', { content: PAYMENT_CONTRACTS, schemaId: SCHEMA_B.id }],
  [
    'contracts of a diagram outside the project',
    { content: CONTRACTS_NOBODY, schemaId: 'sch_nobody' },
  ],
  ['contracts of the diagram itself', { content: ORDER_CONTRACTS, schemaId: SCHEMA_A.id }],
  ['a newer format', { content: paymentContracts({ formatVersion: 99 }), schemaId: SCHEMA_B.id }],
  ['a number for edges', { content: paymentContracts({ edges: 7 }), schemaId: SCHEMA_B.id }],
  ['an empty id', { content: paymentContracts({ id: '' }), schemaId: SCHEMA_B.id }],
  ['a number for an id', { content: paymentContracts({ id: 7 }), schemaId: SCHEMA_B.id }],
  ['null for an id', { content: paymentContracts({ id: null }), schemaId: SCHEMA_B.id }],
  ['a byte order mark', { content: `\uFEFF${PAYMENT_CONTRACTS}`, schemaId: SCHEMA_B.id }],
  [
    'one line and no line end',
    { content: JSON.stringify(contractsOf('sch_b')), schemaId: 'sch_b' },
  ],
  [
    'nodes and a name beside the contracts',
    { content: paymentContracts({ nodes: [], name: 'x' }), schemaId: SCHEMA_B.id },
  ],
  ['an owner named constructor', { content: contracts('constructor'), schemaId: 'constructor' }],
  ['an owner named __proto__', { content: contracts('__proto__'), schemaId: '__proto__' }],
  [
    'the id of the diagram under the key __proto__',
    {
      content: `{"__proto__":{"id":"${SCHEMA_A.id}"},"schemaId":"sch_b","edges":{}}`,
      schemaId: SCHEMA_B.id,
    },
  ],
  ['an owner in another case', { content: contracts('SCH_A'), schemaId: 'SCH_A' }],
  ['an owner of one space', { content: contracts(' '), schemaId: ' ' }],
];

/** Memory that does not tell the case of names, as the disks of macOS and Windows. */
class CaselessMemory extends MemoryStorage {
  override readBytes(path: string): Promise<Uint8Array> {
    return super.readBytes(path.toLowerCase());
  }
  override writeText(path: string, content: string): Promise<void> {
    return super.writeText(path.toLowerCase(), content);
  }
  override exists(path: string): Promise<boolean> {
    return super.exists(path.toLowerCase());
  }
}

async function expectUntouched(
  { world, one }: OpenShop,
  save: () => Promise<unknown>,
  answer: unknown,
): Promise<void> {
  const before = await world.snap();

  expect(await save()).toEqual(answer);
  expect(await world.snap()).toEqual(before);
  expect(one.storage.log.filter(({ op }) => !op.startsWith('read'))).toEqual([]);
}

describe('a contracts file in place of the sheet', () => {
  describe.each(['whole', 'absent'])('project.json is %s', (manifest) => {
    async function openRow(content: string) {
      const shopOver = await openOver(content);

      if (manifest === 'absent') {
        await shopOver.world.remove(MANIFEST);
      }

      return shopOver;
    }

    it.each(CONTRACTS_FILES)('%s: an edited sheet is refused', async (_, { content, schemaId }) => {
      const shopOver = await openRow(content);
      const { world, one } = shopOver;

      await expectUntouched(shopOver, () => one.save(SCHEMA_A.id, 'edit'), {
        ok: false,
        error: refusalOf(world, schemaId),
      });
    });

    it.each(CONTRACTS_FILES)(
      '%s: an unedited sheet is refused',
      async (_, { content, schemaId }) => {
        const shopOver = await openRow(content);
        const { world, one } = shopOver;

        await expectUntouched(shopOver, () => saveUnedited(one), {
          ok: false,
          error: refusalOf(world, schemaId),
        });
      },
    );
  });

  it('a file of fourteen megabytes is refused with two reads', async () => {
    const edges = Object.fromEntries(
      Array.from({ length: 1400 }, (_, i) => [
        `e_${String(i)}`,
        [{ id: 'c', form: 'http', method: 'GET', path: '/'.padEnd(10_000, 'x') }],
      ]),
    );
    const content = paymentContracts({ edges });
    const shopOver = await openOver(content);

    expect(content.length).toBeGreaterThan(14_000_000);
    expect(await shopOver.one.save(SCHEMA_A.id, 'edit')).toMatchObject({
      error: refusalOf(shopOver.world, SCHEMA_B.id),
    });
    expect(callsOf(shopOver)).toEqual([`readText ${MANIFEST}`, `readBytes ${SHEET}`]);
    expect((await shopOver.world.get(SHEET)) === content).toBe(true);
  });

  it('the entry names the contracts file of another diagram: that file is kept', async () => {
    const world = await shop();
    const file = 'schemas/b.contracts.json';

    await world.edit((all) =>
      all.map((entry) => (entry.id === SCHEMA_A.id ? { ...entry, file } : entry)),
    );
    const one = await world.open();

    await expectUntouched({ world, one }, () => one.save(SCHEMA_A.id, 'edit'), {
      ok: false,
      error: refusalOf(world, SCHEMA_B.id, file),
    });
  });

  it('the entry spells the name of the file in another case: refused by the same file', async () => {
    const inner = new CaselessMemory();
    const file = 'schemas/A.json';

    await inner.mkdir('/work');
    const world = await shop([SCHEMA_A, SCHEMA_B], { inner, root: '/work' });

    await world.edit((all) =>
      all.map((entry) => (entry.id === SCHEMA_A.id ? { ...entry, file } : entry)),
    );
    const one = await world.open();

    await world.put(SHEET, PAYMENT_CONTRACTS);

    await expectUntouched({ world, one }, () => one.save(SCHEMA_A.id, 'edit'), {
      ok: false,
      error: refusalOf(world, SCHEMA_B.id, file),
    });
  });

  it('ten saves in a row are all refused', async () => {
    const shopOver = await openOver(PAYMENT_CONTRACTS);
    const { world, one } = shopOver;
    const before = await world.snap();

    const answers = await Promise.all(
      Array.from({ length: 10 }, (_, i) => one.save(SCHEMA_A.id, String(i))),
    );

    expect(answers.map((answer) => answer.ok)).toEqual(Array<boolean>(10).fill(false));
    expect(await world.snap()).toEqual(before);
  });
});

describe('project.json cannot be read', () => {
  it.each<[string, (shopOver: OpenShop) => Promise<void> | void]>([
    ['it is not JSON', ({ world }) => world.put(MANIFEST, '{oops')],
    ['its read fails', ({ one }) => one.storage.break('readText', MANIFEST)],
    [
      'two of its entries name the file',
      ({ world }) => world.edit((all) => [...all, { id: 'sch_q', name: 'q', file: SHEET }]),
    ],
  ])('%s: it is the one named, the contracts are kept', async (_, breakManifest) => {
    for (const content of [PAYMENT_CONTRACTS, ORDER_CONTRACTS]) {
      const shopOver = await openOver(content);
      const { world, one } = shopOver;

      await breakManifest(shopOver);
      const before = await world.snap();
      const answer = await one.save(SCHEMA_A.id, 'edit');

      expect(answer).toMatchObject({
        ok: false,
        error: {
          code: 'manifest_unreadable',
          path: world.path(MANIFEST),
          foreignAt: 'schema',
        },
      });
      expect(answer).not.toHaveProperty('error.isSchemaWritten');
      expect(await world.snap()).toEqual(before);
    }
  });
});

describe('a file that is not told to be of contracts', () => {
  const broken = PAYMENT_CONTRACTS.replaceAll('"sch_b"', '"sch_b\uFFFD"');

  it.each<[string, string | null]>([
    ...OWNERLESS,
    ['a number for its schemaId', paymentContracts({ schemaId: 7 })],
    ['an empty schemaId', paymentContracts({ schemaId: '' })],
    ['a sign that was not decoded in its schemaId', broken],
    ['the id of the diagram beside the schemaId', paymentContracts({ id: SCHEMA_A.id })],
    ['its own sheet', whole(SCHEMA_A.id, 'x')],
    ['no file', null],
  ])('%s: the sheet is written', async (_, content) => {
    const { world, one } = await openOver(content ?? '');

    if (content === null) {
      await world.remove(SHEET);
    }

    ok(await one.save(SCHEMA_A.id, 'edit'));

    expect(await world.markIn(SCHEMA_A.id)).toBe('edit');
    expect(await world.fileOf(SCHEMA_A.id)).toBe(SHEET);
  });

  it('another id beside the schemaId: refused as another diagram, with no word of contracts', async () => {
    const shopOver = await openOver(paymentContracts({ id: 'sch_z' }));
    const { world, one } = shopOver;

    await expectUntouched(shopOver, () => one.save(SCHEMA_A.id, 'edit'), {
      ok: false,
      error: {
        code: 'schema_mismatch',
        path: world.path(SHEET),
        schemaId: 'sch_z',
        foreignAt: 'schema',
      },
    });
  });
});

describe('the calls to the disk', () => {
  it('an ordinary save makes five', async () => {
    const world = await shop();
    const one = await world.open();

    ok(await one.save(SCHEMA_A.id, 'edit'));

    expect(callsOf({ world, one })).toEqual([
      `readText ${MANIFEST}`,
      `readBytes ${SHEET}`,
      `writeText ${SHEET}`,
      `readText ${MANIFEST}`,
      `writeText ${MANIFEST}`,
    ]);
    expect(await world.markIn(SCHEMA_A.id)).toBe('edit');
  });

  it('a refused save makes two reads', async () => {
    const shopOver = await openOver(PAYMENT_CONTRACTS);

    await shopOver.one.save(SCHEMA_A.id, 'edit');

    expect(callsOf(shopOver)).toEqual([`readText ${MANIFEST}`, `readBytes ${SHEET}`]);
  });

  it('a write of the contracts beside its own sheet costs what it did', async () => {
    const world = await shop();
    const one = await world.open();

    ok(await one.contracts(SCHEMA_A.id, '/new'));

    expect(callsOf({ world, one })).toEqual([
      `readText ${MANIFEST}`,
      `readBytes ${SHEET}`,
      'fileMark schemas/a.contracts.json',
      'writeText schemas/a.contracts.json',
      'fileMark schemas/a.contracts.json',
      `readText ${MANIFEST}`,
      `writeText ${MANIFEST}`,
    ]);
  });

  it.each([
    ['project.json', { op: 'readText', ends: MANIFEST }],
    ['the file', { op: 'readBytes', ends: SHEET }],
  ] as const)(
    'the read of %s fails: nothing is written, the next save is refused',
    async (_, call) => {
      const shopOver = await openOver(PAYMENT_CONTRACTS);
      const { world, one } = shopOver;
      const before = await world.snap();

      one.storage.break(call.op, call.ends);
      expect((await one.save(SCHEMA_A.id, 'edit')).ok).toBe(false);
      one.storage.mend();
      expect(await one.save(SCHEMA_A.id, 'edit')).toMatchObject({
        error: refusalOf(world, SCHEMA_B.id),
      });

      expect(await world.snap()).toEqual(before);
    },
  );
});

describe('the disk changes around the read', () => {
  it('the contracts file is taken away before it: the sheet is written', async () => {
    const { world, one } = await openOver(PAYMENT_CONTRACTS);

    one.storage.before({ op: 'readBytes', ends: SHEET, nth: 1 }, () => world.remove(SHEET));
    ok(await one.save(SCHEMA_A.id, 'edit'));

    expect(await world.markIn(SCHEMA_A.id)).toBe('edit');
  });

  it('it is taken away right after it: refused once, then the sheet is written', async () => {
    const { world, one } = await openOver(PAYMENT_CONTRACTS);
    const read = one.storage.readBytes.bind(one.storage);

    one.storage.readBytes = async (path) => {
      const bytes = await read(path);

      one.storage.readBytes = read;
      await world.remove(SHEET);

      return bytes;
    };

    expect(await one.save(SCHEMA_A.id, 'first')).toMatchObject({
      error: refusalOf(world, SCHEMA_B.id),
    });
    expect(await world.has(SHEET)).toBe(false);
    ok(await one.save(SCHEMA_A.id, 'second'));

    expect(await world.markIn(SCHEMA_A.id)).toBe('second');
  });

  it('project.json names another file after the write, and contracts lie there', async () => {
    const world = await shop();

    await world.put(MOVED, PAYMENT_CONTRACTS);
    const one = await world.open();

    one.storage.before({ op: 'readText', ends: MANIFEST, nth: 2 }, () =>
      world.edit((all) =>
        all.map((entry) => (entry.id === SCHEMA_A.id ? { ...entry, file: MOVED } : entry)),
      ),
    );
    const answer = await one.save(SCHEMA_A.id, 'edit');

    expect(answer).toEqual({
      ok: false,
      error: {
        ...refusalOf(world, SCHEMA_B.id, MOVED),
        isSchemaWritten: true,
        hasSchemaMoved: true,
      },
    });
    expect(await world.get(MOVED)).toBe(PAYMENT_CONTRACTS);
    expect(await world.fileOf(SCHEMA_A.id)).toBe(MOVED);
    expect(markOf(JSON.parse(await world.get(SHEET)) as never)).toBe('edit');
  });

  it('the entry is brought back by a save of another diagram: refused, then written in place', async () => {
    const { world, one } = await openOver(ORDER_CONTRACTS);

    await world.edit((all) => all.filter(({ id }) => id !== SCHEMA_A.id));
    expect(await one.save(SCHEMA_B.id, 'other')).toMatchObject({ restored: [SCHEMA_A.id] });
    const before = await world.snap();

    expect(await one.save(SCHEMA_A.id, 'edit')).toEqual({
      ok: false,
      error: refusalOf(world, SCHEMA_A.id),
    });
    expect(await world.snap()).toEqual(before);
    await world.remove(SHEET);
    ok(await one.save(SCHEMA_A.id, 'edit'));

    expect({
      file: await world.fileOf(SCHEMA_A.id),
      mark: await world.markIn(SCHEMA_A.id),
    }).toEqual({ file: SHEET, mark: 'edit' });
    expect(await world.has('schemas/a-2.json')).toBe(false);
  });

  it.each([
    ['of B', PAYMENT_CONTRACTS],
    ['of a diagram outside the project', CONTRACTS_NOBODY],
  ])(
    'the contracts %s keep the entry gone after a save of another diagram: written beside them',
    async (_, content) => {
      const { world, one } = await openOver(content);

      await world.edit((all) => all.filter(({ id }) => id !== SCHEMA_A.id));
      expect(await one.save(SCHEMA_B.id, 'other')).toMatchObject({ gone: [SCHEMA_A.id] });
      const answer = await one.save(SCHEMA_A.id, 'edit');

      expect(answer).toMatchObject({ ok: true });
      expect({
        file: await world.fileOf(SCHEMA_A.id),
        mark: await world.markIn(SCHEMA_A.id),
        lying: await world.get(SHEET),
      }).toEqual({ file: 'schemas/a-2.json', mark: 'edit', lying: content });
    },
  );
});

describe('several reasons at once', () => {
  const FUTURE = { formatVersion: 99 };

  it.each<[string, { change: object; error: object }]>([
    ['another project', { change: { id: 'prj_other' }, error: { code: 'project_mismatch' } }],
    [
      'a newer project.json',
      { change: FUTURE, error: { code: 'manifest_unreadable', reason: 'newer_version' } },
    ],
  ])('%s is told before the contracts', async (_, { change, error }) => {
    const shopOver = await openOver(PAYMENT_CONTRACTS);
    const { world, one } = shopOver;

    await world.put(MANIFEST, toJsonText({ ...(await world.raw()), ...change }));

    await expectUntouched(shopOver, () => one.save(SCHEMA_A.id, 'edit'), {
      ok: false,
      error: expect.objectContaining(error) as unknown,
    });
  });

  it('the sheet of another diagram there is told as before', async () => {
    const shopOver = await openOver(toJsonText(schemaOf('sch_z', 'z')));

    await expectUntouched(shopOver, () => shopOver.one.save(SCHEMA_A.id, 'edit'), {
      ok: false,
      error: {
        code: 'schema_mismatch',
        path: shopOver.world.path(SHEET),
        schemaId: 'sch_z',
        foreignAt: 'schema',
      },
    });
  });
});
