import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { sampleSchema } from '@/canvas/fixtures';
import { stubSheetDom } from '@/canvas/fixtures-dom';
import type { Platform } from '@/common/types/app/platform';
import { AppContextProvider } from '@/features/app-context';
import { drainInAct, fakeAppContext } from '@/features/app-context/test-support';
import { EditorScreen } from '@/features/editor/screen';
import { initI18n } from '@/i18n';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createProject, createSchema, saveSchema } from '@/storage/projects';
import { DEFAULT_SETTINGS } from '@/storage/settings';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { CloseGuardDialog } from './close-guard-dialog';
import { loadPlatform } from './platform';
import { useCloseGuard } from './use-close-guard';
import { useSettingsStore } from './use-settings-store';
import { useUnsavedWorkRegistry } from './use-unsaved-work-registry';

// SSD-326: the guard decided to close the window and froze the screen (SSD-205), and then the window did
// not close: `destroy` was refused. The screen lives on, so it must take edits again, and the next close
// request must ask again. The whole flow is real: the real platform (`loadPlatform` in a Tauri window),
// the real hook, the guard, the dialog and the editor screen. Only the Tauri window is replaced, by a
// copy of what `Window.onCloseRequested` does: the handler, then `destroy()` unless it prevented, with no catch.

type CloseEvent = { preventDefault(): void; isPreventDefault(): boolean };

const tauri = vi.hoisted(() => ({
  listener: null as null | ((event: CloseEvent) => Promise<void>),
  destroy: vi.fn<() => Promise<void>>(),
}));

vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    onCloseRequested: async (handler: (event: CloseEvent) => Promise<void>) => {
      tauri.listener = async (event) => {
        await handler(event);

        if (!event.isPreventDefault()) {
          await tauri.destroy();
        }
      };

      return () => {};
    },
    destroy: () => tauri.destroy(),
  }),
}));
vi.mock('@tauri-apps/api/path', () => ({
  appConfigDir: async () => '/config/app',
  documentDir: async () => '/docs',
}));
vi.mock('@/storage/adapters/tauri', async () => {
  const { MemoryStorage: Memory } = await import('@/storage/adapters/memory/memory-storage');

  return { createTauriStorage: () => new Memory() };
});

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
  tauri.listener = null;
  tauri.destroy.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

type Point = { x: number; y: number };
const BENDS = [
  { x: 192, y: 72 },
  { x: 216, y: 72 },
];
/** Where the first bend is after the moves before the decision: 130,70 snapped to the 12 grid. */
const BEFORE = { x: 132, y: 72 };
/** The late move: 200,40 snapped to the 12 grid. */
const LATE = { x: 204, y: 36 };
const FIRST = { x: 100, y: 100 };
const SECOND = { x: 130, y: 70 };
const LATE_POINT = { x: 200, y: 40 };

/** The composition of `AppShell` that matters here: platform, registry, settings, guard, dialog, screen. */
function Harness({
  platform,
  storage,
  dir,
}: {
  platform: Platform;
  storage: ScriptedStorage;
  dir: string;
}) {
  const settings = useSettingsStore(platform, { ...DEFAULT_SETTINGS, autosave: false });
  const registry = useUnsavedWorkRegistry();
  const guard = useCloseGuard(platform, registry, settings);

  return (
    <>
      <AppContextProvider
        value={fakeAppContext({
          storage,
          settings: { ...DEFAULT_SETTINGS, autosave: false },
          setUnsavedWork: registry.setUnsavedWork,
        })}
      >
        <EditorScreen dir={dir} onBack={() => {}} />
      </AppContextProvider>
      <CloseGuardDialog guard={guard} />
    </>
  );
}

async function setup() {
  const storage = new ScriptedStorage(new MemoryStorage());
  const created = await createProject(storage, { root: '/p', name: 'Chat' });

  if (!created.ok) {
    throw new Error('setup');
  }

  const made = await createSchema({ adapter: storage, project: created.value }, 'Alpha');

  if (!made.ok) {
    throw new Error('setup');
  }

  const schema = { ...sampleSchema(), id: made.value.schema.id, name: 'Alpha' };

  schema.layout.edges['e_1'] = { waypoints: BENDS.map((bend) => ({ ...bend })) };
  const saved = await saveSchema({ adapter: storage, project: made.value.project }, schema);

  if (!saved.ok) {
    throw new Error('setup');
  }

  const project = saved.value;
  const platform = await loadPlatform();

  expect(platform.kind).toBe('tauri');
  render(<Harness platform={platform} storage={storage} dir={project.dir} />);
  await screen.findByTestId('canvas-edge');
  // the guard registers itself with the window in an effect, through a dynamic import
  await vi.waitFor(() => expect(tauri.listener).not.toBeNull());
  const file = storage.join(project.dir, 'schemas/alpha.json');

  return {
    storage,
    file,
    bendsOnDisk: async () =>
      (JSON.parse(await storage.readText(file)) as typeof schema).layout.edges['e_1']?.waypoints,
  };
}

function handle() {
  return screen.getAllByTestId('canvas-waypoint')[0] as unknown as SVGGElement;
}

function bendOnScreen(): Point {
  const match = /translate\((-?[\d.]+) (-?[\d.]+)\)/.exec(handle().getAttribute('transform') ?? '');

  return { x: Number(match?.[1]), y: Number(match?.[2]) };
}

function client(point: Point) {
  const [x = 0, y = 0, zoom = 1] = (
    document.querySelector('[data-canvas-viewport]')?.getAttribute('data-canvas-viewport') ?? ''
  )
    .split(',')
    .map(Number);

  return { clientX: point.x * zoom + x, clientY: point.y * zoom + y };
}

function press() {
  return fireEvent.pointerDown(handle(), {
    pointerId: 1,
    button: 0,
    buttons: 1,
    ...client(BENDS[0]!),
  });
}

function move(...points: Point[]) {
  for (const point of points) {
    fireEvent.pointerMove(handle(), { pointerId: 1, buttons: 1, ...client(point) });
  }
}

/** The window asks to close, as the Tauri window does; settles with what its listener settles with. */
function requestClose() {
  let prevented = false;
  const event: CloseEvent = {
    preventDefault: () => {
      prevented = true;
    },
    isPreventDefault: () => prevented,
  };
  const settled = act(async () => {
    await tauri.listener!(event).catch((error: unknown) => ({ error }));
  });

  return { settled };
}

/** A bend drag under way: pressed, two moves made. */
async function dragging() {
  const rig = await setup();

  fireEvent.click(screen.getByTestId('canvas-edge'));
  press();
  move(FIRST, SECOND);
  expect(bendOnScreen()).toEqual(BEFORE);

  return rig;
}

describe('the window was decided to close and did not close (autosave off)', () => {
  it('"Save", destroy refused: the late move reaches the document again, and the next request asks again', async () => {
    const rig = await dragging();

    tauri.destroy.mockRejectedValueOnce(new Error('destroy refused'));
    const first = requestClose();

    await screen.findByTestId('close-guard-dialog');
    await userEvent.click(screen.getByTestId('close-guard-save'));
    await first.settled;
    expect(tauri.destroy).toHaveBeenCalledTimes(1);
    expect(await rig.bendsOnDisk()).toEqual([BEFORE, BENDS[1]]);

    move(LATE_POINT);

    expect(bendOnScreen()).toEqual(LATE);
    const second = requestClose();

    await screen.findByTestId('close-guard-dialog');
    await userEvent.click(screen.getByTestId('close-guard-save'));
    await second.settled;
    expect(await rig.bendsOnDisk()).toEqual([LATE, BENDS[1]]);
    expect(tauri.destroy).toHaveBeenCalledTimes(2);
  });

  it('"Don\'t save", destroy refused: the screen takes edits again, and the next request asks about them', async () => {
    const rig = await dragging();

    tauri.destroy.mockRejectedValueOnce(new Error('destroy refused'));
    const first = requestClose();

    await screen.findByTestId('close-guard-dialog');
    await userEvent.click(screen.getByTestId('close-guard-discard'));
    await first.settled;
    expect(tauri.destroy).toHaveBeenCalledTimes(1);

    move(LATE_POINT);

    expect(bendOnScreen()).toEqual(LATE);
    expect(await rig.bendsOnDisk()).toEqual(BENDS);
    const second = requestClose();

    // not closed without a question: it is still unsaved
    await screen.findByTestId('close-guard-dialog');
    expect(tauri.destroy).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByTestId('close-guard-cancel'));
    await second.settled;
    expect(tauri.destroy).toHaveBeenCalledTimes(1);
  });

  it('nothing unsaved, destroy refused: the next edit is taken and the next request asks', async () => {
    const rig = await setup();

    fireEvent.click(screen.getByTestId('canvas-edge'));
    press();
    tauri.destroy.mockRejectedValueOnce(new Error('destroy refused'));
    await requestClose().settled;
    expect(tauri.destroy).toHaveBeenCalledTimes(1);

    move(FIRST, SECOND);

    expect(bendOnScreen()).toEqual(BEFORE);
    const second = requestClose();

    await screen.findByTestId('close-guard-dialog');
    await userEvent.click(screen.getByTestId('close-guard-save'));
    await second.settled;
    expect(await rig.bendsOnDisk()).toEqual([BEFORE, BENDS[1]]);
  });

  it('destroy succeeds: the screen stays frozen, the late move is dropped (SSD-205)', async () => {
    const rig = await dragging();

    tauri.destroy.mockResolvedValue(undefined);
    const closing = requestClose();

    await screen.findByTestId('close-guard-dialog');
    await userEvent.click(screen.getByTestId('close-guard-save'));
    await closing.settled;
    expect(tauri.destroy).toHaveBeenCalledTimes(1);

    move(LATE_POINT);

    expect(bendOnScreen()).toEqual(BEFORE);
    expect(await rig.bendsOnDisk()).toEqual([BEFORE, BENDS[1]]);
  });

  it('Cancel: the window is not destroyed, and the edits were never frozen', async () => {
    await dragging();
    const closing = requestClose();

    await screen.findByTestId('close-guard-dialog');
    await userEvent.click(screen.getByTestId('close-guard-cancel'));
    await closing.settled;

    move(LATE_POINT);

    expect(tauri.destroy).not.toHaveBeenCalled();
    expect(bendOnScreen()).toEqual(LATE);
  });
});

// SSD-330: the close is decided and its command (`destroy`) sent, the window is still there and is asked to close
// again. Until every command is refused the screen of the decision takes no edit and asks no second question.
describe('the window is asked to close again after the decision (autosave off)', () => {
  interface Command {
    accept(): void;
    refuse(): void;
  }
  let commands: Command[] = [];

  beforeEach(() => {
    commands = [];
    tauri.destroy.mockImplementation(
      () =>
        new Promise<void>((resolve, reject) => {
          commands.push({
            accept: () => resolve(),
            refuse: () => reject(new Error('destroy refused')),
          });
        }),
    );
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** Where the bend is when the close is decided: moved there while the first question is open. */
  const DECIDED = { x: 168, y: 84 };

  /**
   * The window asks to close. NOT inside `act`: an `act` that waits for an unanswered `destroy` stops the screen
   * from drawing, and "the bend did not move" would hold with no freeze at all.
   */
  function ask() {
    let prevented = 0;
    const event: CloseEvent = {
      preventDefault: () => {
        prevented += 1;
      },
      isPreventDefault: () => prevented > 0,
    };

    return { done: tauri.listener!(event), prevented: () => prevented };
  }

  /** Everything that is ready to run has run, and the screen has drawn it. */
  const quiet = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
  const sent = async (count: number) => {
    await vi.waitFor(() => expect(commands).toHaveLength(count));
    await quiet();
    expect(commands).toHaveLength(count);
  };

  const questions = () => screen.queryAllByTestId('close-guard-dialog').length;
  /** One more request: no question, and exactly the command number `count`. */
  const askAgain = async (count: number) => {
    const request = ask();

    await quiet();
    expect(questions()).toBe(0);
    await sent(count);

    return request;
  };

  const refuse = async (index: number) => {
    commands[index]!.refuse();
    await quiet();
  };

  /**
   * Moves the bend held by the pointer and says where the screen has it now. Each call of a test needs a point of its
   * own: a drag sends nothing for the point it was at last, taken or not.
   */
  const bendAfterMove = async (point: Point) => {
    move(point);
    await quiet();

    return bendOnScreen();
  };

  /**
   * An unsaved bend, the first request answered, its command in flight. The move under the open question is the
   * control of every "the edit is not taken" below: the request is as unanswered as later, and the screen draws.
   */
  async function decided(answer: 'save' | 'discard') {
    const rig = await dragging();
    const first = ask();

    await screen.findByTestId('close-guard-dialog');
    expect(await bendAfterMove(DECIDED)).toEqual(DECIDED);
    await userEvent.click(screen.getByTestId(`close-guard-${answer}`));
    await sent(1);
    expect(questions()).toBe(0);

    return { ...rig, first };
  }

  it('S-1: after "Don\'t save" the second request asks nothing and sends one more command', async () => {
    const rig = await decided('discard');

    const second = await askAgain(2);

    expect(questions()).toBe(0);
    expect(second.prevented()).toBe(1);
    expect(await rig.bendsOnDisk()).toEqual(BENDS);
  });

  it('S-1: with nothing to save the second request asks nothing and sends one more command', async () => {
    await setup();
    ask();
    await sent(1);

    await askAgain(2);

    expect(questions()).toBe(0);
  });

  it('S-3: the first command refused, the second in flight: no edit is taken, the disk keeps the decision', async () => {
    const rig = await decided('save');

    await askAgain(2);

    await refuse(0);

    expect(await bendAfterMove(LATE_POINT)).toEqual(DECIDED);
    commands[1]!.accept();
    await quiet();
    expect(await bendAfterMove(FIRST)).toEqual(DECIDED);
    expect(await rig.bendsOnDisk()).toEqual([DECIDED, BENDS[1]]);
  });

  it('S-4: a refusal after an accepted command gives no edits back', async () => {
    await decided('save');
    await askAgain(2);
    commands[0]!.accept();
    await quiet();

    await refuse(1);

    expect(await bendAfterMove(LATE_POINT)).toEqual(DECIDED);
    await askAgain(3);
    expect(questions()).toBe(0);
  });

  it.each([{ order: [1] }, { order: [1, 2] }, { order: [2, 1] }, { order: [2, 3, 1] }])(
    'S-5: all refused in the order $order: the screen works again',
    async ({ order }) => {
      const rig = await decided('discard');

      for (let count = 2; count <= order.length; count += 1) {
        await askAgain(count);
      }

      for (const [index, number] of order.entries()) {
        expect(await bendAfterMove([FIRST, SECOND, { x: 260, y: 50 }][index]!)).toEqual(DECIDED);
        await refuse(number - 1);
      }

      expect(await bendAfterMove(LATE_POINT)).toEqual(LATE);
      ask();
      await screen.findByTestId('close-guard-dialog');
      expect(commands).toHaveLength(order.length);
      expect(await rig.bendsOnDisk()).toEqual(BENDS);
      await userEvent.click(screen.getByTestId('close-guard-save'));
      await sent(order.length + 1);
      expect(await rig.bendsOnDisk()).toEqual([LATE, BENDS[1]]);
    },
  );

  it('S-8: a cancelled request is not a command: the one real refusal gives the edits back', async () => {
    await dragging();
    const cancelled = ask();

    await screen.findByTestId('close-guard-dialog');
    await userEvent.click(screen.getByTestId('close-guard-cancel'));
    await cancelled.done;
    expect(cancelled.prevented()).toBe(1);
    expect(commands).toHaveLength(0);
    ask();
    await screen.findByTestId('close-guard-dialog');
    await userEvent.click(screen.getByTestId('close-guard-discard'));
    await sent(1);
    expect(await bendAfterMove(FIRST)).toEqual(BEFORE);

    await refuse(0);

    expect(await bendAfterMove(LATE_POINT)).toEqual(LATE);
    ask();
    await screen.findByTestId('close-guard-dialog');
    expect(commands).toHaveLength(1);
  });

  describe('S-10: requests that come before the decision ask nothing more and send no command', () => {
    /** `more` further requests: none is let through. Then `decide` settles the first one: one command in all. */
    async function undecided(more: number, shown: number, decide: () => void | Promise<void>) {
      const requests = Array.from({ length: more }, ask);

      // not their `done`: a request let through by mistake would hang the test instead of failing it
      await drainInAct();
      expect(requests.map(({ prevented }) => prevented())).toEqual(requests.map(() => 1));
      expect(questions()).toBe(shown);
      expect(commands).toHaveLength(0);
      await decide();
      await vi.waitFor(() => expect(commands).toHaveLength(1));
      await act(async () => {});
      expect(commands).toHaveLength(1);
      expect(questions()).toBe(0);
    }

    /** The bend is dropped and its save is parked on the disk. */
    async function saving() {
      const rig = await dragging();

      fireEvent.pointerUp(handle(), { pointerId: 1, button: 0, ...client(SECOND) });
      const write = rig.storage.hold('writeText', rig.file);

      fireEvent.click(screen.getByTestId('btn-save'));
      await write.reached;

      return { ...rig, write };
    }

    it('a quick double Cmd+Q while a write is waited for', async () => {
      const { write, bendsOnDisk } = await saving();

      ask();
      await undecided(1, 0, write.release);
      expect(await bendsOnDisk()).toEqual([BEFORE, BENDS[1]]);
    });

    it('the question about unsaved changes is open', async () => {
      await dragging();
      ask();
      await screen.findByTestId('close-guard-dialog');
      await undecided(1, 1, () => userEvent.click(screen.getByTestId('close-guard-discard')));
    });

    it('the disk hangs, the question about the long wait is open, ten more requests', async () => {
      const { bendsOnDisk } = await saving();

      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      ask();
      await act(() => vi.advanceTimersByTimeAsync(4999));
      expect(questions()).toBe(0);
      await act(() => vi.advanceTimersByTimeAsync(1));
      expect(screen.getByTestId('close-guard-wait')).toBeTruthy();
      await undecided(10, 1, () => {
        fireEvent.click(screen.getByTestId('close-guard-close-anyway'));
      });
      expect(await bendsOnDisk()).toEqual(BENDS);
      // the write still hangs, the decision is made: the next request does not wait for it again
      ask();
      await act(async () => {});
      expect(commands).toHaveLength(2);
      expect(questions()).toBe(0);
    });
  });

  it('S-12: a command without an answer gives nothing back in ten minutes, a new request sends another', async () => {
    const rig = await dragging();

    // before the command is sent: a limit put on it would be a timer of the fake clock
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
    });
    const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

    ask();
    await pass(0);
    move(DECIDED);
    expect(bendOnScreen()).toEqual(DECIDED);
    fireEvent.click(screen.getByTestId('close-guard-save'));
    await pass(0);
    expect(commands).toHaveLength(1);

    await pass(600_000);

    move(LATE_POINT);
    expect(bendOnScreen()).toEqual(DECIDED);
    ask();
    await pass(600_000);
    expect(commands).toHaveLength(2);
    expect(questions()).toBe(0);
    move(FIRST);
    expect(bendOnScreen()).toEqual(DECIDED);
    expect(await rig.bendsOnDisk()).toEqual([DECIDED, BENDS[1]]);
  });
});
