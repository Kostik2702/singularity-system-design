import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ContractsCorruptReason } from '@/common/types/editor/store';
import type { Project } from '@/common/types/storage/projects/project';
import { StorageError } from '@/storage/errors';
import { serializeContracts } from '@/storage/serialization';
import { createHttpEntry } from '@/model/fixtures-contracts';
import { ProjectOpError } from '@/features/editor/screen/errors';
import {
  docOf,
  type Options,
  createWorld,
  type World,
  editTitle,
} from '@/features/editor/screen/testing/contracts-world';

afterEach(() => vi.restoreAllMocks());

describe('the reasons of a block', () => {
  const expectNoWrite = (world: World) =>
    expect(world.calls('writeText', '.contracts.json')).toEqual([]);

  it('conflict: the path is the file of another schema; its id is the owner', async () => {
    const world = await createWorld({ hasConflict: true, contracts: null });

    await world.open().contracts.enter();
    expect(world.phase()).toEqual({
      kind: 'blocked',
      block: { code: 'conflict', path: world.contractsPath, ownerId: world.betaId },
    });
    expectNoWrite(world);
  });

  it('corrupt: the first error of the format is the reason', async () => {
    const world = await createWorld({ contracts: 'not json' });

    await world.open().contracts.enter();
    const phase = world.phase();

    expect(phase.kind).toBe('blocked');

    if (phase.kind !== 'blocked') {
      return;
    }

    expect(phase.block).toMatchObject({ code: 'corrupt', path: world.contractsPath });
    const reason: ContractsCorruptReason = { kind: 'json', line: 1 };

    expect(phase.block).toMatchObject({ reason });
    expectNoWrite(world);
  });

  it('newer_version', async () => {
    const world = await createWorld({
      contracts: JSON.stringify({ ...docOf('x'), formatVersion: 99 }),
    });

    await world.open().contracts.enter();
    expect(world.phase()).toEqual({
      kind: 'blocked',
      block: { code: 'newer_version', path: world.contractsPath },
    });
    expectNoWrite(world);
  });

  it('io: a failed read', async () => {
    const world = await createWorld();

    world.storage.failOn('readText', { match: (path) => path.endsWith('.contracts.json') });
    await world.open().contracts.enter();
    expect(world.phase()).toEqual({
      kind: 'blocked',
      block: { code: 'io', path: world.contractsPath },
    });
    expectNoWrite(world);
  });

  it('foreign: the file of another live schema', async () => {
    const world = await createWorld({ hasSecond: true, contracts: ({ beta }) => docOf(beta) });

    await world.open().contracts.enter();
    expect(world.phase()).toEqual({
      kind: 'blocked',
      block: { code: 'foreign', path: world.contractsPath, ownerId: world.betaId },
    });
    expectNoWrite(world);
  });

  it('missing: no file while the index promises contracts', async () => {
    const world = await createWorld({ contracts: null });

    await world.open().contracts.enter();
    expect(world.phase()).toEqual({
      kind: 'blocked',
      block: { code: 'missing', path: world.contractsPath, expected: 3 },
    });
    expectNoWrite(world);
  });

  it('retry reads again and gets ready once the file is back', async () => {
    const world = await createWorld({ contracts: 'not json' });
    const { contracts } = world.open();

    await contracts.enter();
    expect(world.phase().kind).toBe('blocked');
    await world.storage.writeText(world.contractsPath, serializeContracts(docOf(world.alphaId)));
    await contracts.retry();
    expect(world.phase().kind).toBe('ready');
    expect(world.calls('readText', '.contracts.json')).toHaveLength(2);
  });
});

describe('after a refusal the file is read before every write until one passes', () => {
  const entered = async () => {
    const world = await createWorld({ hasSecond: true });

    await world.open().contracts.enter();
    const theirs = serializeContracts(docOf(world.betaId));
    const manifest = world.storage.join(world.project.dir, 'project.json');

    return { world, theirs, manifest };
  };

  /** Runs `act` right after each of the next `times` writes of the contracts of Alpha. */
  const afterWrites = (world: World, times: number, act: () => Promise<void>) => {
    const real = world.storage.writeText.bind(world.storage);
    let left = times;

    world.storage.writeText = async (path, text) => {
      await real(path, text);

      if (path === world.contractsPath && left > 0) {
        left -= 1;
        await act();
      }
    };
  };

  const dropEntry = async (world: World, manifest: string) => {
    const raw = JSON.parse(await world.storage.readText(manifest)) as { schemas: { id: string }[] };

    raw.schemas = raw.schemas.filter((entry) => entry.id !== world.alphaId);
    await world.storage.inner.writeText(manifest, JSON.stringify(raw));
  };

  const contractsReads = (world: World, from: number) =>
    world.storage.log
      .slice(from)
      .filter((call) => call.path === world.contractsPath && call.op.startsWith('read')).length;

  it('schema_mismatch: the next save does not write over the file either', async () => {
    const { world, theirs, manifest } = await entered();
    const { persistence } = world.open();

    afterWrites(world, 1, async () => {
      await dropEntry(world, manifest);
      await world.storage.inner.writeText(world.contractsPath, theirs);
    });

    editTitle(world, 'New');
    await persistence.save();
    expect(persistence.lastError).toMatchObject({ projectError: { code: 'schema_mismatch' } });

    await persistence.save();
    expect(persistence.lastError).toMatchObject({ projectError: { code: 'schema_mismatch' } });
    expect(await world.onDisk()).toBe(theirs);

    // The file is taken away: the write passes, and after it nothing is read any more
    await world.storage.remove(world.contractsPath);
    await persistence.save();
    expect(persistence.lastError).toBeNull();
    const mark = world.storage.log.length;

    editTitle(world, 'Newer');
    await persistence.save();
    expect(persistence.lastError).toBeNull();
    expect(contractsReads(world, mark)).toBe(0);
  });

  it('io on project.json with nothing written: what appeared meanwhile is read, not written over', async () => {
    const { world, theirs, manifest } = await entered();
    const { persistence } = world.open();

    afterWrites(world, 2, async () => {
      await dropEntry(world, manifest);
      await world.storage.inner.remove(world.contractsPath);
    });

    editTitle(world, 'New');
    await persistence.save();
    expect(persistence.lastError).toMatchObject({
      projectError: { code: 'io', path: manifest },
      hasWrittenContracts: false,
    });

    await world.storage.inner.writeText(world.contractsPath, theirs);
    await persistence.save();
    expect(persistence.lastError).toMatchObject({ projectError: { code: 'schema_mismatch' } });
    expect(await world.onDisk()).toBe(theirs);
  });

  it('newer_version on the repeat: the next save does not write over the newer file', async () => {
    const { world, manifest } = await entered();
    const { persistence } = world.open();
    const newer = JSON.stringify({ formatVersion: 99, schemaId: 'sch_gone', edges: {} });

    afterWrites(world, 1, async () => {
      await dropEntry(world, manifest);
      await world.storage.inner.writeText(world.contractsPath, newer);
    });

    editTitle(world, 'New');
    await persistence.save();
    expect(persistence.lastError).toMatchObject({ projectError: { code: 'newer_version' } });

    await persistence.save();

    expect(persistence.lastError).toMatchObject({ projectError: { code: 'newer_version' } });
    expect(await world.onDisk()).toBe(newer);
  });

  /** The read of `project.json` that stamps the write passes, the first one of the repeat fails. */
  const failReadOfRepeat = (world: World, manifest: string) => {
    const real = world.storage.readText.bind(world.storage);
    let reads = 0;

    world.storage.readText = (path) =>
      path === manifest && ++reads === 2
        ? Promise.reject(new StorageError('io', 'Injected readText failure', { path }))
        : real(path);
  };

  it.each([
    ['another schema of the project', true],
    ['a schema that is not in the project', false],
  ])(
    'project.json not read on the repeat, the file of %s at the path: not lost',
    async (_title, isLive) => {
      const { world, manifest } = await entered();
      const { persistence } = world.open();
      const other = serializeContracts(docOf(isLive ? world.betaId : 'sch_gone'));

      afterWrites(world, 1, async () => {
        await dropEntry(world, manifest);
        await world.storage.inner.writeText(world.contractsPath, other);
        failReadOfRepeat(world, manifest);
      });

      editTitle(world, 'New');
      await persistence.save();
      expect(persistence.lastError).toMatchObject({
        projectError: { code: 'manifest_unreadable' },
      });

      await persistence.save();

      // The bytes are still there: at their place, or in the copy made before the write
      const names = (await world.fileNames()).filter(
        (name) => name === 'alpha.contracts.json' || name.endsWith('.bak.json'),
      );
      const texts = await Promise.all(
        names.map((name) =>
          world.storage.readText(world.storage.join(world.project.dir, 'schemas', name)),
        ),
      );

      expect(texts).toContain(other);

      if (isLive) {
        expect(await world.onDisk()).toBe(other);
      }
    },
  );

  it('no space on the repeat: the next save reads the file before it writes', async () => {
    const { world, manifest } = await entered();
    const { persistence } = world.open();

    afterWrites(world, 1, async () => {
      await dropEntry(world, manifest);
      await world.storage.inner.remove(world.contractsPath);
      world.storage.failOn('writeText', { match: world.contractsPath });
    });

    editTitle(world, 'New');
    await persistence.save();
    expect(persistence.lastError).toMatchObject({
      projectError: { code: 'io', path: world.contractsPath },
    });

    const mark = world.storage.log.length;

    await persistence.save();

    expect(persistence.lastError).toBeNull();
    const after = world.storage.log.slice(mark).filter((call) => call.path === world.contractsPath);

    // The last read is that of the check that the entry comes back with its contracts in place
    expect(after.map((call) => call.op)).toEqual([
      'fileMark',
      'readBytes',
      'writeText',
      'fileMark',
      'readBytes',
    ]);
  });

  it.each([
    ['the write of the contracts fails', 'writeText'],
    ['project.json is not read on the first pass', 'readText'],
  ] as const)('an ordinary refusal (%s) leaves the base: nothing is read', async (_title, op) => {
    const { world, manifest } = await entered();
    const { persistence } = world.open();

    world.storage.failOn(op, { match: op === 'writeText' ? world.contractsPath : manifest });
    editTitle(world, 'New');
    await persistence.save();
    expect(persistence.lastError).toBeInstanceOf(ProjectOpError);

    const mark = world.storage.log.length;

    await persistence.save();

    expect(persistence.lastError).toBeNull();
    expect(contractsReads(world, mark)).toBe(0);
  });
});

describe('after a repeat that was refused', () => {
  const manifestOf = (world: World) => world.storage.join(world.project.dir, 'project.json');
  const schemaFile = (world: World, name: string) =>
    world.storage.join(world.project.dir, 'schemas', name);
  const copiesOf = async (world: World) =>
    (await world.fileNames())
      .filter((name) => name.endsWith('.bak.json'))
      .map((name) => schemaFile(world, name));
  /** Runs `act` right after the next write of the contracts of Alpha. */
  const afterWrite = (world: World, act: () => Promise<void>) => {
    const real = world.storage.writeText.bind(world.storage);
    let isArmed = true;

    world.storage.writeText = async (path, text) => {
      await real(path, text);

      if (path === world.contractsPath && isArmed) {
        isArmed = false;
        await act();
      }
    };
  };

  const readEntries = async (world: World) =>
    JSON.parse(await world.storage.inner.readText(manifestOf(world))) as Project['manifest'];
  /** Another program takes the entry of Alpha and its schema file away; the answer puts both back. */
  const takeAway = async (world: World) => {
    const { inner } = world.storage;
    const manifest = await inner.readText(manifestOf(world));
    const schema = await inner.readText(schemaFile(world, 'alpha.json'));
    const raw = await readEntries(world);

    raw.schemas = raw.schemas.filter((entry) => entry.id !== world.alphaId);
    await inner.writeText(manifestOf(world), JSON.stringify(raw));
    await inner.remove(schemaFile(world, 'alpha.json'));

    return async () => {
      await inner.writeText(manifestOf(world), manifest);
      await inner.writeText(schemaFile(world, 'alpha.json'), schema);
    };
  };

  /** The schema file alone goes under a new name, where the contracts cannot be written. */
  const moveSchema = async (world: World) => {
    const { inner } = world.storage;
    const moved = schemaFile(world, 'moved.json');

    await inner.writeText(moved, await inner.readText(schemaFile(world, 'alpha.json')));
    await inner.remove(schemaFile(world, 'alpha.json'));
    const raw = await readEntries(world);

    raw.schemas = raw.schemas.map((entry) =>
      entry.id === world.alphaId ? { ...entry, file: 'schemas/moved.json' } : entry,
    );
    await inner.writeText(manifestOf(world), JSON.stringify(raw));
    world.storage.failOn('writeText', { match: schemaFile(world, 'moved.contracts.json') });
  };

  const addContract = (world: World, id: string) =>
    world
      .open()
      .store.getState()
      .dispatch({ type: 'addContract', edgeId: 'e1', contract: createHttpEntry(id) as never });

  describe.each(['a write', '"Start over"'] as const)('%s answered "written"', (operation) => {
    it.each([
      ['schema_mismatch', 'of another live schema'],
      ['newer_version', 'of a newer version'],
    ])('%s: the next write does not overwrite a file %s put at the path', async (code) => {
      const options: Options = { hasSecond: true };

      if (operation === '"Start over"') {
        options.contracts = 'x';
      }

      const world = await createWorld(options);
      const { contracts, persistence } = world.open();

      await contracts.enter();
      let restore = async () => {};

      afterWrite(world, async () => {
        restore = await takeAway(world);
        world.storage.failOn('writeText', { match: world.contractsPath });
      });

      if (operation === 'a write') {
        editTitle(world, 'New');
        await persistence.save();
        expect(persistence.lastError).toMatchObject({ hasWrittenContracts: true });
      } else {
        expect(await contracts.startOver()).not.toBeNull();
      }

      world.storage.clearFailures();
      await restore();
      const theirs =
        code === 'schema_mismatch'
          ? serializeContracts(docOf(world.betaId))
          : JSON.stringify({ formatVersion: 99, schemaId: world.betaId, edges: {} });

      await world.storage.inner.writeText(world.contractsPath, theirs);

      addContract(world, 'n1');
      await persistence.save();

      expect(await world.onDisk()).toBe(theirs);
      expect(persistence.lastError).toMatchObject({ projectError: { code } });
    });
  });

  it.each(['passes', 'fails at project.json only'])(
    'a write answered "not written" after a copy: the next one, which %s, names that copy, once',
    async (next) => {
      const world = await createWorld({ contracts: null, index: { e1: 0, e2: 0 } });
      const { contracts, persistence } = world.open();

      await contracts.enter();
      await world.storage.writeText(world.contractsPath, 'not json');
      addContract(world, 'n1');
      afterWrite(world, () => moveSchema(world));
      await persistence.save();
      expect(persistence.lastError).toMatchObject({ hasWrittenContracts: false });
      expect(world.session.getSnapshot().notice).toBeNull();
      const copies = await copiesOf(world);

      expect(copies).toHaveLength(1);

      if (next !== 'passes') {
        world.storage.failOn('writeText', { match: manifestOf(world) });
      }

      await persistence.save();

      expect(await copiesOf(world)).toEqual(copies);
      expect(world.session.getSnapshot().notice).toEqual({
        kind: 'contractsAside',
        path: copies[0],
        other: 'unknown',
      });
      world.session.report(null);
      addContract(world, 'n2');
      await persistence.save();
      expect(persistence.lastError).toBeNull();
      expect(world.session.getSnapshot().notice).toBeNull();
    },
  );

  it('"Start over" answered "not written" after a copy: the next one makes none and names that copy, once', async () => {
    const world = await createWorld({ contracts: 'not json' });
    const { contracts, persistence } = world.open();

    await contracts.enter();
    let restore = async () => {};

    afterWrite(world, async () => {
      restore = await takeAway(world);
      await world.storage.inner.remove(world.contractsPath);
    });

    expect(await contracts.startOver()).toBeNull();
    expect(world.session.getSnapshot().notice).toBeNull();
    const copies = await copiesOf(world);

    expect(copies).toHaveLength(1);
    await restore();

    expect(await contracts.startOver()).toEqual({ copy: copies[0] });

    expect(await copiesOf(world)).toEqual(copies);
    expect(world.session.getSnapshot().notice).toEqual({
      kind: 'contractsStartedOver',
      path: copies[0],
    });
    world.session.report(null);
    addContract(world, 'n1');
    await persistence.save();
    expect(persistence.lastError).toBeNull();
    expect(world.session.getSnapshot().notice).toBeNull();
  });

  it('the next write takes the same copy for the same bytes: one message, and none after it', async () => {
    const world = await createWorld({ contracts: null, index: { e1: 0, e2: 0 } });
    const { contracts, persistence } = world.open();

    await contracts.enter();
    await world.storage.writeText(world.contractsPath, 'not json');
    addContract(world, 'n1');
    let restore = async () => {};

    afterWrite(world, async () => {
      restore = await takeAway(world);
      await world.storage.inner.writeText(world.contractsPath, 'not json');
      world.storage.failOn('writeText', { match: world.contractsPath });
    });

    await persistence.save();
    expect(persistence.lastError).toMatchObject({ hasWrittenContracts: false });
    expect(world.session.getSnapshot().notice).toBeNull();
    const copies = await copiesOf(world);

    expect(copies).toHaveLength(1);
    world.storage.clearFailures();
    await restore();

    await persistence.save();

    expect(persistence.lastError).toBeNull();
    expect(await copiesOf(world)).toEqual(copies);
    expect(world.session.getSnapshot().notice).toEqual({
      kind: 'contractsAside',
      path: copies[0],
      other: 'unknown',
    });
    world.session.report(null);
    addContract(world, 'n2');
    await persistence.save();
    expect(world.session.getSnapshot().notice).toBeNull();
  });
});
