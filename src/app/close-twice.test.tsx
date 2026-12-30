import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { sampleSchema } from '@/canvas/fixtures';
import { stubSheetDom } from '@/canvas/fixtures-dom';
import type { CloseRequest } from '@/common/types/app/platform';
import type { CanvasProps } from '@/common/types/canvas/canvas';
import type { UnsavedWork } from '@/common/types/features/app-context/app-context';
import { drain } from '@/features/app-context/test-support';
import { initI18n } from '@/i18n';
import { blankSchema } from '@/model/fixtures';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { contractsFileOf, createProject, createSchema, saveSchema } from '@/storage/projects';
import { serializeContracts } from '@/storage/serialization';
import { DEFAULT_SETTINGS, saveSettings } from '@/storage/settings';
import { unwrap } from '@/storage/testing/results';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { App } from './App';
import { createCloseGuard } from './close-guard';
import { loadPlatform } from './platform';

// SSD-330, SSD-331: the window was decided to close, its command (`destroy`) is sent and not refused, and the window
// is asked to close again. Three levels: the real platform alone; the platform with the real guard around a hand-made
// work; the whole app. Only the Tauri window is replaced, by a copy of what `Window.onCloseRequested` does: the
// handler, then `destroy()` unless it prevented, with no catch. The test answers every command by hand.

type CloseEvent = { preventDefault(): void; isPreventDefault(): boolean };
interface Command {
  accept(): void;
  refuse(error?: unknown): void;
}

const tauri = vi.hoisted(() => ({
  listeners: new Set<(event: CloseEvent) => Promise<void>>(),
  destroy: vi.fn<() => Promise<void>>(),
  storage: null as unknown,
}));

vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    onCloseRequested: async (handler: (event: CloseEvent) => Promise<void>) => {
      const listener = async (event: CloseEvent) => {
        await handler(event);

        if (!event.isPreventDefault()) {
          await tauri.destroy();
        }
      };

      tauri.listeners.add(listener);

      return () => tauri.listeners.delete(listener);
    },
    destroy: () => tauri.destroy(),
  }),
}));
vi.mock('@tauri-apps/api/path', () => ({
  appConfigDir: async () => '/config/app',
  documentDir: async () => '/docs',
}));
vi.mock('@/storage/adapters/tauri', () => ({ createTauriStorage: () => tauri.storage }));

// The sheet fails on demand: the error screen of the app is one of the ways out of a frozen screen.
const sheet = { crash: false };

vi.mock('@/canvas', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/canvas')>();

  return {
    ...original,
    Canvas: (props: CanvasProps) => {
      if (sheet.crash) {
        throw new Error('sheet crashed');
      }

      return <original.Canvas {...props} />;
    },
  };
});

let storage: ScriptedStorage;
let commands: Command[] = [];

beforeAll(() => {
  void initI18n('en');
  stubSheetDom();
  Object.assign(window, { __TAURI_INTERNALS__: {} });
});
afterAll(() => {
  vi.unstubAllGlobals();
  delete (window as unknown as Record<string, unknown>)['__TAURI_INTERNALS__'];
});
beforeEach(() => {
  storage = new ScriptedStorage(new MemoryStorage());
  tauri.storage = storage;
  tauri.listeners.clear();
  commands = [];
  sheet.crash = false;
  tauri.destroy.mockReset();
  tauri.destroy.mockImplementation(
    () =>
      new Promise<void>((resolve, reject) => {
        commands.push({
          accept: () => resolve(),
          refuse: (error = new Error('destroy refused')) => reject(error),
        });
      }),
  );
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** The window asks to close: every listener hears it. Never awaited inside `act` while a command has no answer. */
function ask() {
  let prevented = 0;
  const event: CloseEvent = {
    preventDefault: () => {
      prevented += 1;
    },
    isPreventDefault: () => prevented > 0,
  };

  expect(tauri.listeners.size).toBeGreaterThan(0);
  const done = Promise.all([...tauri.listeners].map((listener) => listener(event)));

  return { done, prevented: () => prevented };
}

/** Everything that is ready to run has run. */
function quiet() {
  return new Promise<void>((resolve) => setTimeout(resolve, 0));
}

/** A small seeded generator: a failing run is named by its seed. */
function random(seed: number) {
  let state = seed + 1;

  return (below: number) => {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0;

    return Math.floor((state / 2 ** 32) * below);
  };
}

describe('the platform counts the commands to close the window', () => {
  type Handler = (request: CloseRequest) => Promise<void>;

  /** The platform with a handler that lets every request through. */
  async function subscribed(handler: Handler = async () => {}) {
    const platform = await loadPlatform();
    const asked = vi.fn(handler);
    const failed = vi.fn<(error: unknown) => void>();
    const off = await platform.onCloseRequested!(asked, failed);
    const request = async () => {
      const made = ask();

      made.done.catch(() => {});
      await quiet();

      return made;
    };

    return { platform, asked, failed, off, request };
  }

  it.each([
    { was: 'command 1 is in flight', before: 1, prepare: () => {} },
    {
      was: 'command 1 refused, command 2 in flight',
      before: 2,
      prepare: () => commands[0]!.refuse(),
    },
    {
      was: 'command 1 accepted, the window is still there',
      before: 1,
      prepare: () => commands[0]!.accept(),
    },
  ])('S-2: $was: a new request sends exactly one more', async ({ before, prepare }) => {
    const { asked, failed, request } = await subscribed();

    for (let i = 0; i < before; i += 1) {
      await request();
    }

    prepare();
    await quiet();
    expect(commands).toHaveLength(before);

    const next = await request();

    expect(commands).toHaveLength(before + 1);
    expect(next.prevented()).toBe(1);
    expect(asked).toHaveBeenCalledTimes(before + 1);
    expect(failed).not.toHaveBeenCalled();
  });

  it('S-4: a refusal after an accepted command is not reported', async () => {
    const { failed, request } = await subscribed();

    await request();
    await request();
    commands[0]!.accept();
    await quiet();
    commands[1]!.refuse();
    await quiet();
    expect(failed).not.toHaveBeenCalled();
  });

  it.each([{ order: [1] }, { order: [1, 2] }, { order: [2, 1] }, { order: [2, 3, 1] }])(
    'S-5: refused in the order $order: reported once, with the last one',
    async ({ order }) => {
      const { failed, request } = await subscribed();

      for (let i = 0; i < order.length; i += 1) {
        await request();
      }

      for (const number of order) {
        expect(failed).not.toHaveBeenCalled();
        commands[number - 1]!.refuse(`refusal ${number}`);
        await quiet();
      }

      expect(failed.mock.calls).toEqual([[`refusal ${order.at(-1)}`]]);
    },
  );

  it.each([
    { kind: 'an Error', refuse: () => commands[0]!.refuse(new Error('no')) },
    { kind: 'a string, as the Tauri channel refuses', refuse: () => commands[0]!.refuse('no') },
    { kind: 'an exception of the call itself', refuse: null },
  ])('S-7: a command refused with $kind leaves nothing counted', async ({ refuse }) => {
    const { asked, failed, request } = await subscribed();

    if (refuse === null) {
      tauri.destroy.mockImplementationOnce(() => {
        throw new Error('thrown');
      });
    }

    await request();
    refuse?.();
    await quiet();
    expect(failed).toHaveBeenCalledTimes(1);

    await request();
    expect(asked).toHaveBeenCalledTimes(2);
    commands.at(-1)!.refuse();
    await quiet();
    expect(failed).toHaveBeenCalledTimes(2);
  });

  it('S-9: a report that throws leaves nothing counted', async () => {
    const { asked, failed, request } = await subscribed();

    failed.mockImplementationOnce(() => {
      throw new Error('the report failed');
    });
    await request();
    commands[0]!.refuse();
    await quiet();
    expect(failed).toHaveBeenCalledTimes(1);

    await request();
    expect(asked).toHaveBeenCalledTimes(2);
    commands[1]!.refuse();
    await quiet();
    expect(failed).toHaveBeenCalledTimes(2);
  });

  it('S-12: a command without an answer is not reported, however long it takes', async () => {
    const { failed, request } = await subscribed();

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    const made = request();

    await vi.advanceTimersByTimeAsync(600_000);
    await made;
    expect(commands).toHaveLength(1);
    expect(failed).not.toHaveBeenCalled();
  });

  it('S-11: the command of a removed subscription counts for the next one', async () => {
    const first = await subscribed();

    await first.request();
    first.off();
    const later = vi.fn();

    await first.platform.onCloseRequested!(async () => {}, later);
    await first.request();
    expect(commands).toHaveLength(2);

    commands[1]!.refuse();
    await quiet();
    expect(later).not.toHaveBeenCalled();
    expect(first.failed).not.toHaveBeenCalled();
    // the first command still answers to its own subscription
    commands[0]!.refuse();
    await quiet();
    expect(first.failed).toHaveBeenCalledTimes(1);
  });
});

describe('the platform with the real guard', () => {
  /** A screen by hand: it takes an edit unless it is frozen, and "Don't save" is remembered by the holds. */
  function makeWork() {
    const seen = { dirty: false, frozen: false, held: 0, drafts: [] as string[] };
    const work: UnsavedWork = {
      hasUnsavedChanges: () => seen.dirty,
      lastError: () => null,
      flush: async () => {},
      save: async () => {
        seen.dirty = false;
      },
      freeze: () => {
        seen.frozen = true;
      },
      unfreeze: () => {
        seen.frozen = false;
      },
      holdDrafts: () => {
        seen.drafts.push('hold');
      },
      releaseDrafts: () => {
        seen.drafts.push('release');
      },
      holdWrites: () => {
        seen.held += 1;

        return {
          done: null,
          release: () => {
            seen.held -= 1;
          },
        };
      },
    };
    const edit = () => {
      if (!seen.frozen) {
        seen.dirty = true;
      }
    };

    return { work, seen, edit };
  }

  type Rig = ReturnType<typeof makeWork>;

  async function guarded() {
    const open: { current: Rig | null } = { current: null };
    const guard = createCloseGuard({
      getWork: () => open.current?.work ?? null,
      isAutosaveOn: () => false,
    });
    const failed = vi.fn(guard.onCloseFailed);
    const platform = await loadPlatform();

    await platform.onCloseRequested!(guard.onCloseRequest, failed);

    return { open, guard, failed };
  }

  it('S-6: a draft is held once and let go once, by the last refusal', async () => {
    const { open, guard } = await guarded();
    const rig = (open.current = makeWork());

    rig.edit();
    ask();
    await quiet();
    guard.answer('discard');
    await quiet();
    ask();
    await quiet();
    expect(commands).toHaveLength(2);

    commands[0]!.refuse();
    await quiet();
    expect(rig.seen).toMatchObject({ drafts: ['hold'], held: 1, frozen: true });

    commands[1]!.refuse();
    await quiet();
    expect(rig.seen).toMatchObject({ drafts: ['hold', 'release'], held: 0, frozen: false });
  });

  it('between the decision and its command, at any microtask, a request neither asks nor loses the freeze', async () => {
    const met = new Set<number>();

    for (let after = 0; after < 16; after += 1) {
      const at = `${after} microtasks after the answer`;

      commands = [];
      tauri.listeners.clear();
      const { open, guard, failed } = await guarded();
      const rig = (open.current = makeWork());

      rig.edit();
      ask();
      await quiet();
      guard.answer('discard');

      for (let i = 0; i < after; i += 1) {
        await Promise.resolve();
      }

      const second = ask();

      await quiet();

      expect(guard.getState().open, at).toBe(false);
      expect(second.prevented(), at).toBe(1);
      expect(rig.seen, at).toMatchObject({ frozen: true, held: 1 });
      expect(failed, at).not.toHaveBeenCalled();
      met.add(commands.length);

      for (const command of commands) {
        command.refuse();
      }

      await quiet();
      expect(failed, at).toHaveBeenCalledTimes(1);
      expect(rig.seen, at).toMatchObject({ frozen: false, held: 0 });
    }

    // before the decision is over the request is dropped, after it it is a command of its own; nothing else
    expect([...met]).toEqual([1, 2]);
  });

  it('any sequence of requests, answers, refusals and changes of the screen follows the rule', async () => {
    const met = { again: 0, asked: 0, partial: 0, reported: 0, afterAccepted: 0, newScreen: 0 };

    for (let seed = 0; seed < 150; seed += 1) {
      const pick = random(seed);

      commands = [];
      tauri.listeners.clear();
      const { open, guard, failed } = await guarded();
      // The rule as FR-1 ... FR-4 say it, with no look at how the code counts.
      const model = {
        question: false,
        sent: 0,
        reports: 0,
        /** The commands not refused: in flight or accepted. */
        alive: new Set<number>(),
        waiting: [] as number[],
      };
      const screens: { rig: Rig; dirty: boolean; frozen: boolean; held: boolean }[] = [];
      let current: (typeof screens)[number] | null = null;
      const send = () => {
        if (current !== null) {
          current.frozen = true;
        }

        model.alive.add(model.sent);
        model.waiting.push(model.sent);
        model.sent += 1;
      };

      const trail: string[] = [];

      for (let step = 0; step < 40; step += 1) {
        const action = pick(10);

        if (action < 3) {
          trail.push('request');

          if (!model.question) {
            if (current?.frozen) {
              met.again += 1;
            }

            if (current === null || current.frozen || !current.dirty) {
              send();
            } else {
              model.question = true;
              met.asked += 1;

              if (model.alive.size > 0) {
                met.newScreen += 1;
              }
            }
          }

          ask();
        } else if (action < 5 && model.question) {
          const answer = (['save', 'discard', 'cancel'] as const)[pick(3)]!;

          trail.push(answer);
          model.question = false;

          if (answer === 'save') {
            current!.dirty = false;
          }

          if (answer === 'discard') {
            current!.held = true;
          }

          if (answer !== 'cancel') {
            send();
          }

          guard.answer(answer);
        } else if (action < 7 && model.waiting.length > 0) {
          const [index] = model.waiting.splice(pick(model.waiting.length), 1);

          if (pick(6) === 0) {
            trail.push(`accept ${index}`);
            commands[index!]!.accept();
          } else {
            trail.push(`refuse ${index}`);
            model.alive.delete(index!);

            if (model.alive.size > 0) {
              met.partial += 1;

              if (model.waiting.length === 0) {
                met.afterAccepted += 1;
              }
            } else {
              model.reports += 1;
              met.reported += 1;

              for (const one of screens) {
                Object.assign(one, { frozen: false, held: false });
              }
            }

            commands[index!]!.refuse();
          }
        } else if (action === 7 && !model.question) {
          // the person leaves the screen or opens one; the old one is kept to see that it is let go too
          current =
            current === null ? { rig: makeWork(), dirty: false, frozen: false, held: false } : null;
          trail.push(current === null ? 'leave' : 'open');

          if (current !== null) {
            screens.push(current);
          }

          open.current = current?.rig ?? null;
        } else if (current !== null) {
          trail.push('edit');

          if (!current.frozen) {
            current.dirty = true;
          }

          current.rig.edit();
        }

        await drain();
        expect(
          {
            question: guard.getState().open,
            sent: commands.length,
            reports: failed.mock.calls.length,
            screens: screens.map(({ rig: { seen } }) => [seen.dirty, seen.frozen, seen.held]),
          },
          `seed ${seed}: ${trail.join(', ')}`,
        ).toEqual({
          question: model.question,
          sent: model.sent,
          reports: model.reports,
          screens: screens.map((one) => [one.dirty, one.frozen, one.held ? 1 : 0]),
        });
      }
    }

    // the sequences met every case the rule is about
    for (const [name, times] of Object.entries(met)) {
      expect(times, name).toBeGreaterThan(5);
    }
  });
});

describe('the whole app, autosave off', () => {
  type Point = { x: number; y: number };
  const BENDS: Point[] = [
    { x: 192, y: 72 },
    { x: 216, y: 72 },
  ];
  /** Places on the 12 grid of the sheet: a bend dropped there stays there. */
  const pointA = { x: 132, y: 72 };
  const pointB = { x: 204, y: 36 };
  const pointC = { x: 168, y: 84 };

  async function addProject(root: string, name: string, schemas: string[]) {
    let project = unwrap(await createProject(storage, { root, name }));

    for (const title of schemas) {
      const made = unwrap(await createSchema({ adapter: storage, project }, title));
      const schema = { ...sampleSchema(), id: made.schema.id, name: title };

      schema.layout.edges['e_1'] = { waypoints: BENDS.map((point) => ({ ...point })) };
      project = unwrap(await saveSchema({ adapter: storage, project: made.project }, schema));
    }

    const bends = async (index = 0): Promise<Point[]> => {
      const text = await storage.readText(
        storage.join(project.dir, project.manifest.schemas[index]!.file),
      );

      return JSON.parse(text).layout.edges.e_1.waypoints;
    };

    return { project, bends };
  }

  async function configure() {
    const platform = await loadPlatform();

    await storage.mkdir('/config/app');
    await saveSettings(storage, platform.settingsPath, { ...DEFAULT_SETTINGS, autosave: false });

    return platform.defaultProjectsRoot;
  }

  async function start(strict = false) {
    render(strict ? <StrictMode children={<App />} /> : <App />);
    await screen.findAllByTestId('project-row');
    await vi.waitFor(() => expect(tauri.listeners.size).toBe(1));
  }

  const openProject = async (name: string) => {
    const rows = await screen.findAllByTestId('project-row');

    await userEvent.click(rows.find((row) => row.textContent?.includes(name))!);
    await screen.findByTestId('canvas-edge');
  };

  const back = () => userEvent.click(screen.getByRole('button', { name: /Back to projects/ }));
  /** The screen is drawn with everything that is ready. */
  const settled = () => act(quiet);
  const sent = async (count: number) => {
    await vi.waitFor(() => expect(commands).toHaveLength(count));
    await settled();
    expect(commands).toHaveLength(count);
  };

  const question = () => screen.queryByTestId('close-guard-dialog');
  const answer = async (id: 'save' | 'discard' | 'cancel') => {
    await screen.findByTestId('close-guard-dialog');
    await userEvent.click(screen.getByTestId(`close-guard-${id}`));
    await settled();
  };

  const handle = () => screen.getAllByTestId('canvas-waypoint')[0] as unknown as SVGGElement;
  const bend = (): Point => {
    const found = /translate\((-?[\d.]+) (-?[\d.]+)\)/.exec(
      handle().getAttribute('transform') ?? '',
    );

    return { x: Number(found?.[1]), y: Number(found?.[2]) };
  };

  const client = (point: Point) => {
    const [x = 0, y = 0, zoom = 1] = (
      document.querySelector('[data-canvas-viewport]')?.getAttribute('data-canvas-viewport') ?? ''
    )
      .split(',')
      .map(Number);

    return { clientX: point.x * zoom + x, clientY: point.y * zoom + y };
  };

  /** One whole drag of the first bend; says where the bend is after it. */
  const dragBend = async (to: Point) => {
    if (screen.queryAllByTestId('canvas-waypoint').length === 0) {
      fireEvent.click(screen.getByTestId('canvas-edge'));
    }

    const pointer = { pointerId: 1, button: 0 };

    fireEvent.pointerDown(handle(), { ...pointer, buttons: 1, ...client(bend()) });
    fireEvent.pointerMove(handle(), { pointerId: 1, buttons: 1, ...client({ x: 90, y: 110 }) });
    fireEvent.pointerMove(handle(), { pointerId: 1, buttons: 1, ...client(to) });
    fireEvent.pointerUp(handle(), { ...pointer, buttons: 0, ...client(to) });
    await settled();

    return bend();
  };

  it.each(['the list of projects', 'another project, left since'])(
    'S-13: command 1 was sent from %s and hangs: the work begun after it is asked about',
    async (from) => {
      const root = await configure();
      const { bends } = await addProject(root, 'Alpha', ['Main']);

      await addProject(root, 'Beta', ['Main']);
      await start();

      if (from !== 'the list of projects') {
        await openProject('Beta');
      }

      ask();
      await sent(1);

      if (from !== 'the list of projects') {
        expect(await dragBend(pointA)).toEqual(BENDS[0]);
        await back();
      }

      await openProject('Alpha');
      expect(await dragBend(pointA)).toEqual(pointA);

      ask();
      await screen.findByTestId('close-guard-dialog');
      expect(commands).toHaveLength(1);
      expect(await bends()).toEqual(BENDS);

      await answer('save');
      await sent(2);
      expect(await bends()).toEqual([pointA, BENDS[1]]);
    },
  );

  it('the same project closed and opened again is new work: it takes edits and is asked about', async () => {
    const { bends } = await addProject(await configure(), 'Alpha', ['Main']);

    await start();
    await openProject('Alpha');
    await dragBend(pointA);
    ask();
    await answer('discard');
    await sent(1);
    expect(await dragBend(pointB)).toEqual(pointA);
    await back();
    await userEvent.click(await screen.findByTestId('leave-discard'));
    await openProject('Alpha');
    expect(await dragBend(pointC)).toEqual(pointC);

    ask();
    await screen.findByTestId('close-guard-dialog');
    expect(commands).toHaveLength(1);

    // the refusal of the first command changes nothing under the open question
    commands[0]!.refuse();
    await settled();
    expect(question()).toBeTruthy();
    await answer('save');
    await sent(2);
    expect(await bends()).toEqual([pointC, BENDS[1]]);
  });

  it('every command refused after the screen was left: nothing of it comes back, the next screen is whole', async () => {
    const root = await configure();
    const alpha = await addProject(root, 'Alpha', ['Main']);
    const beta = await addProject(root, 'Beta', ['Main']);

    await start();
    await openProject('Alpha');
    await dragBend(pointA);
    ask();
    await answer('discard');
    await sent(1);
    ask();
    await sent(2);
    await back();
    await userEvent.click(await screen.findByTestId('leave-discard'));
    await openProject('Beta');
    expect(await dragBend(pointB)).toEqual(pointB);

    for (const command of commands) {
      command.refuse();
    }

    await settled();

    expect(bend()).toEqual(pointB);
    expect(await dragBend(pointC)).toEqual(pointC);
    expect(await alpha.bends()).toEqual(BENDS);
    ask();
    await answer('save');
    await sent(3);
    expect(await alpha.bends()).toEqual(BENDS);
    expect(await beta.bends()).toEqual([pointC, BENDS[1]]);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('another schema of the same screen, opened after the decision, takes no edit until the last refusal', async () => {
    const { bends } = await addProject(await configure(), 'Alpha', ['Main', 'Extra']);

    await start();
    await openProject('Alpha');
    ask();
    await sent(1);
    fireEvent.click(screen.getAllByTestId('schema-item')[1]!.querySelector('button')!);
    await vi.waitFor(() =>
      expect(screen.getByTestId('title-block').textContent).toContain('Extra'),
    );
    await settled();
    expect(await dragBend(pointA)).toEqual(BENDS[0]);

    ask();
    await settled();
    expect(question()).toBeNull();
    await sent(2);

    commands[0]!.refuse();
    await settled();
    expect(await dragBend(pointB)).toEqual(BENDS[0]);
    commands[1]!.refuse();
    await settled();
    expect(await dragBend(pointC)).toEqual(pointC);
    ask();
    await answer('save');
    await sent(3);
    expect(await bends(1)).toEqual([pointC, BENDS[1]]);
    expect(await bends(0)).toEqual(BENDS);
  });

  it('the question about leaving is open: a request to close asks its own instead, and only once', async () => {
    const { bends } = await addProject(await configure(), 'Alpha', ['Main']);

    await start();
    await openProject('Alpha');
    await dragBend(pointA);
    await back();
    await screen.findByTestId('leave-dialog-text');

    ask();
    await screen.findByTestId('close-guard-dialog');
    await vi.waitFor(() => expect(screen.queryByTestId('leave-dialog-text')).toBeNull());
    await answer('discard');
    await sent(1);

    // the frozen screen is left through its own question, and that one does not stop the window
    await back();
    await screen.findByTestId('leave-dialog-text');
    ask();
    await settled();
    expect(question()).toBeNull();
    await sent(2);
    expect(await bends()).toEqual(BENDS);
  });

  it('the screen failed after the decision: "Try again" opens new work, and it is asked about', async () => {
    const { bends } = await addProject(await configure(), 'Alpha', ['Main', 'Extra']);

    await start();
    await openProject('Alpha');
    ask();
    await sent(1);
    sheet.crash = true;
    fireEvent.click(screen.getAllByTestId('schema-item')[1]!.querySelector('button')!);
    await screen.findByText('Try again');

    // nothing is open: no question, one more command
    ask();
    await sent(2);
    expect(question()).toBeNull();

    sheet.crash = false;
    await userEvent.click(screen.getByText('Try again'));
    await screen.findByTestId('canvas-edge');
    expect(await dragBend(pointA)).toEqual(pointA);
    ask();
    await answer('save');
    await sent(3);
    expect(await bends()).toEqual([pointA, BENDS[1]]);
  });

  it('StrictMode: one request, one command; the refusal gives the edits back', async () => {
    await addProject(await configure(), 'Alpha', ['Main']);
    await start(true);
    await openProject('Alpha');
    ask();
    await sent(1);
    ask();
    await sent(2);
    commands[0]!.refuse();
    await settled();
    expect(await dragBend(pointA)).toEqual(BENDS[0]);
    commands[1]!.refuse();
    await settled();
    expect(await dragBend(pointB)).toEqual(pointB);
  });

  it('any sequence on the real screens: two projects, one window', async () => {
    const root = await configure();
    const projects = {
      Alpha: { ...(await addProject(root, 'Alpha', ['Main'])), saved: BENDS[0]! },
      Beta: { ...(await addProject(root, 'Beta', ['Main'])), saved: BENDS[0]! },
    };

    await start();
    const pick = random(330);
    const model = { question: false, sent: 0, alive: new Set<number>(), waiting: [] as number[] };
    let current: {
      project: keyof typeof projects;
      bend: Point;
      dirty: boolean;
      frozen: boolean;
    } | null = null;
    const send = () => {
      if (current !== null) {
        current.frozen = true;
      }

      model.alive.add(model.sent);
      model.waiting.push(model.sent);
      model.sent += 1;
    };

    const met = { again: 0, askedWithCommands: 0, refusedEdits: 0, takenAfterRefusal: 0 };
    const trail: string[] = [];

    for (let step = 0; step < 70; step += 1) {
      const action = pick(10);

      if (model.question) {
        if (action < 2) {
          trail.push('request');
          ask();
        } else {
          const given = (['save', 'discard', 'cancel'] as const)[pick(3)]!;

          trail.push(given);
          model.question = false;

          if (given === 'save') {
            projects[current!.project].saved = current!.bend;
            current!.dirty = false;
          }

          if (given !== 'cancel') {
            send();
          }

          await answer(given);
        }
      } else if (action < 2) {
        trail.push('request');

        if (current?.frozen) {
          met.again += 1;
        }

        if (current === null || current.frozen || !current.dirty) {
          send();
        } else {
          model.question = true;

          if (model.alive.size > 0) {
            met.askedWithCommands += 1;
          }
        }

        ask();
      } else if (action < 3 && model.waiting.length > 0) {
        const [index] = model.waiting.splice(pick(model.waiting.length), 1);

        trail.push(`refuse ${index}`);
        model.alive.delete(index!);

        if (model.alive.size === 0 && current !== null) {
          current.frozen = false;
        }

        commands[index!]!.refuse();
      } else if (current === null) {
        const project = (['Alpha', 'Beta'] as const)[pick(2)]!;

        trail.push(`open ${project}`);
        await openProject(project);
        current = { project, bend: projects[project].saved, dirty: false, frozen: false };
      } else if (action < 5) {
        trail.push('leave');
        await back();

        if (current.dirty) {
          await userEvent.click(await screen.findByTestId('leave-discard'));
        }

        await screen.findAllByTestId('project-row');
        current = null;
      } else {
        const to = [pointA, pointB, pointC].filter(({ x }) => x !== current!.bend.x)[pick(2)]!;

        trail.push(`edit ${to.x}`);
        await dragBend(to);

        if (current.frozen) {
          met.refusedEdits += 1;
        } else {
          if (model.sent > 0) {
            met.takenAfterRefusal += 1;
          }

          Object.assign(current, { bend: to, dirty: true });
        }
      }

      await settled();
      const at = `step ${step}: ${trail.join(', ')}`;

      expect(question() !== null, at).toBe(model.question);
      expect(commands.length, at).toBe(model.sent);

      if (current !== null) {
        if (screen.queryAllByTestId('canvas-waypoint').length === 0) {
          fireEvent.click(screen.getByTestId('canvas-edge'));
        }

        expect(bend(), at).toEqual(current.bend);
      }

      for (const { bends, saved } of Object.values(projects)) {
        expect((await bends())[0], at).toEqual(saved);
      }
    }

    for (const [name, times] of Object.entries(met)) {
      expect(times, name).toBeGreaterThan(0);
    }
  }, 30_000);

  it('the text of a contract typed on the frozen screen does not reach the document or the disk', async () => {
    const root = await configure();
    let project = unwrap(await createProject(storage, { root, name: 'Alpha' }));
    const added = unwrap(await createSchema({ adapter: storage, project }, 'Main'));
    const schema = blankSchema({
      id: added.schema.id,
      name: 'Main',
      nodes: [
        { id: 'a', type: 'service', name: 'A' },
        { id: 'q', type: 'queue', name: 'Q' },
      ],
      edges: [
        { id: 'e2', type: 'async', from: { node: 'a' }, to: { node: 'q' }, contractCount: 1 },
      ],
      layout: {
        nodes: { a: { x: 0, y: 0 }, q: { x: 240, y: 0 } },
        edges: { e2: { waypoints: [] } },
      },
    });

    project = unwrap(await saveSchema({ adapter: storage, project: added.project }, schema));
    const file = storage.join(project.dir, contractsFileOf(project.manifest.schemas[0]!.file));
    const text = serializeContracts({
      formatVersion: 1,
      schemaId: added.schema.id,
      edges: {
        e2: [{ id: 'm1', form: 'async', name: 'Created', channel: 'orders', direction: 'forward' }],
      },
    } as never);

    await storage.writeText(file, text);
    await start();
    await openProject('Alpha');
    fireEvent.click(screen.getByTestId('canvas-edge'));
    await userEvent.click(await screen.findByTestId('contracts-entry'));
    const row = await screen.findByTestId('contract-row');

    await userEvent.click(row.querySelector<HTMLElement>('[data-row-key]')!);
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const name = () => screen.getByLabelText<HTMLInputElement>('Message name');
    const nameOnDisk = async () => JSON.parse(await storage.readText(file)).edges.e2[0].name;

    await userEvent.type(name(), 'X');
    ask();
    await answer('save');
    await sent(1);
    expect(await nameOnDisk()).toBe('CreatedX');

    // typed, left and saved: with no freeze all three would put it on the disk, as the last part of the test shows
    const typeAndSave = async (text: string) => {
      await userEvent.clear(name());
      await userEvent.type(name(), text);
      await userEvent.tab();
      await userEvent.keyboard('{Control>}s{/Control}');
      await settled();
      await settled();
    };

    await typeAndSave('Late');
    expect(await nameOnDisk()).toBe('CreatedX');
    ask();
    await settled();
    expect(question()).toBeNull();
    await sent(2);
    expect(await nameOnDisk()).toBe('CreatedX');

    commands[0]!.refuse();
    commands[1]!.refuse();
    await settled();
    await typeAndSave('After');
    expect(await nameOnDisk()).toBe('After');
  });
});
