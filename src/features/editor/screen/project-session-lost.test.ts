import { describe, expect, it } from 'vitest';
import '@/editor/core/contract-commands';
import { contractsDoc, contractsSchema } from '@/editor/core/test-support';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createProject, createSchema, saveSchema } from '@/storage/projects';
import { serializeContracts } from '@/storage/serialization';
import { unwrap } from '@/storage/testing/results';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { createProjectSession } from './project-session';

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** A project with X (open, contracts loaded and on disk) and Z. */
async function stage() {
  const storage = new ScriptedStorage(new MemoryStorage());
  const empty = unwrap(await createProject(storage, { root: '/p', name: 'Chat' }));
  const x = unwrap(await createSchema({ adapter: storage, project: empty }, 'X'));
  const z = unwrap(await createSchema({ adapter: storage, project: x.project }, 'Z'));
  const id = x.schema.id;
  const schema = contractsSchema();
  const project = unwrap(
    await saveSchema(
      { adapter: storage, project: z.project },
      {
        ...schema,
        id,
        name: 'X',
        // the fixture of the store names a node and an edge alike, which a file must not
        edges: schema.edges.map((e) => (e.id === 'pay' ? { ...e, id: 'paid' } : e)),
      },
    ),
  );
  const dir = project.dir;
  const MANIFEST = `${dir}/project.json`;
  const X = `${dir}/schemas/x.json`;
  const XC = `${dir}/schemas/x.contracts.json`;

  await storage.writeText(XC, serializeContracts({ ...contractsDoc(), schemaId: id }));

  const session = createProjectSession({
    storage,
    initial: project,
    isAutosaveOn: () => false,
    onLeave: () => {},
  });

  session.start();

  for (let i = 0; i < 50 && session.getSnapshot().isLoading; i += 1) {
    await settle();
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
    zId: z.schema.id,
    X,
    XC,
    read,
    has,
    entries,
    drop,
    open,
    listed: async () => (await entries()).some((entry) => entry.id === id),
    title: async () =>
      (JSON.parse(await read(XC)) as ReturnType<typeof contractsDoc>).edges.web![0]!,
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
      (await storage.inner.list(`${dir}/schemas`)).filter((e) => e.name.endsWith('.bak.json')),
    /** The calls on `path` of the kind `op` since `from`. */
    calls: (op: string, path: string, from = 0) =>
      storage.log.slice(from).filter((c) => c.op === op && c.path === path).length,
  };
}

describe('the open schema was taken out of the project from outside (SSD-798)', () => {
  it('a contracts edit, X gone with its files: one save puts both back (S-3)', async () => {
    const s = await stage();

    await s.drop();
    await s.storage.inner.remove(s.X);
    await s.storage.inner.remove(s.XC);
    s.retitle();
    await s.save();
    expect(s.open().persistence.status).toBe('saved');
    expect(await s.listed()).toBe(true);
    expect(await s.has(s.X)).toBe(true);
    expect(await s.title()).toMatchObject({ title: 'Edited' });
  });

  it('x.json gone, its contracts there: contracts, then the clean schema (G-26)', async () => {
    const s = await stage();

    await s.drop();
    await s.storage.inner.remove(s.X);
    const from = s.storage.log.length;

    s.retitle();
    await s.save();
    expect(s.open().persistence.status).toBe('saved');
    expect(await s.listed()).toBe(true);
    expect(await s.has(s.X)).toBe(true);
    expect(s.calls('writeText', s.XC, from)).toBe(1);
    expect(await s.copies()).toEqual([]);
  });

  it('a sheet edit: contracts nobody changed come back beside it (S-5)', async () => {
    const s = await stage();

    await s.drop();
    await s.storage.inner.remove(s.XC);
    s.rename();
    await s.save();
    expect(s.open().persistence.status).toBe('saved');
    expect(await s.listed()).toBe(true);
    expect(await s.has(s.XC)).toBe(true);
  });

  it('a file beside it that someone changed is copied; an equal one is not written (G-28)', async () => {
    for (const changed of [true, false]) {
      const s = await stage();

      await s.drop();

      if (changed) {
        const doc = { ...contractsDoc(), schemaId: s.id, edges: {} };

        await s.storage.inner.writeText(s.XC, serializeContracts(doc));
      }

      const from = s.storage.log.length;

      s.rename();
      await s.save();
      expect(s.open().persistence.status).toBe('saved');
      expect((await s.copies()).length).toBe(changed ? 1 : 0);
      expect(s.calls('writeText', s.XC, from)).toBe(changed ? 1 : 0);
    }
  });

  it('a blank document nobody edited does not touch the disk (G-30)', async () => {
    const s = await stage();

    s.open().store.setState({
      contracts: { kind: 'ready', doc: { formatVersion: 1, schemaId: s.id, edges: {} } },
    });
    await s.drop();
    await s.storage.inner.remove(s.XC);
    const from = s.storage.log.length;

    s.rename();
    await s.save();
    expect(s.open().persistence.status).toBe('saved');
    expect(s.storage.log.slice(from).filter((c) => c.path === s.XC)).toEqual([]);
  });

  it.each([
    ['renames X', (s: Awaited<ReturnType<typeof stage>>) => s.session.rename(s.id, 'Y')],
    ['renames Z', (s: Awaited<ReturnType<typeof stage>>) => s.session.rename(s.zId, 'Y')],
    ['removes Z', (s: Awaited<ReturnType<typeof stage>>) => s.session.remove(s.zId)],
    ['creates a schema', (s: Awaited<ReturnType<typeof stage>>) => s.session.create('New')],
  ])('the user %s: the record comes back with the contracts (G-41)', async (_n, act) => {
    const s = await stage();

    await s.drop();
    await s.storage.inner.remove(s.XC);
    await act(s);
    expect(await s.listed()).toBe(true);
    expect(await s.has(s.XC)).toBe(true);
  });

  it.each([
    ['rename', (s: Awaited<ReturnType<typeof stage>>) => s.session.rename(s.zId, 'Y')],
    ['create', (s: Awaited<ReturnType<typeof stage>>) => s.session.create('New')],
  ])('%s, and the contracts cannot be written: X stays open, unsaved (K-8)', async (name, act) => {
    const s = await stage();
    const before = s.open();

    await s.drop();
    await s.storage.inner.remove(s.XC);
    s.storage.failOn('writeText', { match: (path) => path === s.XC, times: Infinity });
    await act(s);
    expect(s.open()).toBe(before);
    expect(before.persistence.status).toBe('error');
    expect(before.store.getState().hasHalfSavedLink).toBe(false);
    expect((await s.entries()).length).toBe(name === 'create' ? 3 : 2);
  });

  it('create, and the contracts are written at the second attempt: the new schema opens (K-8)', async () => {
    const s = await stage();
    const before = s.open();

    await s.drop();
    await s.storage.inner.remove(s.XC);
    s.storage.failOn('writeText', { match: (path) => path === s.XC, times: 1 });
    const from = s.storage.log.length;

    await s.session.create('New');
    expect(s.calls('writeText', s.XC, from)).toBe(2);
    expect(await s.has(s.XC)).toBe(true);
    expect(before.persistence.status).not.toBe('error');
    expect(s.open().schemaId).not.toBe(s.id);
    expect(s.open().store.getState().schema.name).toBe('New');
  });
});

describe('the write of the contracts after another action is a cycle of the writer (SSD-798)', () => {
  /** X is out of the project, its contracts erased; "rename Z" brings the entry back and the write of XC is parked. */
  async function parked(
    act: 'rename' | 'create' = 'rename',
    prepare?: (s: Awaited<ReturnType<typeof stage>>) => Promise<void>,
  ) {
    const s = await stage();

    await prepare?.(s);
    await s.drop();
    await s.storage.inner.remove(s.XC);
    const held = s.storage.hold('writeText', (path) => path === s.XC);
    const acting = act === 'rename' ? s.session.rename(s.zId, 'Y') : s.session.create('New');

    await held.reached;

    return { ...s, held, acting };
  }

  it.each(['rename', 'create'] as const)(
    'X is taken out again meanwhile (%s): it is put back, not shown as saved without it (G-26)',
    async (act) => {
      const s = await parked(act);
      const before = s.open();

      await s.drop();
      await s.storage.inner.remove(s.X);
      s.held.release();
      await s.acting;
      expect(await s.listed()).toBe(true);
      expect(await s.has(s.X)).toBe(true);
      expect(await s.has(s.XC)).toBe(true);
      expect(before.persistence.status).toBe('saved');
      expect(s.open() === before).toBe(act === 'rename');
    },
  );

  const reverse = (s: Awaited<ReturnType<typeof stage>>) =>
    expect(s.open().store.getState().dispatch({ type: 'reverseEdge', id: 'in' })).toEqual({
      ok: true,
    });

  it.each(['a reversal', 'the undo of a saved reversal'])(
    '%s while the refused write runs is not half of one (FR-5)',
    async (what) => {
      const undo = what !== 'a reversal';
      const s = await parked(
        'rename',
        undo
          ? async (before) => {
              reverse(before);
              await before.save();
            }
          : undefined,
      );

      if (undo) {
        s.open().store.getState().undo();
      } else {
        reverse(s);
      }

      s.storage.failOn('writeText', { match: (path) => path === s.XC, times: Infinity });
      s.held.fail();
      await s.acting;
      expect(s.open().store.getState().hasHalfSavedLink).toBe(false);
      expect(s.open().persistence.status).toBe('error');
    },
  );

  it('the view is left while the refused write runs: the document is held for the next save', async () => {
    const s = await parked();

    s.open().contracts.leave();
    s.storage.failOn('writeText', { match: (path) => path === s.XC, times: Infinity });
    s.held.fail();
    await s.acting;
    expect(s.open().store.getState().contracts.kind).toBe('ready');
    expect(s.open().persistence.status).toBe('error');
    s.storage.clearFailures();
    await s.save();
    expect(s.open().persistence.status).toBe('saved');
    expect(await s.has(s.XC)).toBe(true);
  });
});

describe('a save asked for while the next schema is made or read (SSD-946)', () => {
  type Stage = Awaited<ReturnType<typeof stage>>;
  type Way = 'create' | 'select';

  const until = async (done: () => boolean) => {
    for (let i = 0; i < 50 && !done(); i += 1) {
      await settle();
    }

    expect(done()).toBe(true);
  };

  const answer = async (s: Stage, choice: 'discard') => {
    await until(() => s.session.getSnapshot().leaveQuestion !== null);
    s.session.answerLeave(choice);
  };

  /** X is out of the project with both its files, and the window knows it: nothing is unsaved. */
  async function lost() {
    const s = await stage();

    await s.drop();
    await s.storage.inner.remove(s.X);
    await s.storage.inner.remove(s.XC);
    await s.session.rename(s.zId, 'Y');
    expect(s.session.getSnapshot().removed.has(s.id)).toBe(true);

    return s;
  }

  /** The way to the next schema, stopped before that one is written (create) or read (select). */
  function going(s: Stage, way: Way) {
    const sheet = (name: string) => (path: string) => path.endsWith(`/schemas/${name}.json`);

    if (way === 'create') {
      const held = s.storage.hold('writeText', sheet('new'));

      void s.session.create('New');

      return held;
    }

    const held = s.storage.hold('readText', sheet('z'));

    s.session.select(s.zId);

    return held;
  }

  const idle = (s: Stage) => until(() => !s.session.getSnapshot().isBusy);

  it.each(['create', 'select'] as const)(
    '%s: X is closed only when its contracts are written',
    async (way) => {
      const s = await lost();
      const before = s.open();
      const next = going(s, way);

      await next.reached;
      const write = s.storage.hold('writeText', (path) => path === s.XC);

      void s.save();
      void s.save();
      next.release();
      await write.reached;

      for (let i = 0; i < 10; i += 1) {
        await settle();
      }

      expect(s.open()).toBe(before);
      write.release();
      await idle(s);
      expect(s.open()).not.toBe(before);
      expect(await s.has(s.XC)).toBe(true);
      expect(s.session.getSnapshot().notice).toBeNull();
    },
  );

  it('a save clicked in the header while the read schema waits for the release is waited for too', async () => {
    const s = await lost();
    const before = s.open();
    const header = document.createElement('div');

    header.setAttribute('data-top-bar', '');
    document.body.append(header);
    const next = going(s, 'select');

    await next.reached;
    header.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, buttons: 1 }));
    next.release();

    for (let i = 0; i < 10; i += 1) {
      await settle();
    }

    const write = s.storage.hold('writeText', (path) => path === s.XC);

    header.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    void s.save();
    await write.reached;

    for (let i = 0; i < 10; i += 1) {
      await settle();
    }

    expect(s.open()).toBe(before);
    write.fail();
    await idle(s);
    expect(s.open()).toBe(before);
    expect(before.persistence.status).toBe('error');
    header.remove();
  });

  it.each([
    ['create', 'contracts'],
    ['create', 'sheet'],
    ['select', 'contracts'],
    ['select', 'sheet'],
  ] as const)('%s, the write of the %s is refused: X stays open', async (way, file) => {
    const s = await lost();
    const before = s.open();
    const next = going(s, way);

    await next.reached;
    const path = file === 'sheet' ? s.X : s.XC;

    s.storage.failOn('writeText', { match: (written) => written === path, times: Infinity });
    void s.save();
    next.release();
    await idle(s);
    expect(s.open()).toBe(before);
    expect(before.persistence.status).toBe('error');
    expect(before.persistence.failure).not.toBeNull();
    expect(before.store.getState().contracts.kind).toBe('ready');
    expect((await s.entries()).length).toBe(
      (way === 'create' ? 2 : 1) + (file === 'sheet' ? 0 : 1),
    );

    s.storage.clearFailures();
    await s.save();
    expect(before.persistence.status).toBe('saved');
    expect(await s.listed()).toBe(true);
    expect(await s.has(s.XC)).toBe(true);
  });

  it.each(['create', 'select'] as const)(
    '%s after "Don\'t save": the failed write of X holds nothing',
    async (way) => {
      const s = await stage();
      const before = s.open();

      s.retitle();
      s.storage.failOn('writeText', { match: (path) => path === s.XC, times: Infinity });
      await s.save();
      expect(before.persistence.status).toBe('error');

      if (way === 'create') {
        void s.session.create('New');
      } else {
        s.session.select(s.zId);
      }

      await answer(s, 'discard');
      await until(() => s.open() !== before);
    },
  );

  it('X is kept for an edit made during the creation: it takes the kept type also when its write fails', async () => {
    const s = await stage();
    const before = s.open();
    const next = going(s, 'create');

    await next.reached;
    expect(s.session.addLater!({ type: 'service' })).toBe(true);
    s.retitle();
    s.storage.failOn('writeText', { match: (path) => path === s.XC, times: Infinity });
    void s.save();
    next.release();
    await idle(s);
    expect(s.open()).toBe(before);
    expect(before.persistence.status).toBe('error');
    expect(s.session.takeLater!(before.key)).toEqual([{ type: 'service' }]);
  });
});
