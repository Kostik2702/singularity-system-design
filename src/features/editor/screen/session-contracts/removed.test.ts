import { afterEach, describe, expect, it, vi } from 'vitest';
import { contractsFileOf } from '@/storage/projects';
import { createHttpEntry } from '@/model/fixtures-contracts';
import {
  docOf,
  createWorld,
  type World,
  editTitle,
  moveNode,
} from '@/features/editor/screen/testing/contracts-world';

afterEach(() => vi.restoreAllMocks());

interface BringOptions {
  isRecordBack?: boolean;
}

describe('the save of a removed schema with nothing edited only adds what the disk lacks', () => {
  /** Alpha is taken out of the project, record and files; the window learns of it. */
  async function lost(isLoaded: boolean) {
    const world = await createWorld({ hasSecond: true, contracts: ({ alpha }) => docOf(alpha) });
    const { dir } = world.session.getSnapshot().project;
    const disk = world.storage.inner;
    const path = {
      manifest: `${dir}/project.json`,
      sheet: `${dir}/schemas/alpha.json`,
      contracts: `${dir}/${contractsFileOf('schemas/alpha.json')}`,
    };
    const manifest = await disk.readText(path.manifest);
    const sheet = await disk.readText(path.sheet);
    const contracts = await disk.readText(path.contracts);

    if (isLoaded) {
      await world.open().contracts.enter();
      expect(world.phase().kind).toBe('ready');
    }

    const raw = JSON.parse(manifest) as { schemas: { id: string }[] };

    raw.schemas = raw.schemas.filter((schema) => schema.id !== world.alphaId);
    await disk.writeText(path.manifest, JSON.stringify(raw));
    await disk.remove(path.sheet);
    await disk.remove(path.contracts);
    await world.session.rename(world.betaId, 'Other');
    expect(world.session.getSnapshot().removed.has(world.alphaId)).toBe(true);
    const other = {
      sheet: sheet.replace('"Alpha"', '"Returned"'),
      contracts: contracts.replaceAll('/x', '/returned'),
    };
    const press = () => world.open().persistence.save();
    const status = () => world.open().persistence.status;
    /** The press whose write of `project.json` is refused. */
    const refused = async () => {
      world.storage.failOn('writeText', { match: path.manifest });
      await press();
      expect(status()).toBe('error');
    };

    const bring = async (
      files: ('sheet' | 'contracts')[],
      { isRecordBack = false }: BringOptions = {},
    ) => {
      for (const file of files) {
        await disk.writeText(path[file], other[file]);
      }

      if (isRecordBack) {
        await disk.writeText(path.manifest, manifest);
      }
    };

    const read = (file: keyof typeof path) => disk.readText(path[file]);
    const listed = async () =>
      (JSON.parse(await read('manifest')) as { schemas: { id: string }[] }).schemas.some(
        (schema) => schema.id === world.alphaId,
      );

    return { world, disk, path, other, press, refused, bring, read, listed, status };
  }

  it.each([true, false])(
    'refused half way, then all of it came back: nothing changes (contracts loaded: %s)',
    async (isLoaded) => {
      const stage = await lost(isLoaded);

      await stage.refused();
      await stage.bring(['sheet', 'contracts'], { isRecordBack: true });
      const record = await stage.read('manifest');

      await stage.press();
      expect(await stage.read('sheet')).toBe(stage.other.sheet);
      expect(await stage.read('contracts')).toBe(stage.other.contracts);
      expect(await stage.read('manifest')).toBe(record);
      expect(stage.status()).toBe('saved');
      expect(stage.world.session.getSnapshot().removed.size).toBe(0);
      expect(
        (await stage.disk.list(`${stage.world.session.getSnapshot().project.dir}/schemas`)).length,
      ).toBe(3);
    },
  );

  it('the files alone came back: the record is written, they stay', async () => {
    const stage = await lost(true);

    await stage.bring(['sheet', 'contracts']);
    await stage.press();
    expect(await stage.listed()).toBe(true);
    expect(await stage.read('sheet')).toBe(stage.other.sheet);
    expect(await stage.read('contracts')).toBe(stage.other.contracts);
    expect(stage.status()).toBe('saved');
    expect(stage.world.session.getSnapshot().project.manifest.schemas).toHaveLength(2);
    expect(stage.world.session.getSnapshot().returned).toEqual([]);
  });

  it('the sheet alone came back: the loaded contracts are written beside it', async () => {
    const stage = await lost(true);

    await stage.bring(['sheet']);
    await stage.press();
    expect(await stage.listed()).toBe(true);
    expect(await stage.read('sheet')).toBe(stage.other.sheet);
    expect(await stage.read('contracts')).toContain('/x');
    expect(stage.status()).toBe('saved');
  });

  it('refused and nothing came back: the next press adds the rest and keeps the written sheet', async () => {
    const stage = await lost(true);

    await stage.refused();
    await stage.press();
    expect(await stage.listed()).toBe(true);
    expect(await stage.read('contracts')).toContain('/x');
    expect(stage.status()).toBe('saved');
    // The one of the first press
    expect(stage.world.calls('writeText', stage.path.sheet)).toHaveLength(1);
    expect(stage.world.session.getSnapshot().returned).toEqual([]);
  });

  it('refused on the record alone: no file is touched, and the next press writes it', async () => {
    const stage = await lost(true);

    await stage.bring(['sheet', 'contracts']);
    await stage.refused();
    expect(await stage.listed()).toBe(false);
    await stage.press();
    expect(await stage.listed()).toBe(true);
    expect(await stage.read('sheet')).toBe(stage.other.sheet);
    expect(await stage.read('contracts')).toBe(stage.other.contracts);
    expect(stage.status()).toBe('saved');
  });

  it('edited between the presses: the save is the usual one', async () => {
    const stage = await lost(true);

    await stage.refused();
    await stage.bring(['sheet', 'contracts'], { isRecordBack: true });
    moveNode(stage.world);
    await stage.press();
    expect(await stage.read('sheet')).not.toContain('"Returned"');
    // The contracts of the window replace those that came back, after a copy of those is taken
    expect(await stage.read('contracts')).not.toContain('/returned');
    // Five: the sheet that came back is not one the window knows, so it is copied too
    expect(
      (await stage.disk.list(`${stage.world.session.getSnapshot().project.dir}/schemas`)).length,
    ).toBe(5);
  });

  it('an edit undone to the pressed state is no edit', async () => {
    const stage = await lost(true);

    await stage.refused();
    await stage.bring(['sheet', 'contracts'], { isRecordBack: true });
    const store = stage.world.open().store;

    moveNode(stage.world);
    store.getState().undo();
    await stage.press();
    expect(await stage.read('sheet')).toBe(stage.other.sheet);
    expect(await stage.read('contracts')).toBe(stage.other.contracts);
  });

  const DAMAGED = '<<<<<<< HEAD\n{"id": "sc';
  const names = async (stage: Awaited<ReturnType<typeof lost>>) =>
    (await stage.disk.list(`${stage.world.session.getSnapshot().project.dir}/schemas`)).map(
      (listedEntry) => listedEntry.name,
    );
  const copies = async (stage: Awaited<ReturnType<typeof lost>>) =>
    (await names(stage)).filter((name) => name.endsWith('.bak.json'));
  /** A circle of the schema and the contracts never lets a timer run: stop it. */
  const guard = (stage: Awaited<ReturnType<typeof lost>>) => {
    const { log } = stage.world.storage;
    const from = log.length;
    const push = log.push.bind(log);

    log.push = (...calls) => {
      if (log.length - from > 300) {
        throw new Error('more than 300 calls');
      }

      return push(...calls);
    };
  };

  /** The sheet that the project names for Alpha. */
  const named = async (stage: Awaited<ReturnType<typeof lost>>) => {
    const raw = JSON.parse(await stage.read('manifest')) as {
      schemas: { id: string; file: string }[];
    };
    const { file } = raw.schemas.find((schema) => schema.id === stage.world.alphaId)!;

    return stage.disk.readText(`${stage.world.session.getSnapshot().project.dir}/${file}`);
  };

  it.each(['entry', 'no entry', 'no project.json'])(
    'a sheet file that does not say whose it is is not X: %s',
    async (how) => {
      const stage = await lost(true);

      await stage.disk.writeText(stage.path.sheet, DAMAGED);
      await stage.bring(['contracts'], { isRecordBack: how === 'entry' });

      if (how === 'no project.json') {
        await stage.disk.remove(stage.path.manifest);
      }

      guard(stage);
      await stage.press();
      expect(stage.status()).toBe('saved');
      expect(JSON.parse(await named(stage))).toMatchObject({ id: stage.world.alphaId });

      if (how === 'no entry') {
        expect(await stage.read('sheet')).toBe(DAMAGED);
      }
    },
  );

  it('a damaged sheet, project.json refused: the next press passes', async () => {
    const stage = await lost(true);

    await stage.disk.writeText(stage.path.sheet, DAMAGED);
    await stage.bring(['contracts'], { isRecordBack: true });
    guard(stage);
    await stage.refused();
    await stage.press();
    expect(stage.status()).toBe('saved');
    expect(JSON.parse(await named(stage))).toMatchObject({ id: stage.world.alphaId });
    expect(await stage.read('contracts')).toBe(stage.other.contracts);
  });

  it('no sheet, other contracts beside: they are copied, then written from the window', async () => {
    const stage = await lost(true);

    await stage.bring(['contracts']);
    await stage.press();
    expect(stage.status()).toBe('saved');
    expect(await stage.read('contracts')).not.toContain('/returned');
    const [copy, ...more] = await copies(stage);

    expect(more).toEqual([]);
    const dir = stage.world.session.getSnapshot().project.dir;

    expect(await stage.disk.readText(`${dir}/schemas/${copy}`)).toBe(stage.other.contracts);
  });

  it('the write of those contracts refused: the next press makes no second copy', async () => {
    const stage = await lost(true);

    await stage.bring(['contracts']);
    stage.world.storage.failOn('writeText', { match: stage.path.contracts });
    await stage.press();
    expect(stage.status()).toBe('error');
    await stage.press();
    expect(stage.status()).toBe('saved');
    expect(await stage.read('contracts')).not.toContain('/returned');
    expect(await copies(stage)).toHaveLength(1);
  });
});

describe('the contracts of an edge that is not in the schema', () => {
  const edges = { e1: [createHttpEntry('c1')], gone: [createHttpEntry('g')] };
  const entered = async (list: Record<string, unknown[]> = edges, autosave = false) => {
    const world = await createWorld({
      autosave,
      index: { e1: 1, e2: 0 },
      contracts: ({ alpha }) => docOf(alpha, list),
    });
    const there = await world.storage.inner.readText(world.contractsPath);

    await world.open().contracts.enter();
    const copies = async () =>
      (await world.fileNames()).filter((name) => name.endsWith('.bak.json'));
    const save = async (title: string) => {
      editTitle(world, title);
      await world.open().persistence.save();
    };

    return { world, there, copies, save };
  };

  const getSchemaPath = (world: World, name: string) =>
    world.storage.join(world.project.dir, 'schemas', name);
  const reads = (world: World) =>
    world.calls('readText', '.contracts.json').length +
    world.calls('readBytes', '.contracts.json').length;

  it('the first write copies the file and tells it once; later writes read and copy nothing', async () => {
    const { world, there, copies, save } = await entered();

    await save('one');
    const [copy] = await copies();

    expect(await world.storage.readText(getSchemaPath(world, copy!))).toBe(there);
    expect(world.session.getSnapshot().notice).toEqual({
      kind: 'contractsAside',
      path: getSchemaPath(world, copy!),
      hasDropped: true,
    });
    expect(
      Object.keys(JSON.parse(await world.storage.inner.readText(world.contractsPath)).edges),
    ).toEqual(['e1']);
    world.session.report(null);
    await save('two');
    expect(await copies()).toHaveLength(1);
    expect(world.session.getSnapshot().notice).toBeNull();
    // The load, and one read before the first write
    expect(reads(world)).toBe(2);
  });

  it('the copy put back over the file is copied again before the next write', async () => {
    const { world, there, copies, save } = await entered();

    await save('one');
    await world.storage.inner.writeText(world.contractsPath, there);
    await save('two');
    expect(await copies()).toHaveLength(2);
    expect(world.session.getSnapshot().notice).toMatchObject({ hasDropped: true });
  });

  it('a copy that fails keeps the file; the repeat makes it', async () => {
    const { world, there, copies, save } = await entered();

    world.storage.failOn('writeBytes', { match: (path) => path.endsWith('.bak.json') });
    await save('one');
    expect(await world.storage.inner.readText(world.contractsPath)).toBe(there);
    expect(world.open().persistence.status).toBe('error');
    await world.open().persistence.save();
    expect(await copies()).toHaveLength(1);
    expect(
      Object.keys(JSON.parse(await world.storage.inner.readText(world.contractsPath)).edges),
    ).toEqual(['e1']);
  });

  it('a write that fails after the copy tells it, with its reason, when the repeat lands', async () => {
    const { world, copies, save } = await entered();

    world.storage.failOn('writeText', { match: (path) => path === world.contractsPath });
    await save('one');
    expect(world.session.getSnapshot().notice).toBeNull();
    await world.open().persistence.save();
    expect(await copies()).toHaveLength(1);
    expect(world.session.getSnapshot().notice).toMatchObject({ hasDropped: true });
  });

  it('nothing to lose: one read, one write per save, no copy', async () => {
    const { world, copies, save } = await entered({ e1: [createHttpEntry('c1')], gone: [] });

    await save('one');
    await save('two');
    expect(await copies()).toEqual([]);
    expect(reads(world)).toBe(1);
  });

  it('an edge removed in this session is not one of other edges: a changed file is said changed', async () => {
    const { world, copies, save } = await entered({
      e1: [createHttpEntry('c1')],
      e2: [createHttpEntry('c2')],
    });
    const theirs = JSON.stringify(
      docOf(world.alphaId, { e1: [createHttpEntry('c1')], e2: [createHttpEntry('other')] }),
    );

    world
      .open()
      .store.getState()
      .dispatch({ type: 'removeEdges', ids: ['e2'] });
    await world.storage.inner.writeText(world.contractsPath, theirs);
    await save('two');
    const [copy = ''] = await copies();

    expect(await world.storage.readText(getSchemaPath(world, copy))).toBe(theirs);
    expect(world.session.getSnapshot().notice).toEqual({
      kind: 'contractsAside',
      path: getSchemaPath(world, copy),
      isChanged: true,
    });
  });
});
