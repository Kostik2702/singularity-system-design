import { describe, expect, it } from 'vitest';
import '@/editor/core/contract-commands';
import { contractsDoc, contractsSchema } from '@/editor/core/test-support';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createProject, createSchema, saveSchema } from '@/storage/projects';
import { serializeContracts } from '@/storage/serialization';
import { unwrap } from '@/storage/testing/results';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { nextTask } from '@/storage/testing/tasks';
import { createProjectSession } from '@/features/editor/screen/project-session';

/** A project with X (open, contracts loaded and on disk) and Z. */
async function createStage() {
  const storage = new ScriptedStorage(new MemoryStorage());
  const empty = unwrap(await createProject(storage, { root: '/p', name: 'Chat' }));
  const createdX = unwrap(await createSchema({ adapter: storage, project: empty }, 'X'));
  const created = unwrap(await createSchema({ adapter: storage, project: createdX.project }, 'Z'));
  const id = createdX.schema.id;
  const schema = contractsSchema();
  const project = unwrap(
    await saveSchema(
      { adapter: storage, project: created.project },
      {
        ...schema,
        id,
        name: 'X',
        // The fixture of the store names a node and an edge alike, which a file must not
        edges: schema.edges.map((edge) => (edge.id === 'pay' ? { ...edge, id: 'paid' } : edge)),
      },
    ),
  );
  const dir = project.dir;
  const MANIFEST = `${dir}/project.json`;
  const sheetPathX = `${dir}/schemas/x.json`;
  const CONTRACTS_PATH_X = `${dir}/schemas/x.contracts.json`;

  await storage.writeText(
    CONTRACTS_PATH_X,
    serializeContracts({ ...contractsDoc(), schemaId: id }),
  );

  const session = createProjectSession({
    storage,
    initial: project,
    isAutosaveOn: () => false,
    onLeave: () => {},
  });

  session.start();

  for (let i = 0; i < 50 && session.getSnapshot().isLoading; i += 1) {
    await nextTask();
  }

  expect(session.getSnapshot().notice).toBeNull();
  const open = () => session.getSnapshot().session!;

  await open().contracts.enter();

  const read = (path: string) => storage.inner.readText(path);
  const has = async (path: string) =>
    read(path).then(
      () => true,
      () => false,
    );
  const entries = async (): Promise<{ id: string }[]> =>
    (JSON.parse(await read(MANIFEST)) as { schemas: { id: string }[] }).schemas;
  const drop = async () => {
    const raw = JSON.parse(await read(MANIFEST)) as { schemas: { id: string }[] };

    raw.schemas = raw.schemas.filter((entry) => entry.id !== id);
    await storage.inner.writeText(MANIFEST, JSON.stringify(raw));
  };

  return {
    storage,
    session,
    id,
    zId: created.schema.id,
    schemaPathX: sheetPathX,
    CONTRACTS_PATH_X,
    read,
    has,
    entries,
    drop,
    open,
    listed: async () => (await entries()).some((entry) => entry.id === id),
    title: async () =>
      (JSON.parse(await read(CONTRACTS_PATH_X)) as ReturnType<typeof contractsDoc>).edges.web![0]!,
    retitle: () =>
      open()
        .store.getState()
        .dispatch({
          type: 'setContractValue',
          edgeId: 'web',
          contractId: 'h1',
          path: ['title'],
          value: 'Edited',
        }),
    rename: () => open().store.getState().dispatch({ type: 'renameSchema', name: 'Edited' }),
    save: () => open().persistence.save(),
    copies: async () =>
      (await storage.inner.list(`${dir}/schemas`)).filter((entry) =>
        entry.name.endsWith('.bak.json'),
      ),
    /** The calls on `path` of the kind `op` since `from`. */
    calls: (op: string, path: string, from = 0) =>
      storage.log.slice(from).filter((call) => call.op === op && call.path === path).length,
  };
}

describe('the open schema was taken out of the project from outside', () => {
  it('a contracts edit, X gone with its files: one save puts both back', async () => {
    const stage = await createStage();

    await stage.drop();
    await stage.storage.inner.remove(stage.schemaPathX);
    await stage.storage.inner.remove(stage.CONTRACTS_PATH_X);
    stage.retitle();
    await stage.save();
    expect(stage.open().persistence.status).toBe('saved');
    expect(await stage.listed()).toBe(true);
    expect(await stage.has(stage.schemaPathX)).toBe(true);
    expect(await stage.title()).toMatchObject({ title: 'Edited' });
  });

  it('x.json gone, its contracts there: contracts, then the clean schema', async () => {
    const stage = await createStage();

    await stage.drop();
    await stage.storage.inner.remove(stage.schemaPathX);
    const from = stage.storage.log.length;

    stage.retitle();
    await stage.save();
    expect(stage.open().persistence.status).toBe('saved');
    expect(await stage.listed()).toBe(true);
    expect(await stage.has(stage.schemaPathX)).toBe(true);
    expect(stage.calls('writeText', stage.CONTRACTS_PATH_X, from)).toBe(1);
    expect(await stage.copies()).toEqual([]);
  });

  it('a sheet edit: contracts nobody changed come back beside it', async () => {
    const stage = await createStage();

    await stage.drop();
    await stage.storage.inner.remove(stage.CONTRACTS_PATH_X);
    stage.rename();
    await stage.save();
    expect(stage.open().persistence.status).toBe('saved');
    expect(await stage.listed()).toBe(true);
    expect(await stage.has(stage.CONTRACTS_PATH_X)).toBe(true);
  });

  it('a file beside it that someone changed is copied; an equal one is not written', async () => {
    for (const isChanged of [true, false]) {
      const stage = await createStage();

      await stage.drop();

      if (isChanged) {
        const doc = { ...contractsDoc(), schemaId: stage.id, edges: {} };

        await stage.storage.inner.writeText(stage.CONTRACTS_PATH_X, serializeContracts(doc));
      }

      const from = stage.storage.log.length;

      stage.rename();
      await stage.save();
      expect(stage.open().persistence.status).toBe('saved');
      expect((await stage.copies()).length).toBe(isChanged ? 1 : 0);
      expect(stage.calls('writeText', stage.CONTRACTS_PATH_X, from)).toBe(isChanged ? 1 : 0);
    }
  });

  it('a blank document nobody edited does not touch the disk', async () => {
    const stage = await createStage();

    stage.open().store.setState({
      contracts: { kind: 'ready', doc: { formatVersion: 1, schemaId: stage.id, edges: {} } },
    });
    await stage.drop();
    await stage.storage.inner.remove(stage.CONTRACTS_PATH_X);
    const from = stage.storage.log.length;

    stage.rename();
    await stage.save();
    expect(stage.open().persistence.status).toBe('saved');
    expect(
      stage.storage.log.slice(from).filter((call) => call.path === stage.CONTRACTS_PATH_X),
    ).toEqual([]);
  });

  it.each([
    [
      'renames X',
      (stage: Awaited<ReturnType<typeof createStage>>) => stage.session.rename(stage.id, 'Y'),
    ],
    [
      'renames Z',
      (stage: Awaited<ReturnType<typeof createStage>>) => stage.session.rename(stage.zId, 'Y'),
    ],
    [
      'removes Z',
      (stage: Awaited<ReturnType<typeof createStage>>) => stage.session.remove(stage.zId),
    ],
    [
      'creates a schema',
      (stage: Awaited<ReturnType<typeof createStage>>) => stage.session.create('New'),
    ],
  ])('the user %s: the record comes back with the contracts', async (_, act) => {
    const stage = await createStage();

    await stage.drop();
    await stage.storage.inner.remove(stage.CONTRACTS_PATH_X);
    await act(stage);
    expect(await stage.listed()).toBe(true);
    expect(await stage.has(stage.CONTRACTS_PATH_X)).toBe(true);
  });

  it.each([
    [
      'rename',
      (stage: Awaited<ReturnType<typeof createStage>>) => stage.session.rename(stage.zId, 'Y'),
    ],
    ['create', (stage: Awaited<ReturnType<typeof createStage>>) => stage.session.create('New')],
  ])('%s, and the contracts cannot be written: X stays open, unsaved', async (name, act) => {
    const stage = await createStage();
    const before = stage.open();

    await stage.drop();
    await stage.storage.inner.remove(stage.CONTRACTS_PATH_X);
    stage.storage.failOn('writeText', {
      match: (path) => path === stage.CONTRACTS_PATH_X,
      times: Infinity,
    });
    await act(stage);
    expect(stage.open()).toBe(before);
    expect(before.persistence.status).toBe('error');
    expect(before.store.getState().hasHalfSavedLink).toBe(false);
    expect((await stage.entries()).length).toBe(name === 'create' ? 3 : 2);
  });

  it('create, and the contracts are written at the second attempt: the new schema opens', async () => {
    const stage = await createStage();
    const before = stage.open();

    await stage.drop();
    await stage.storage.inner.remove(stage.CONTRACTS_PATH_X);
    stage.storage.failOn('writeText', {
      match: (path) => path === stage.CONTRACTS_PATH_X,
      times: 1,
    });
    const from = stage.storage.log.length;

    await stage.session.create('New');
    expect(stage.calls('writeText', stage.CONTRACTS_PATH_X, from)).toBe(2);
    expect(await stage.has(stage.CONTRACTS_PATH_X)).toBe(true);
    expect(before.persistence.status).not.toBe('error');
    expect(stage.open().schemaId).not.toBe(stage.id);
    expect(stage.open().store.getState().schema.name).toBe('New');
  });
});

describe('the write of the contracts after another action is a cycle of the writer', () => {
  /** X is out of the project, its contracts erased; "rename Z" brings the entry back and the write of XC is parked. */
  async function parked(
    act: 'rename' | 'create' = 'rename',
    prepare?: (before: Awaited<ReturnType<typeof createStage>>) => Promise<void>,
  ) {
    const stage = await createStage();

    await prepare?.(stage);
    await stage.drop();
    await stage.storage.inner.remove(stage.CONTRACTS_PATH_X);
    const held = stage.storage.hold('writeText', (path) => path === stage.CONTRACTS_PATH_X);
    const acting =
      act === 'rename' ? stage.session.rename(stage.zId, 'Y') : stage.session.create('New');

    await held.reached;

    return { ...stage, held, acting };
  }

  it.each(['rename', 'create'] as const)(
    'X is taken out again meanwhile (%s): it is put back, not shown as saved without it',
    async (act) => {
      const stage = await parked(act);
      const before = stage.open();

      await stage.drop();
      await stage.storage.inner.remove(stage.schemaPathX);
      stage.held.release();
      await stage.acting;
      expect(await stage.listed()).toBe(true);
      expect(await stage.has(stage.schemaPathX)).toBe(true);
      expect(await stage.has(stage.CONTRACTS_PATH_X)).toBe(true);
      expect(before.persistence.status).toBe('saved');
      expect(stage.open() === before).toBe(act === 'rename');
    },
  );

  const reverse = (stage: Awaited<ReturnType<typeof createStage>>) =>
    expect(stage.open().store.getState().dispatch({ type: 'reverseEdge', id: 'in' })).toEqual({
      ok: true,
    });

  async function saveReversed(before: Awaited<ReturnType<typeof createStage>>) {
    reverse(before);
    await before.save();
  }

  it.each(['a reversal', 'the undo of a saved reversal'])(
    '%s while the refused write runs is not half of one',
    async (what) => {
      const isUndo = what !== 'a reversal';
      const stage = await parked('rename', isUndo ? saveReversed : undefined);

      if (isUndo) {
        stage.open().store.getState().undo();
      } else {
        reverse(stage);
      }

      stage.storage.failOn('writeText', {
        match: (path) => path === stage.CONTRACTS_PATH_X,
        times: Infinity,
      });
      stage.held.fail();
      await stage.acting;
      expect(stage.open().store.getState().hasHalfSavedLink).toBe(false);
      expect(stage.open().persistence.status).toBe('error');
    },
  );

  it('the view is left while the refused write runs: the document is held for the next save', async () => {
    const stage = await parked();

    stage.open().contracts.leave();
    stage.storage.failOn('writeText', {
      match: (path) => path === stage.CONTRACTS_PATH_X,
      times: Infinity,
    });
    stage.held.fail();
    await stage.acting;
    expect(stage.open().store.getState().contracts.kind).toBe('ready');
    expect(stage.open().persistence.status).toBe('error');
    stage.storage.clearFailures();
    await stage.save();
    expect(stage.open().persistence.status).toBe('saved');
    expect(await stage.has(stage.CONTRACTS_PATH_X)).toBe(true);
  });
});

describe('a save asked for while the next schema is made or read', () => {
  type Stage = Awaited<ReturnType<typeof createStage>>;
  type Way = 'create' | 'select';

  const until = async (done: () => boolean) => {
    for (let i = 0; i < 50 && !done(); i += 1) {
      await nextTask();
    }

    expect(done()).toBe(true);
  };

  const answer = async (stage: Stage, choice: 'discard') => {
    await until(() => stage.session.getSnapshot().leaveQuestion !== null);
    stage.session.answerLeave(choice);
  };

  /** X is out of the project with both its files, and the window knows it: nothing is unsaved. */
  async function lost() {
    const stage = await createStage();

    await stage.drop();
    await stage.storage.inner.remove(stage.schemaPathX);
    await stage.storage.inner.remove(stage.CONTRACTS_PATH_X);
    await stage.session.rename(stage.zId, 'Y');
    expect(stage.session.getSnapshot().removed.has(stage.id)).toBe(true);

    return stage;
  }

  /** The way to the next schema, stopped before that one is written (create) or read (select). */
  function going(stage: Stage, way: Way) {
    const sheet = (name: string) => (path: string) => path.endsWith(`/schemas/${name}.json`);

    if (way === 'create') {
      const held = stage.storage.hold('writeText', sheet('new'));

      void stage.session.create('New');

      return held;
    }

    const held = stage.storage.hold('readText', sheet('z'));

    stage.session.select(stage.zId);

    return held;
  }

  const idle = (stage: Stage) => until(() => !stage.session.getSnapshot().isBusy);

  it.each(['create', 'select'] as const)(
    '%s: X is closed only when its contracts are written',
    async (way) => {
      const stage = await lost();
      const before = stage.open();
      const next = going(stage, way);

      await next.reached;
      const write = stage.storage.hold('writeText', (path) => path === stage.CONTRACTS_PATH_X);

      void stage.save();
      void stage.save();
      next.release();
      await write.reached;

      for (let i = 0; i < 10; i += 1) {
        await nextTask();
      }

      expect(stage.open()).toBe(before);
      write.release();
      await idle(stage);
      expect(stage.open()).not.toBe(before);
      expect(await stage.has(stage.CONTRACTS_PATH_X)).toBe(true);
      expect(stage.session.getSnapshot().notice).toBeNull();
    },
  );

  it('a save clicked in the header while the read schema waits for the release is waited for too', async () => {
    const stage = await lost();
    const before = stage.open();
    const header = document.createElement('div');

    header.setAttribute('data-top-bar', '');
    document.body.append(header);
    const next = going(stage, 'select');

    await next.reached;
    header.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, buttons: 1 }));
    next.release();

    for (let i = 0; i < 10; i += 1) {
      await nextTask();
    }

    const write = stage.storage.hold('writeText', (path) => path === stage.CONTRACTS_PATH_X);

    header.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    void stage.save();
    await write.reached;

    for (let i = 0; i < 10; i += 1) {
      await nextTask();
    }

    expect(stage.open()).toBe(before);
    write.fail();
    await idle(stage);
    expect(stage.open()).toBe(before);
    expect(before.persistence.status).toBe('error');
    header.remove();
  });

  it.each([
    ['create', 'contracts'],
    ['create', 'sheet'],
    ['select', 'contracts'],
    ['select', 'sheet'],
  ] as const)('%s, the write of the %s is refused: X stays open', async (way, file) => {
    const stage = await lost();
    const before = stage.open();
    const next = going(stage, way);

    await next.reached;
    const path = file === 'sheet' ? stage.schemaPathX : stage.CONTRACTS_PATH_X;

    stage.storage.failOn('writeText', { match: (written) => written === path, times: Infinity });
    void stage.save();
    next.release();
    await idle(stage);
    expect(stage.open()).toBe(before);
    expect(before.persistence.status).toBe('error');
    expect(before.persistence.failure).not.toBeNull();
    expect(before.store.getState().contracts.kind).toBe('ready');
    expect((await stage.entries()).length).toBe(
      (way === 'create' ? 2 : 1) + (file === 'sheet' ? 0 : 1),
    );

    stage.storage.clearFailures();
    await stage.save();
    expect(before.persistence.status).toBe('saved');
    expect(await stage.listed()).toBe(true);
    expect(await stage.has(stage.CONTRACTS_PATH_X)).toBe(true);
  });

  it.each(['create', 'select'] as const)(
    '%s after "Don\'t save": the failed write of X holds nothing',
    async (way) => {
      const stage = await createStage();
      const before = stage.open();

      stage.retitle();
      stage.storage.failOn('writeText', {
        match: (path) => path === stage.CONTRACTS_PATH_X,
        times: Infinity,
      });
      await stage.save();
      expect(before.persistence.status).toBe('error');

      if (way === 'create') {
        void stage.session.create('New');
      } else {
        stage.session.select(stage.zId);
      }

      await answer(stage, 'discard');
      await until(() => stage.open() !== before);
    },
  );

  it('X is kept for an edit made during the creation: it takes the kept type also when its write fails', async () => {
    const stage = await createStage();
    const before = stage.open();
    const next = going(stage, 'create');

    await next.reached;
    expect(stage.session.addLater!({ type: 'service' })).toBe(true);
    stage.retitle();
    stage.storage.failOn('writeText', {
      match: (path) => path === stage.CONTRACTS_PATH_X,
      times: Infinity,
    });
    const saving = stage.save();

    next.release();
    await idle(stage);
    // The screen can be free before a slow write of the contracts has failed
    await saving;
    expect(stage.open()).toBe(before);
    expect(before.persistence.status).toBe('error');
    expect(stage.session.takeLater!(before.key)).toEqual([{ type: 'service' }]);
  });
});
