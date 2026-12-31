import { describe, expect, it } from 'vitest';
import type {
  ContractsBase,
  OwnContractsBase,
} from '@/common/types/storage/projects/contracts/contracts';
import { unwrap } from '@/storage/testing/results';
import { LATER_DAY, clockAt } from '@/storage/testing/clock';
import { learnedBase, readBase } from '@/storage/testing/contracts-base';
import { loadContracts, saveContracts, setAsideContracts } from './contracts';
import { SCHEMAS, STAMP, setup, docOf, textOf, put, names } from './testing/room';

describe('contracts of another schema are not replaced without a copy', () => {
  const COPY = `${SCHEMAS}/orders.contracts.${STAMP}.bak.json`;
  /** A BOM, CRLF line ends and a key the app does not know. */
  const FOREIGN = new TextEncoder().encode(
    '\uFEFF{\r\n"formatVersion":1,\r\n"schemaId":"sch_gone",\r\n"edges":{},\r\n"mine":1\r\n}\r\n',
  );

  /** A window that read the file of a schema that is not in the project, and its first write. */
  async function firstWrite() {
    const fixture = await setup();
    const { storage, project, schema, contractsPath } = fixture;

    await storage.writeBytes(contractsPath, FOREIGN);
    const base = unwrap(await loadContracts({ adapter: storage, project }, schema.id));

    if (base.kind !== 'leftover') {
      throw new Error(`expected a leftover, got ${base.kind}`);
    }

    storage.log.length = 0;
    const answer = await saveContracts(
      { adapter: storage, project },
      { schemaId: schema.id, doc: docOf(schema.id), base },
      clockAt(LATER_DAY),
    );
    const ops = storage.log.map((call) => call.op);

    return { ...fixture, answer, ops };
  }

  it('the bytes of the file of a schema that is gone go to one copy', async () => {
    const { storage, answer, ops } = await firstWrite();

    expect(unwrap(answer).aside).toBe(COPY);
    expect(ops).toEqual([
      'readText',
      'readBytes',
      'fileMark',
      'readBytes',
      'list',
      'writeBytes',
      'fileMark',
      'writeText',
      'fileMark',
      'readText',
      'writeText',
    ]);
    expect(await storage.readBytes(COPY)).toEqual(FOREIGN);
  });

  it('the next write reads nothing and copies nothing', async () => {
    const { storage, schema, answer } = await firstWrite();

    storage.log.length = 0;
    const again = unwrap(
      await saveContracts(
        { adapter: storage, project: unwrap(answer).project },
        { schemaId: schema.id, doc: docOf(schema.id, { e_2: [] }), base: learnedBase(answer) },
        clockAt(LATER_DAY),
      ),
    );

    expect(again.aside).toBeNull();
    expect(storage.log.map((call) => call.op)).toEqual([
      'readText',
      'readBytes',
      'fileMark',
      'writeText',
      'fileMark',
      'readText',
      'writeText',
    ]);
    expect((await names(storage)).filter((name) => name.endsWith('.bak.json'))).toHaveLength(1);
    expect(await storage.readBytes(COPY)).toEqual(FOREIGN);
  });
});

describe('the contracts of edges the session never had', () => {
  const known = new Set(['e_1']);
  const lost = { gone: [{ id: 'c_9', form: 'generic', operation: 'op' }] };
  const absent = { kind: 'absent' } as const;

  const createWorld = async (extra: Record<string, unknown[]> = lost) => {
    const fixture = await setup();
    const there = textOf(docOf(fixture.schema.id, extra));
    const place = { adapter: fixture.storage, project: fixture.project };

    await put(fixture.storage, fixture.contractsPath, there);
    const read = await readBase(fixture.storage, fixture.project, fixture.schema.id);

    fixture.storage.log.length = 0;
    const save = (
      base: ContractsBase,
      doc = docOf(fixture.schema.id),
      flags: { shouldKeep?: true } = {},
    ) =>
      saveContracts(
        place,
        { schemaId: fixture.schema.id, doc, base, ...flags },
        { known, ...clockAt(LATER_DAY) },
      );
    const copies = async () =>
      (await names(fixture.storage)).filter((name) => name.endsWith('.bak.json'));
    const calls = () =>
      fixture.storage.log
        .filter((call) => call.path === fixture.contractsPath)
        .map((call) => call.op);

    return { ...fixture, there, read, place, save, copies, calls };
  };

  const COPY = `${SCHEMAS}/orders.contracts.${STAMP}.bak.json`;

  /** A window that saw contracts of other edges in the file, as a load that entered the view does. */
  const sawDropped = (base: ContractsBase): ContractsBase => ({
    ...(base as OwnContractsBase),
    hasDropped: true,
  });

  it('a file that holds them is copied byte for byte, then written; the answer says why', async () => {
    const world = await createWorld();
    const answer = await world.save(absent);
    const value = unwrap(answer);
    const written = textOf(docOf(world.schema.id));

    expect(value).toMatchObject({ aside: COPY, hasDropped: true });
    expect(await world.storage.readText(COPY)).toBe(world.there);
    expect(await world.storage.readText(world.contractsPath)).toBe(written);
    expect(answer.base).toEqual({
      kind: 'ours',
      file: 'schemas/orders.contracts.json',
      mark: await world.storage.inner.fileMark(world.contractsPath),
      doc: docOf(world.schema.id),
    });
  });

  it('an empty list of an unknown edge is nothing to lose: no copy', async () => {
    const world = await createWorld({ gone: [] });
    const value = unwrap(await world.save(absent));

    expect(value.aside).toBeNull();
    expect(value).not.toHaveProperty('hasDropped');
    expect(await world.copies()).toEqual([]);
  });

  it('a file the window saw them in is copied before it is written over, though untouched since', async () => {
    const world = await createWorld();
    const value = unwrap(await world.save(sawDropped(world.read)));

    expect(value).toMatchObject({ aside: COPY, hasDropped: true });
    expect(await world.storage.readText(COPY)).toBe(world.there);
    expect(world.calls()).toEqual(['fileMark', 'readBytes', 'fileMark', 'writeText', 'fileMark']);
  });

  it('a file written elsewhere since the read is parsed and judged', async () => {
    const world = await createWorld({});

    await put(world.storage, world.contractsPath, textOf(docOf(world.schema.id, lost)));
    const value = unwrap(await world.save(world.read));

    expect(value).toMatchObject({ aside: COPY, hasDropped: true });
    expect(value).not.toHaveProperty('isChanged');
  });

  it('a text of the same length that differs far from its start is another text', async () => {
    const big = { e_1: [{ id: 'c_9', form: 'generic', operation: 'x'.repeat(3 << 20) }] };
    const world = await createWorld(big);
    const near = `${world.there.slice(0, -100)}${world.there.slice(-100).replace('xx"', 'xy"')}`;

    expect(near).toHaveLength(world.there.length);
    expect(near).not.toBe(world.there);
    await put(world.storage, world.contractsPath, near);
    const value = unwrap(await world.save(world.read));

    expect(value).toMatchObject({ aside: COPY, isChanged: true });
  });

  it('a copy that fails leaves the file as it was and writes nothing', async () => {
    const world = await createWorld();

    world.storage.failOn('writeBytes', { match: (path) => path.endsWith('.bak.json') });
    const result = await world.save(absent);

    expect(result).toMatchObject({ ok: false, isWritten: false, aside: null });
    expect(result).not.toHaveProperty('base');
    expect(await world.storage.readText(world.contractsPath)).toBe(world.there);
  });

  it('a write that fails after the copy says why the copy was made', async () => {
    const world = await createWorld();

    world.storage.failOn('writeText', { match: (path) => path === world.contractsPath });
    const result = await world.save(absent);

    expect(result).toMatchObject({ ok: false, isWritten: false, hasDropped: true, aside: COPY });
  });

  it('a file that is left as it lay gets no copy and is not taken for known: the next write copies it', async () => {
    const world = await createWorld();
    const answer = await world.save(absent, docOf(world.schema.id), { shouldKeep: true });

    expect(unwrap(answer).aside).toBeNull();
    expect(answer).not.toHaveProperty('base');
    expect(await world.storage.readText(world.contractsPath)).toBe(world.there);
    expect(unwrap(await world.save(absent))).toMatchObject({ aside: COPY, hasDropped: true });
  });

  it('the file the window read, untouched since: written without a read', async () => {
    const world = await createWorld({});

    unwrap(await world.save(world.read, docOf(world.schema.id, { e_2: [] })));

    expect(world.calls()).toEqual(['fileMark', 'writeText', 'fileMark']);
  });

  it('a file that appeared over `absent` and holds them is copied for that reason', async () => {
    const world = await createWorld();

    expect(unwrap(await world.save(absent))).toMatchObject({ hasDropped: true });
  });

  it('a schema whose file is gone: the contracts the window saw dropped are copied first', async () => {
    const world = await createWorld();

    await world.storage.remove(`${SCHEMAS}/orders.json`);
    const value = unwrap(await world.save(sawDropped(world.read)));

    expect(value).toMatchObject({ hasDropped: true });
    expect(await world.copies()).toHaveLength(1);
  });

  it('"Start over" gives no reason for the copy; what it wrote is known to the next write', async () => {
    const world = await createWorld();
    const answer = await setAsideContracts(world.place, world.schema.id, clockAt(LATER_DAY));
    const value = unwrap(answer);

    expect(value.hasDropped).toBeUndefined();
    expect(value.other).toBeUndefined();
    world.storage.log.length = 0;
    unwrap(await world.save(learnedBase(answer)));
    expect(world.calls()).toEqual(['fileMark', 'writeText', 'fileMark']);
  });

  it('loadContracts gives the mark of the file only when asked, asked before the read', async () => {
    const world = await createWorld();
    const plain = unwrap(await loadContracts(world.place, world.schema.id));

    expect(plain).not.toHaveProperty('mark');
    world.storage.log.length = 0;
    const marked = unwrap(
      await loadContracts(world.place, world.schema.id, { shouldAskMark: true }),
    );

    expect(marked).toMatchObject({
      kind: 'ours',
      mark: await world.storage.inner.fileMark(world.contractsPath),
    });
    expect(world.calls()).toEqual(['fileMark', 'readText']);
  });
});
