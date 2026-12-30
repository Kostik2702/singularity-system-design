import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CloseRequest } from '@/common/types/app/platform';
import type { UnsavedWork } from '@/common/types/features/app-context/app-context';
import { drain } from '@/features/app-context/test-support';
import { nextTask } from '@/storage/testing/tasks';
import { createCloseGuard } from './close-guard';
import { loadPlatform } from './platform';
import {
  type Command,
  random,
  tauri,
  prepareTauri,
  dropTauri,
  resetTauri,
  unmountApp,
  ask,
} from './testing/tauri-window';

// See docs/code/testing.md, "src/app: a window asked to close twice".

vi.mock('@tauri-apps/api/window', async () =>
  (await import('./testing/tauri-window')).windowModule(),
);

vi.mock('@tauri-apps/api/path', async () => (await import('./testing/tauri-window')).pathModule);
vi.mock('@/storage/adapters/tauri', () => ({ createTauriStorage: () => tauri.storage }));

vi.mock('@/canvas', async (original) =>
  (await import('./testing/failing-canvas')).failingCanvas(await original()),
);

let commands: Command[] = [];

beforeAll(prepareTauri);

afterAll(dropTauri);

beforeEach(() => {
  commands = [];
});

beforeEach(() => {
  resetTauri((command) => commands.push(command));
});

afterEach(unmountApp);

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
      await nextTask();

      return made;
    };

    return { platform, asked, failed, off, request };
  }

  it.each(
    [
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
    ].map((entry) => [entry.was, entry] as const),
  )('%s: a new request sends exactly one more', async (_was, { before, prepare }) => {
    const { asked, failed, request } = await subscribed();

    for (let i = 0; i < before; i += 1) {
      await request();
    }

    prepare();
    await nextTask();
    expect(commands).toHaveLength(before);

    const next = await request();

    expect(commands).toHaveLength(before + 1);
    expect(next.prevented()).toBe(1);
    expect(asked).toHaveBeenCalledTimes(before + 1);
    expect(failed).not.toHaveBeenCalled();
  });

  it('a refusal after an accepted command is not reported', async () => {
    const { failed, request } = await subscribed();

    await request();
    await request();
    commands[0]!.accept();
    await nextTask();
    commands[1]!.refuse();
    await nextTask();
    expect(failed).not.toHaveBeenCalled();
  });

  it.each([{ order: [1] }, { order: [1, 2] }, { order: [2, 1] }, { order: [2, 3, 1] }])(
    'refused in the order $order: reported once, with the last one',
    async ({ order }) => {
      const { failed, request } = await subscribed();

      for (let i = 0; i < order.length; i += 1) {
        await request();
      }

      for (const number of order) {
        expect(failed).not.toHaveBeenCalled();
        commands[number - 1]!.refuse(`refusal ${number}`);
        await nextTask();
      }

      expect(failed.mock.calls).toEqual([[`refusal ${order.at(-1)}`]]);
    },
  );

  it.each([
    { kind: 'an Error', refuse: () => commands[0]!.refuse(new Error('no')) },
    { kind: 'a string, as the Tauri channel refuses', refuse: () => commands[0]!.refuse('no') },
    { kind: 'an exception of the call itself', refuse: null },
  ])('a command refused with $kind leaves nothing counted', async ({ refuse }) => {
    const { asked, failed, request } = await subscribed();

    if (refuse === null) {
      tauri.destroy.mockImplementationOnce(() => {
        throw new Error('thrown');
      });
    }

    await request();
    refuse?.();
    await nextTask();
    expect(failed).toHaveBeenCalledTimes(1);

    await request();
    expect(asked).toHaveBeenCalledTimes(2);
    commands.at(-1)!.refuse();
    await nextTask();
    expect(failed).toHaveBeenCalledTimes(2);
  });

  it('a report that throws leaves nothing counted', async () => {
    const { asked, failed, request } = await subscribed();

    failed.mockImplementationOnce(() => {
      throw new Error('the report failed');
    });

    await request();
    commands[0]!.refuse();
    await nextTask();
    expect(failed).toHaveBeenCalledTimes(1);

    await request();
    expect(asked).toHaveBeenCalledTimes(2);
    commands[1]!.refuse();
    await nextTask();
    expect(failed).toHaveBeenCalledTimes(2);
  });

  it('a command without an answer is not reported, however long it takes', async () => {
    const { failed, request } = await subscribed();

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    const made = request();

    await vi.advanceTimersByTimeAsync(600_000);
    await made;
    expect(commands).toHaveLength(1);
    expect(failed).not.toHaveBeenCalled();
  });

  it('the command of a removed subscription counts for the next one', async () => {
    const first = await subscribed();

    await first.request();
    first.off();
    const later = vi.fn();

    await first.platform.onCloseRequested!(async () => {}, later);
    await first.request();
    expect(commands).toHaveLength(2);

    commands[1]!.refuse();
    await nextTask();
    expect(later).not.toHaveBeenCalled();
    expect(first.failed).not.toHaveBeenCalled();
    // The first command still answers to its own subscription
    commands[0]!.refuse();
    await nextTask();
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

  it('a draft is held once and let go once, by the last refusal', async () => {
    const { open, guard } = await guarded();
    const rig = makeWork();

    open.current = rig;

    rig.edit();
    ask();
    await nextTask();
    guard.answer('discard');
    await nextTask();
    ask();
    await nextTask();
    expect(commands).toHaveLength(2);

    commands[0]!.refuse();
    await nextTask();
    expect(rig.seen).toMatchObject({ drafts: ['hold'], held: 1, frozen: true });

    commands[1]!.refuse();
    await nextTask();
    expect(rig.seen).toMatchObject({ drafts: ['hold', 'release'], held: 0, frozen: false });
  });

  it('between the decision and its command, at any microtask, a request neither asks nor loses the freeze', async () => {
    const met = new Set<number>();

    for (let after = 0; after < 16; after += 1) {
      const at = `${after} microtasks after the answer`;

      commands = [];
      tauri.listeners.clear();
      const { open, guard, failed } = await guarded();
      const rig = makeWork();

      open.current = rig;

      rig.edit();
      ask();
      await nextTask();
      guard.answer('discard');

      for (let i = 0; i < after; i += 1) {
        await Promise.resolve();
      }

      const second = ask();

      await nextTask();

      expect(guard.getState().open, at).toBe(false);
      expect(second.prevented(), at).toBe(1);
      expect(rig.seen, at).toMatchObject({ frozen: true, held: 1 });
      expect(failed, at).not.toHaveBeenCalled();
      met.add(commands.length);

      for (const command of commands) {
        command.refuse();
      }

      await nextTask();
      expect(failed, at).toHaveBeenCalledTimes(1);
      expect(rig.seen, at).toMatchObject({ frozen: false, held: 0 });
    }

    // Before the decision is over the request is dropped, after it it is a command of its own; nothing else
    expect([...met]).toEqual([1, 2]);
  });

  interface Model {
    isQuestionOpen: boolean;
    sent: number;
    reports: number;
    /** The commands not refused: in flight or accepted. */
    alive: Set<number>;
    waiting: number[];
  }

  interface ScreenState {
    rig: Rig;
    isDirty: boolean;
    isFrozen: boolean;
    isHeld: boolean;
  }

  type Met = Record<
    'again' | 'asked' | 'partial' | 'reported' | 'afterAccepted' | 'newScreen',
    number
  >;

  interface Walk extends Awaited<ReturnType<typeof guarded>> {
    pick: ReturnType<typeof random>;
    met: Met;
    // The expected rule, with no look at how the code counts.
    model: Model;
    screens: ScreenState[];
    current: ScreenState | null;
    trail: string[];
  }

  async function startWalk(seed: number, met: Met): Promise<Walk> {
    const pick = random(seed);

    commands = [];
    tauri.listeners.clear();
    const app = await guarded();
    const model = {
      isQuestionOpen: false,
      sent: 0,
      reports: 0,
      alive: new Set<number>(),
      waiting: [],
    };

    return { ...app, pick, met, model, screens: [], current: null, trail: [] };
  }

  function send({ current, model }: Walk) {
    if (current !== null) {
      current.isFrozen = true;
    }

    model.alive.add(model.sent);
    model.waiting.push(model.sent);
    model.sent += 1;
  }

  function predictRequest(walk: Walk) {
    const { current, model, met } = walk;

    if (current?.isFrozen) {
      met.again += 1;
    }

    if (current === null || current.isFrozen || !current.isDirty) {
      send(walk);

      return;
    }

    model.isQuestionOpen = true;
    met.asked += 1;

    if (model.alive.size > 0) {
      met.newScreen += 1;
    }
  }

  function requestClose(walk: Walk) {
    walk.trail.push('request');

    if (!walk.model.isQuestionOpen) {
      predictRequest(walk);
    }

    ask();
  }

  function giveAnswer(walk: Walk) {
    const answer = (['save', 'discard', 'cancel'] as const)[walk.pick(3)]!;

    walk.trail.push(answer);
    walk.model.isQuestionOpen = false;

    if (answer === 'save') {
      walk.current!.isDirty = false;
    }

    if (answer === 'discard') {
      walk.current!.isHeld = true;
    }

    if (answer !== 'cancel') {
      send(walk);
    }

    walk.guard.answer(answer);
  }

  function predictRefusal({ model, met, screens }: Walk) {
    if (model.alive.size > 0) {
      met.partial += 1;

      if (model.waiting.length === 0) {
        met.afterAccepted += 1;
      }

      return;
    }

    model.reports += 1;
    met.reported += 1;

    for (const one of screens) {
      Object.assign(one, { isFrozen: false, isHeld: false });
    }
  }

  function settleCommand(walk: Walk) {
    const { model, pick, trail } = walk;
    const [index] = model.waiting.splice(pick(model.waiting.length), 1);

    if (pick(6) === 0) {
      trail.push(`accept ${index}`);
      commands[index!]!.accept();

      return;
    }

    trail.push(`refuse ${index}`);
    model.alive.delete(index!);
    predictRefusal(walk);
    commands[index!]!.refuse();
  }

  // The person leaves the screen or opens one; the old one is kept to see that it is let go too
  function leaveOrOpen(walk: Walk) {
    const isOpening = walk.current === null;

    walk.current = isOpening
      ? { rig: makeWork(), isDirty: false, isFrozen: false, isHeld: false }
      : null;
    walk.trail.push(isOpening ? 'open' : 'leave');

    if (walk.current !== null) {
      walk.screens.push(walk.current);
    }

    walk.open.current = walk.current?.rig ?? null;
  }

  function editScreen({ trail }: Walk, current: ScreenState) {
    trail.push('edit');

    if (!current.isFrozen) {
      current.isDirty = true;
    }

    current.rig.edit();
  }

  function takeStep(walk: Walk) {
    const action = walk.pick(10);

    if (action < 3) {
      requestClose(walk);
    } else if (action < 5 && walk.model.isQuestionOpen) {
      giveAnswer(walk);
    } else if (action < 7 && walk.model.waiting.length > 0) {
      settleCommand(walk);
    } else if (action === 7 && !walk.model.isQuestionOpen) {
      leaveOrOpen(walk);
    } else if (walk.current !== null) {
      editScreen(walk, walk.current);
    }
  }

  function expectRuleFollowed({ guard, failed, model, screens, trail }: Walk, seed: number) {
    expect(
      {
        question: guard.getState().open,
        sent: commands.length,
        reports: failed.mock.calls.length,
        screens: screens.map(({ rig: { seen } }) => [seen.dirty, seen.frozen, seen.held]),
      },
      `seed ${seed}: ${trail.join(', ')}`,
    ).toEqual({
      question: model.isQuestionOpen,
      sent: model.sent,
      reports: model.reports,
      screens: screens.map((one) => [one.isDirty, one.isFrozen, one.isHeld ? 1 : 0]),
    });
  }

  it('any sequence of requests, answers, refusals and changes of the screen follows the rule', async () => {
    const met = { again: 0, asked: 0, partial: 0, reported: 0, afterAccepted: 0, newScreen: 0 };

    for (let seed = 0; seed < 150; seed += 1) {
      const walk = await startWalk(seed, met);

      for (let step = 0; step < 40; step += 1) {
        takeStep(walk);
        await drain();
        expectRuleFollowed(walk, seed);
      }
    }

    // The sequences met every case the rule is about
    for (const [name, times] of Object.entries(met)) {
      expect(times, name).toBeGreaterThan(5);
    }
  });
});
