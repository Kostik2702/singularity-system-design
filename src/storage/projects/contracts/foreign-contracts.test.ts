import { describe, expect, it } from 'vitest';
import { unwrap } from '@/storage/testing/results';
import { LATER_DAY, clockAt } from '@/storage/testing/clock';
import { loadContracts, saveContracts, setAsideContracts } from './contracts';
import { SCHEMAS, STAMP, setup, docOf, textOf, put, names } from './testing/room';

describe('contracts of another schema are not replaced without a copy', () => {
  const COPY = `${SCHEMAS}/orders.contracts.${STAMP}.bak.json`;
  /** A BOM, CRLF line ends and a key the app does not know. */
  const FOREIGN = new TextEncoder().encode(
    '\uFEFF{\r\n"formatVersion":1,\r\n"schemaId":"sch_gone",\r\n"edges":{},\r\n"mine":1\r\n}\r\n',
  );

  it('the bytes go to one copy; the next write reads nothing and copies nothing', async () => {
    const { storage, project, schema, contractsPath } = await setup();

    await storage.writeBytes(contractsPath, FOREIGN);
    const base = unwrap(await loadContracts({ adapter: storage, project }, schema.id));

    if (base.kind !== 'leftover') {
      throw new Error(`expected a leftover, got ${base.kind}`);
    }

    storage.log.length = 0;
    const doc = docOf(schema.id);
    const first = unwrap(
      await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc, base },
        clockAt(LATER_DAY),
      ),
    );

    expect(first.aside).toBe(COPY);
    expect(storage.log).toHaveLength(8);
    expect(
      storage.log.filter((call) => call.op === 'list' || call.op === 'writeBytes'),
    ).toHaveLength(2);
    expect(await storage.readBytes(COPY)).toEqual(FOREIGN);

    storage.log.length = 0;
    const second = docOf(schema.id, { e_2: [] });
    const own = { kind: 'ours', file: 'schemas/orders.contracts.json' } as const;
    const again = unwrap(
      await saveContracts(
        { adapter: storage, project: first.project },
        { schemaId: schema.id, doc: second, base: own },
        clockAt(LATER_DAY),
      ),
    );

    expect(again.aside).toBeNull();
    expect(storage.log).toHaveLength(5);
    expect((await names(storage)).filter((name) => name.endsWith('.bak.json'))).toHaveLength(1);
    expect(await storage.readBytes(COPY)).toEqual(FOREIGN);
  });
});

describe('the contracts of edges the session never had', () => {
  const known = new Set(['e_1']);
  const lost = { gone: [{ id: 'c_9', form: 'generic', operation: 'op' }] };
  const unsure = { kind: 'unsure' } as const;

  const createWorld = async (extra: Record<string, unknown[]> = lost) => {
    const fixture = await setup();
    const there = textOf(docOf(fixture.schema.id, extra));

    await put(fixture.storage, fixture.contractsPath, there);
    fixture.storage.log.length = 0;
    const found: [string, boolean][] = [];
    const save = (
      base: Parameters<typeof saveContracts>[1]['base'],
      doc = docOf(fixture.schema.id),
      options: Parameters<typeof saveContracts>[2] = {},
    ) =>
      saveContracts(
        { adapter: fixture.storage, project: fixture.project },
        { schemaId: fixture.schema.id, doc, base },
        {
          known,
          onFile: (text, isDropped) => found.push([text, isDropped]),
          ...clockAt(LATER_DAY),
          ...options,
        },
      );
    const copies = async () =>
      (await names(fixture.storage)).filter((name) => name.endsWith('.bak.json'));

    return { ...fixture, there, found, save, copies };
  };

  it('a file that holds them is copied byte for byte, then written; the answer says why', async () => {
    const world = await createWorld();
    const value = unwrap(await world.save(unsure));
    const copy = `${SCHEMAS}/orders.contracts.${STAMP}.bak.json`;

    expect(value).toMatchObject({ aside: copy, hasDropped: true });
    expect(await world.storage.readText(copy)).toBe(world.there);
    const written = textOf(docOf(world.schema.id));

    expect(await world.storage.readText(world.contractsPath)).toBe(written);
    expect(world.found).toEqual([
      [world.there, true],
      [written, false],
    ]);
  });

  it('an empty list of an unknown edge is nothing to lose: no copy', async () => {
    const world = await createWorld({ gone: [] });
    const value = unwrap(await world.save(unsure));

    expect(value.aside).toBeNull();
    expect(value).not.toHaveProperty('hasDropped');
    expect(await world.copies()).toEqual([]);
  });

  it('the very text the window saw is not parsed again: what it said then is what holds', async () => {
    const world = await createWorld();
    const clean = unwrap(
      await world.save({ kind: 'unsure', seen: { text: world.there, hasDropped: false } }),
    );

    expect(clean.aside).toBeNull();
    expect(await world.copies()).toEqual([]);
    await put(world.storage, world.contractsPath, world.there);
    const again = unwrap(
      await world.save({ kind: 'unsure', seen: { text: world.there, hasDropped: true } }),
    );

    expect(again).toMatchObject({ hasDropped: true });
    expect(await world.copies()).toHaveLength(1);
  });

  it('another text than the one seen is parsed and judged', async () => {
    const world = await createWorld();
    const value = unwrap(
      await world.save({ kind: 'unsure', seen: { text: 'other', hasDropped: false } }),
    );

    expect(value).toMatchObject({ hasDropped: true });
    expect(await world.copies()).toHaveLength(1);
  });

  it('a text of the same length that differs far from its start is another text', async () => {
    const big = { gone: [{ id: 'c_9', form: 'generic', operation: 'x'.repeat(3 << 20) }] };
    const world = await createWorld(big);
    const near = `${world.there.slice(0, -2)} ${world.there.slice(-1)}`;

    expect(near).toHaveLength(world.there.length);
    const value = unwrap(
      await world.save({ kind: 'unsure', seen: { text: near, hasDropped: false } }),
    );

    expect(value).toMatchObject({ hasDropped: true });
  });

  it('a copy that fails leaves the file as it was and writes nothing', async () => {
    const world = await createWorld();

    world.storage.failOn('writeBytes', { match: (path) => path.endsWith('.bak.json') });
    const result = await world.save(unsure);

    expect(result).toMatchObject({ ok: false, isWritten: false, aside: null });
    expect(await world.storage.readText(world.contractsPath)).toBe(world.there);
  });

  it('a write that fails after the copy says why the copy was made', async () => {
    const world = await createWorld();

    world.storage.failOn('writeText', { match: (path) => path === world.contractsPath });
    const result = await world.save(unsure);

    expect(result).toMatchObject({ ok: false, isWritten: false, hasDropped: true });
    expect(result.ok ? null : result.aside).not.toBeNull();
  });

  it('a file that is left as it lay still tells what it holds, with no copy', async () => {
    const world = await createWorld();
    const value = unwrap(await world.save({ kind: 'unsure', shouldKeep: true }));

    expect(value.aside).toBeNull();
    expect(value).not.toHaveProperty('hasDropped');
    expect(world.found).toEqual([[world.there, true]]);
    expect(await world.storage.readText(world.contractsPath)).toBe(world.there);
  });

  it('base `ours` of the same file reads nothing: nothing changes for a window that saw none', async () => {
    const world = await createWorld({});

    unwrap(await world.save({ kind: 'ours' }));
    expect(
      world.storage.log.filter((call) => call.path === world.contractsPath).map((call) => call.op),
    ).toEqual(['writeText']);
  });

  it('a file that appeared over `absent` and holds them is copied for that reason', async () => {
    const world = await createWorld();

    expect(unwrap(await world.save({ kind: 'absent' }))).toMatchObject({ hasDropped: true });
  });

  it('a schema whose file is gone: its own contracts are read and copied first', async () => {
    const world = await createWorld();

    await world.storage.remove(`${SCHEMAS}/orders.json`);
    const value = unwrap(await world.save({ kind: 'ours' }));

    expect(value).toMatchObject({ hasDropped: true });
    expect(await world.copies()).toHaveLength(1);
  });

  it('"Start over" remembers what the file held and gives no reason for the copy', async () => {
    const world = await createWorld();
    const found: [string, boolean][] = [];
    const value = unwrap(
      await setAsideContracts({ adapter: world.storage, project: world.project }, world.schema.id, {
        known,
        onFile: (text, isDropped) => found.push([text, isDropped]),
        ...clockAt(LATER_DAY),
      }),
    );

    expect(value.hasDropped).toBeUndefined();
    expect(value.other).toBeUndefined();
    expect(found).toEqual([[world.there, true]]);
  });

  it('loadContracts gives the text of the file only when asked', async () => {
    const world = await createWorld();
    const plain = unwrap(
      await loadContracts({ adapter: world.storage, project: world.project }, world.schema.id),
    );

    expect(plain).not.toHaveProperty('text');
    const full = unwrap(
      await loadContracts({ adapter: world.storage, project: world.project }, world.schema.id, {
        shouldIncludeText: true,
      }),
    );

    expect(full).toMatchObject({ kind: 'ours', text: world.there });
  });
});
