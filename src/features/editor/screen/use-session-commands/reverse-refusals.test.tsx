import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { EditorProvider } from '@/editor';
import { initI18n } from '@/i18n';
import { ModelError } from '@/model/ops';
import { createSchema, loadSchema } from '@/storage/projects';
import { unwrap } from '@/storage/testing/results';
import { makeOldDate } from '@/storage/testing/clock';
import { nextTask } from '@/storage/testing/tasks';
import { isContractsPath } from '@/storage/testing/paths';
import { noticeText } from '@/features/editor/screen/errors';
import { createProjectSession } from '@/features/editor/screen/project-session';
import { useSessionCommands } from '@/features/editor/screen/use-session-commands';
import { warmContractsCode } from '@/features/editor/screen/testing/warm-contracts';
import { createWorld, openSession, mountHook, ends } from './testing/reversal';
import { probe } from './testing/editor-probe';

vi.mock('@/canvas', async (original) =>
  (await import('./testing/picker-canvas')).pickerCanvas(await original()),
);

vi.mock('@/editor', async (original) =>
  (await import('./testing/editor-probe')).probedEditor(await original()),
);

beforeAll(() => initI18n('en'));
beforeAll(warmContractsCode);

beforeEach(() => {
  probe.store = null;
});

afterEach(cleanup);

describe('noticeText of the refusals of the reversal', () => {
  it('names the file for a blocked read and says nothing of a path for the others', () => {
    const translate = ((key: string, options?: { path?: string }) =>
      options?.path === undefined ? key : `${key}:${options.path}`) as never;

    expect(noticeText(translate, { kind: 'reverseBlocked', path: '/p/x.contracts.json' })).toBe(
      'editor.screen.alerts.reverseBlocked:/p/x.contracts.json',
    );
    expect(noticeText(translate, { kind: 'reverseNewerVersion' })).toBe(
      'editor.screen.alerts.reverseNewerVersion',
    );
    expect(noticeText(translate, { kind: 'reverseUnknownForm' })).toBe(
      'editor.screen.alerts.reverseUnknownForm',
    );
  });
});

describe('acc: the refusals of the reversal', () => {
  it.each([
    ['conflict', { code: 'conflict', path: '/p/other.contracts.json', ownerId: 's2' }],
    ['io', { code: 'io', path: '/p/io.contracts.json' }],
  ])(
    'blocked %s after the read: reverseBlocked with the path of the block, the schema file untouched, no step',
    async (_, block) => {
      const world = await createWorld();
      const openedSession = await openSession(world);
      const real = openedSession.open();
      const session = {
        ...real,
        contracts: {
          ...real.contracts,
          withContracts: async <Value,>(run: (phase: never) => Value) =>
            run({ kind: 'blocked', block } as never),
        },
      };
      const { report, hook } = mountHook(session as typeof real);

      await act(() => hook.result.current.reverseEdge('e1')!);
      expect(report).toHaveBeenCalledExactlyOnceWith({ kind: 'reverseBlocked', path: block.path });
      expect(ends(real.store, 'e1')).toBe('a>b');
      expect(real.store.getState().canUndo).toBe(false);
    },
  );

  it('the four bars in Russian, word for word from the locale', async () => {
    const { i18n, setLanguage } = await import('@/i18n');

    await setLanguage('ru');

    try {
      const translate = i18n.t.bind(i18n) as never;

      expect(
        noticeText(translate, { kind: 'reverseBlocked', path: '/p/Альфа.contracts.json' }),
      ).toBe(
        'Связь не развёрнута: файл контрактов /p/Альфа.contracts.json не прочитан. Причина и действия — в «Контракты» этой связи.',
      );
      expect(noticeText(translate, { kind: 'reverseNewerVersion' })).toBe(
        'Связь не развёрнута: контракты записаны более новой версией приложения. Обновите приложение.',
      );
      expect(noticeText(translate, { kind: 'reverseUnknownForm' })).toBe(
        'Связь не развёрнута: у неё есть контракты незнакомого вида из более новой версии приложения.',
      );
      expect(
        noticeText(translate, {
          kind: 'rejected',
          error: new ModelError('contracts_unavailable', 'x'),
        }),
      ).toBe('Изменение не применено.');
    } finally {
      await setLanguage('en');
    }
  });

  it('a second call while the read is held makes no second read even for another edge, and the null path stays silent of steps', async () => {
    const world = await createWorld();
    const openedSession = await openSession(world);
    const { store } = openedSession.open();
    const held = world.storage.hold('readText', isContractsPath);
    const { report, hook } = mountHook(openedSession.open());
    const first = hook.result.current.reverseEdge('e1')!;

    await held.reached;

    for (let i = 0; i < 3; i += 1) {
      hook.result.current.reverseEdge('e1');
    }

    held.release();
    await act(() => first);
    expect(openedSession.reads()).toBe(1);
    expect(ends(store, 'e1')).toBe('b>a');
    store.getState().undo();
    expect(ends(store, 'e1')).toBe('a>b');
    expect(store.getState().canUndo).toBe(false);
    expect(report).not.toHaveBeenCalled();
  });
});

describe('a way out waits for the reversal that waits for the contracts', () => {
  /** The session over the world with the real hook on its open sheet; the read of the contracts is held. */
  async function waiting(
    options: Parameters<typeof createWorld>[0] & { hasNoChunk?: boolean; autosave?: boolean } = {},
  ) {
    const world = await createWorld(options);
    const second = unwrap(
      await createSchema({ adapter: world.storage, project: world.project }, 'Beta', {
        now: makeOldDate,
      }),
    );
    const beta = second.schema.id;
    const onLeave = vi.fn();
    const session = createProjectSession({
      storage: world.storage,
      initial: second.project,
      isAutosaveOn: () => options.autosave ?? true,
      onLeave,
    });

    session.start();
    await nextTask();
    const real = session.getSnapshot().session!;
    let lose: () => void = () => {};

    if (options.hasNoChunk) {
      const none = new Promise<null>((resolve) => {
        lose = () => resolve(null);
      });

      real.contracts.withContracts = () => none;
    }

    const held = world.storage.hold('readText', isContractsPath);
    const mark = world.storage.log.length;
    const hook = renderHook(
      () =>
        useSessionCommands({
          session: real,
          isBusy: false,
          report: session.report,
          canvas: { screenToSheet: (point) => point },
          sheetRef: { current: null },
          measureCorner: () => (corner) => corner,
        }),
      {
        wrapper: ({ children }) => <EditorProvider store={real.store}>{children}</EditorProvider>,
      },
    );
    const reverse = () =>
      act(async () => {
        void hook.result.current.reverseEdge('e1');
      });
    const release = () =>
      act(async () => {
        held.release();
        lose();
        await nextTask();
        await nextTask();
      });
    const reads = () =>
      world.storage.log
        .slice(mark)
        .filter((call) => call.op === 'readText' && call.path === world.contractsPath).length;
    const openId = () => session.getSnapshot().session?.schemaId;
    const notice = () => session.getSnapshot().notice;

    return {
      ...world,
      beta,
      session,
      real,
      hook,
      reverse,
      release,
      reads,
      openId,
      notice,
      onLeave,
    };
  }

  const ways = {
    'to the projects': {
      go: (rig: Awaited<ReturnType<typeof waiting>>) => rig.session.leave(),
      taken: (rig: Awaited<ReturnType<typeof waiting>>) => rig.onLeave.mock.calls.length === 1,
    },
    'to another schema': {
      go: (rig: Awaited<ReturnType<typeof waiting>>) => rig.session.select(rig.beta),
      taken: (rig: Awaited<ReturnType<typeof waiting>>) => rig.openId() === rig.beta,
    },
    'to a new schema': {
      go: (rig: Awaited<ReturnType<typeof waiting>>) => {
        void rig.session.create('Gamma');
      },
      taken: (rig: Awaited<ReturnType<typeof waiting>>) =>
        rig.openId() !== rig.schemaId && rig.openId() !== rig.beta,
    },
  };

  it.each(Object.keys(ways) as (keyof typeof ways)[])(
    '%s: not taken until the read ends, then taken with both parts reversed on disk',
    async (name) => {
      const rig = await waiting();

      await rig.reverse();
      expect(rig.session.unsavedWork.hasUnsavedChanges()).toBe(true);

      await act(async () => {
        ways[name].go(rig);
        await nextTask();
      });

      expect(ways[name].taken(rig)).toBe(false);
      expect(rig.session.getSnapshot().leaveQuestion).toBeNull();
      await rig.release();
      expect(ways[name].taken(rig)).toBe(true);
      expect(rig.reads()).toBe(1);
      const schema = unwrap(
        await loadSchema(rig.storage, rig.session.getSnapshot().project, rig.schemaId),
      );

      expect(schema.edges[0]!.from.node).toBe('b');
      expect(await rig.storage.readText(rig.contractsPath)).toContain('"to": "A"');
    },
  );

  it.each(Object.keys(ways) as (keyof typeof ways)[])(
    '%s: a refused reversal stops it and the reason stays; the next one goes',
    async (name) => {
      const rig = await waiting({ contracts: '{' });

      await rig.reverse();
      await act(async () => ways[name].go(rig));
      await rig.release();
      expect(ways[name].taken(rig)).toBe(false);
      expect(rig.openId()).toBe(rig.schemaId);
      expect(rig.notice()).toMatchObject({ kind: 'reverseBlocked' });
      expect(rig.session.unsavedWork.operationError()).toBeInstanceOf(Error);
      expect(rig.session.unsavedWork.hasUnsavedChanges()).toBe(false);

      await act(async () => {
        ways[name].go(rig);
        await nextTask();
      });

      expect(ways[name].taken(rig)).toBe(true);
    },
  );

  it('autosave off: one question, only after the read', async () => {
    const rig = await waiting({ autosave: false });

    rig.real.store.getState().dispatch({ type: 'updateNode', id: 'a', patch: { name: 'Z' } });
    await rig.reverse();
    await act(async () => rig.session.leave());
    expect(rig.session.getSnapshot().leaveQuestion).toBeNull();
    await rig.release();
    expect(rig.session.getSnapshot().leaveQuestion).not.toBeNull();
    expect(ends(rig.real.store, 'e1')).toBe('b>a');
  });

  it('nothing waits: the question opens in the same call', async () => {
    const rig = await waiting({ autosave: false });

    rig.real.store.getState().dispatch({ type: 'updateNode', id: 'a', patch: { name: 'Z' } });

    act(() => {
      rig.session.leave();
      expect(rig.session.getSnapshot().leaveQuestion).not.toBeNull();
    });
  });

  it('the window waits in flush, and a refusal no sheet could tell is told', async () => {
    const rig = await waiting({ hasNoChunk: true });

    await rig.reverse();
    rig.hook.unmount();
    let isFlushed = false;

    void rig.session.unsavedWork.flush().then(() => {
      isFlushed = true;
    });

    await act(nextTask);
    expect(isFlushed).toBe(false);
    await rig.release();
    expect(isFlushed).toBe(true);
    expect(rig.notice()).toMatchObject({ kind: 'rejected' });
  });

  it.each([
    [true, 'rejected'],
    [false, undefined],
  ])('no sheet, a way out chosen: %s; the bar is %s', async (isLeaving, kind) => {
    const rig = await waiting({ hasNoChunk: true });

    await rig.reverse();
    rig.hook.unmount();

    if (isLeaving) {
      await act(async () => rig.session.select(rig.beta));
    }

    await rig.release();
    expect(rig.openId()).toBe(rig.schemaId);
    expect(rig.notice()?.kind).toBe(kind);
  });

  it('an edge that is gone is no refusal: the way out goes, its bar is not shown over the other schema', async () => {
    const rig = await waiting();

    await rig.reverse();
    rig.real.store.getState().dispatch({ type: 'removeEdges', ids: ['e1'] });
    await act(async () => rig.session.select(rig.beta));
    expect(rig.openId()).toBe(rig.schemaId);
    await rig.release();
    expect(rig.openId()).toBe(rig.beta);
    expect(rig.notice()).toBeNull();
  });

  it.each(['refused first, chosen after', 'chosen first, refused after'])(
    'a way out postponed behind a rename: %s',
    async (order) => {
      const isChosenAfter = order === 'refused first, chosen after';
      const rig = await waiting({ contracts: '{' });

      await rig.reverse();
      const write = rig.storage.hold('writeText', (path) => !isContractsPath(path));
      let renamed: Promise<unknown> = Promise.resolve();

      await act(async () => {
        renamed = rig.session.rename(rig.schemaId, 'Renamed');
        await write.reached;
      });

      if (!isChosenAfter) {
        await act(async () => rig.session.select(rig.beta));
      }

      await rig.release();

      if (isChosenAfter) {
        await act(async () => rig.session.select(rig.beta));
      }

      await act(async () => {
        write.release();
        await renamed;
        await nextTask();
      });

      expect(rig.openId()).toBe(isChosenAfter ? rig.beta : rig.schemaId);
      expect(rig.notice()?.kind).toBe(isChosenAfter ? undefined : 'reverseBlocked');
    },
  );

  it('a rename that failed before the click still keeps the way out, as before', async () => {
    const rig = await waiting();

    await rig.reverse();
    await rig.release();
    rig.storage.failOn('writeText', { match: (path) => !isContractsPath(path) });

    await act(async () => {
      document.dispatchEvent(new Event('pointerdown'));
      const renamed = rig.session.rename(rig.schemaId, 'Renamed');

      await nextTask();
      rig.session.select(rig.beta);
      document.dispatchEvent(new Event('pointerup'));
      await renamed;
      await nextTask();
    });

    expect(rig.openId()).toBe(rig.schemaId);
    expect(rig.notice()).toMatchObject({ kind: 'rename' });
  });

  it('the delete of the open schema does not wait, and nothing is told or waited for after it', async () => {
    const rig = await waiting();

    await rig.reverse();
    let isFlushed = false;

    void rig.session.unsavedWork.flush().then(() => {
      isFlushed = true;
    });

    await act(async () => {
      await rig.session.remove(rig.schemaId);
    });

    // The screen takes the old sheet down with its session
    rig.hook.unmount();
    await act(nextTask);
    expect(rig.openId()).toBe(rig.beta);
    expect(isFlushed).toBe(true);
    await rig.release();
    expect(rig.notice()).toBeNull();
    expect(rig.session.unsavedWork.operationError()).toBeNull();
  });

  it.each(['while the delete is written', 'while the neighbour is read'])(
    'a deleted schema whose read ends %s: not written afterwards, no bar over the neighbour',
    async (when) => {
      const rig = await waiting();

      await rig.reverse();
      const alpha = rig.project.manifest.schemas.find((entry) => entry.id === rig.schemaId)!.file;
      const record = rig.storage.hold('writeText', (path) => path.endsWith('project.json'));
      const next = rig.storage.hold(
        'readText',
        (path) => !isContractsPath(path) && /beta/i.test(path),
      );
      let removed: Promise<unknown> = Promise.resolve();

      await act(async () => {
        removed = rig.session.remove(rig.schemaId);
        await record.reached;
      });

      // Read before the files are removed it reverses, after that it finds no file and refuses
      if (when === 'while the delete is written') {
        await rig.release();
      }

      await act(async () => {
        record.release();
        await next.reached;
      });

      const mark = rig.storage.log.length;

      if (when === 'while the neighbour is read') {
        await rig.release();
      }

      await act(async () => {
        await rig.real.persistence.save();
        next.release();
        await removed;
      });

      const written = rig.storage.log
        .slice(mark)
        .filter((call) => call.op === 'writeText')
        .map((call) => call.path);

      expect(written.filter((path) => path === rig.contractsPath || path.endsWith(alpha))).toEqual(
        [],
      );
      expect(rig.openId()).toBe(rig.beta);
      expect(rig.notice()).toBeNull();
    },
  );

  it('after dispose the window does not wait for the read, and a waiting way out is dropped', async () => {
    const rig = await waiting();

    await rig.reverse();
    await act(async () => rig.session.leave());
    rig.session.dispose();
    let isFlushed = false;

    void rig.session.unsavedWork.flush().then(() => {
      isFlushed = true;
    });

    await act(nextTask);
    expect(isFlushed).toBe(true);
    await rig.release();
    expect(rig.onLeave).not.toHaveBeenCalled();
    expect(rig.notice()).toBeNull();
  });
});
