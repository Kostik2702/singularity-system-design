import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { sampleSchema } from '@/canvas/testing/fixtures';
import { stubSheetDom } from '@/canvas/testing/fixtures-dom';
import type { UnsavedWork } from '@/common/types/features/app-context/app-context';
import type { Project, ProjectErrorCode } from '@/common/types/storage/projects/project';
import { AUTOSAVE_DELAY_MS } from '@/editor';
import { AppContextProvider, ProjectOpError } from '@/features/app-context';
import { fakeAppContext } from '@/features/app-context/test-support';
import { EditorScreen } from '@/features/editor/screen';
import { i18n, initI18n, setLanguage } from '@/i18n';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createProject, createSchema, saveSchema } from '@/storage/projects';
import { DEFAULT_SETTINGS } from '@/storage/settings';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { CLOSE_WAIT_LIMIT_MS, createCloseGuard } from './close-guard';
import { CloseGuardDialog } from './close-guard-dialog';
import { ScreenBoundary } from './screen-boundary';

beforeAll(() => initI18n('en'));
afterEach(cleanup);

function failingWork(error: Error = new Error('disk full')): UnsavedWork {
  return {
    hasUnsavedChanges: () => true,
    lastError: () => error,
    flush: async () => {},
    save: async () => {},
    freeze: () => {},
    unfreeze: () => {},
  };
}

/** An error with the fields of a project failure that is not one. */
class LookalikeError extends Error {
  projectError = { code: 'io', path: '/notes/a.json' };

  constructor() {
    super('x');
  }
}

describe('CloseGuardDialog', () => {
  it('shows nothing until a question is open', () => {
    const guard = createCloseGuard({ getWork: () => null, isAutosaveOn: () => false });

    render(<CloseGuardDialog guard={guard} />);
    expect(screen.queryByTestId('close-guard-dialog')).toBeNull();
  });

  it('shows the error of a failed save inside the window and keeps the buttons', async () => {
    const guard = createCloseGuard({ getWork: failingWork, isAutosaveOn: () => false });

    render(<CloseGuardDialog guard={guard} />);
    const request = { preventDefault: vi.fn() };

    void guard.onCloseRequest(request);
    await screen.findByTestId('close-guard-dialog');
    expect(screen.queryByRole('alert')).toBeNull();
    await userEvent.click(screen.getByTestId('close-guard-save'));
    const alert = await screen.findByRole('alert');

    expect(alert.textContent).toBe('Could not save the diagram. The changes are still unsaved.');
    expect(screen.getByRole('dialog').contains(alert)).toBe(true);
    await userEvent.click(screen.getByTestId('close-guard-cancel'));
    await vi.waitFor(() => expect(request.preventDefault).toHaveBeenCalled());
  });

  describe.each([
    ['en', 'Check that the folder is writable and try again. File: /notes/a.json'],
    ['ru', 'Проверьте, что папка доступна для записи, и попробуйте ещё раз. Файл: /notes/a.json'],
  ])('a failed write in %s', (language, expectedReason) => {
    afterEach(async () => {
      await initI18n('en');
    });

    async function failedText(error: Error): Promise<string> {
      await initI18n(language as 'en' | 'ru');
      const guard = createCloseGuard({
        getWork: () => failingWork(error),
        isAutosaveOn: () => true,
      });

      render(<CloseGuardDialog guard={guard} />);
      void guard.onCloseRequest({ preventDefault: vi.fn() });

      return (await screen.findByRole('alert')).textContent ?? '';
    }

    it('names the file in the language of the interface, without the technical string', async () => {
      const error = new ProjectOpError({ code: 'io', path: '/notes/a.json' });
      const text = await failedText(error);

      expect(text).toContain(expectedReason);
      expect(text).not.toContain('Project operation failed');
    });

    it('an error that only looks like a project failure gets the general text only', async () => {
      const lookalike = new LookalikeError();
      const text = await failedText(lookalike);

      expect(text).not.toContain('/notes/a.json');
    });

    it('an error of unknown shape gets the general text only', async () => {
      const text = await failedText(new Error('Project operation failed: boom'));

      expect(text).not.toContain('Project operation failed');
      expect(text).not.toContain('boom');
      expect(text.length).toBeGreaterThan(10);
    });
  });

  describe.each(['en', 'ru', 'uk'] as const)('the reason by error code in %s', (language) => {
    afterEach(async () => {
      await initI18n('en');
    });

    const path = '/notes/a.json';
    const keys = {
      corrupt: 'errors.fileCorrupted',
      newer_version: 'errors.fileTooNew',
      io: 'errors.writeFailed',
    } as const;

    it('the three texts differ from each other, so swapped keys are visible', async () => {
      await initI18n(language);
      const texts = Object.values(keys).map((key) => i18n.t(key, { path }));

      expect(new Set(texts).size).toBe(3);
    });

    it.each(Object.entries(keys))(
      'the code %s shows the text of %s with the path, without the technical string',
      async (code, key) => {
        await initI18n(language);
        const error = new ProjectOpError({ code: code as ProjectErrorCode, path });
        const guard = createCloseGuard({
          getWork: () => failingWork(error),
          isAutosaveOn: () => true,
        });

        render(<CloseGuardDialog guard={guard} />);
        void guard.onCloseRequest({ preventDefault: vi.fn() });
        const text = (await screen.findByRole('alert')).textContent ?? '';

        expect(text).toBe(`${i18n.t('closing.failed')} ${i18n.t(key, { path })}`);
        expect(text).toContain(path);
        expect(text).not.toContain('Project operation failed');
      },
    );
  });

  describe.each(['ru', 'uk'] as const)('the general text of an unknown error in %s', (language) => {
    afterEach(async () => {
      await initI18n('en');
    });

    it('is the translated text, not the English one', async () => {
      await initI18n('en');
      const english = i18n.t('closing.failed');

      await initI18n(language);
      const translated = i18n.t('closing.failed');

      expect(translated).not.toBe(english);
      const guard = createCloseGuard({
        getWork: () => failingWork(new Error('boom')),
        isAutosaveOn: () => true,
      });

      render(<CloseGuardDialog guard={guard} />);
      void guard.onCloseRequest({ preventDefault: vi.fn() });
      expect((await screen.findByRole('alert')).textContent).toBe(translated);
    });
  });

  it('the text of an open window changes with the language', async () => {
    const guard = createCloseGuard({
      getWork: () => failingWork(new Error('boom')),
      isAutosaveOn: () => true,
    });

    render(<CloseGuardDialog guard={guard} />);
    void guard.onCloseRequest({ preventDefault: vi.fn() });
    const english = (await screen.findByRole('alert')).textContent;

    expect(english).toBe(i18n.t('closing.failed'));
    await setLanguage('ru');
    const russian = i18n.t('closing.failed');

    expect(russian).not.toBe(english);

    try {
      await vi.waitFor(() => expect(screen.getByRole('alert').textContent).toBe(russian));
    } finally {
      await initI18n('en');
    }
  });

  it('Esc is the same as "Cancel"', async () => {
    const guard = createCloseGuard({ getWork: failingWork, isAutosaveOn: () => false });

    render(<CloseGuardDialog guard={guard} />);
    const request = { preventDefault: vi.fn() };

    void guard.onCloseRequest(request);
    await screen.findByTestId('close-guard-dialog');
    await userEvent.keyboard('{Escape}');
    await vi.waitFor(() => expect(request.preventDefault).toHaveBeenCalled());
  });

  it('the marker holds the description text while the question is open', async () => {
    const guard = createCloseGuard({ getWork: failingWork, isAutosaveOn: () => false });

    render(<CloseGuardDialog guard={guard} />);
    void guard.onCloseRequest({ preventDefault: () => {} });
    const marker = await screen.findByTestId('close-guard-dialog');

    expect(marker.textContent).toBe('You have unsaved changes in the open diagram.');
    expect(screen.getByRole('dialog').getAttribute('aria-describedby')).toBe(
      marker.parentElement?.id,
    );
  });

  it.each([
    ['close-guard-save', { saved: 1, prevented: 0 }],
    ['close-guard-discard', { saved: 0, prevented: 0 }],
    ['close-guard-cancel', { saved: 0, prevented: 1 }],
  ] as const)('the button %s decides the fate of the window: %o', async (testId, expected) => {
    let isDirty = true;
    let saves = 0;
    const work: UnsavedWork = {
      hasUnsavedChanges: () => isDirty,
      lastError: () => null,
      flush: async () => {},
      save: async () => {
        saves += 1;
        isDirty = false;
      },
      freeze: () => {},
      unfreeze: () => {},
    };
    const guard = createCloseGuard({ getWork: () => work, isAutosaveOn: () => false });

    render(<CloseGuardDialog guard={guard} />);
    const request = { preventDefault: vi.fn() };
    const settled = guard.onCloseRequest(request);

    await screen.findByTestId('close-guard-dialog');
    await userEvent.click(screen.getByTestId(testId));
    await settled;
    expect({ saved: saves, prevented: request.preventDefault.mock.calls.length }).toEqual(expected);
    expect(screen.queryByTestId('close-guard-dialog')).toBeNull();
  });

  it('while the write runs: the buttons are disabled, the save button says "Saving…", stray answers change nothing', async () => {
    let isDirty = true;
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const work: UnsavedWork = {
      hasUnsavedChanges: () => isDirty,
      lastError: () => null,
      flush: async () => {},
      save: async () => {
        await gate;
        isDirty = false;
      },
      freeze: () => {},
      unfreeze: () => {},
    };
    const guard = createCloseGuard({ getWork: () => work, isAutosaveOn: () => false });

    render(<CloseGuardDialog guard={guard} />);
    const request = { preventDefault: vi.fn() };
    const settled = guard.onCloseRequest(request);

    await screen.findByTestId('close-guard-dialog');
    expect(screen.getByTestId('close-guard-save').textContent).toBe('Save');
    await userEvent.click(screen.getByTestId('close-guard-save'));
    await vi.waitFor(() =>
      expect(screen.getByTestId('close-guard-save').textContent).toBe('Saving…'),
    );

    for (const id of ['close-guard-save', 'close-guard-discard', 'close-guard-cancel']) {
      expect((screen.getByTestId(id) as HTMLButtonElement).disabled).toBe(true);
    }

    await userEvent.keyboard('{Escape}');
    expect(guard.getState()).toMatchObject({ open: true, isBusy: true });
    expect(request.preventDefault).not.toHaveBeenCalled();
    release();
    await settled;
    expect(request.preventDefault).not.toHaveBeenCalled();
    expect(screen.queryByTestId('close-guard-dialog')).toBeNull();
  });
});

describe('CloseGuardDialog: the wait for the writes and a failed operation', () => {
  afterEach(async () => {
    vi.useRealTimers();
    await initI18n('en');
  });

  /** Work whose flush never ends, so the limit of the wait is reached with the fake clock. */
  const hungWork = (): UnsavedWork => ({
    hasUnsavedChanges: () => false,
    lastError: () => null,
    flush: () => new Promise(() => {}),
    save: async () => {},
    freeze: () => {},
    unfreeze: () => {},
  });

  async function openSlow() {
    vi.useFakeTimers();
    const guard = createCloseGuard({ getWork: hungWork, isAutosaveOn: () => true });

    render(<CloseGuardDialog guard={guard} />);
    const request = { preventDefault: vi.fn() };
    let isSettled = false;

    void guard.onCloseRequest(request).then(() => {
      isSettled = true;
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(CLOSE_WAIT_LIMIT_MS);
    });

    return { guard, request, settled: () => isSettled };
  }

  describe.each(['en', 'ru', 'uk'] as const)('the "close anyway?" question in %s', (language) => {
    it('shows the translated question and the two buttons; "close anyway" lets the window close', async () => {
      await initI18n(language);
      const { request, settled } = await openSlow();

      expect(screen.getByTestId('close-guard-dialog').textContent).toBe(
        i18n.t('closing.slowDescription'),
      );
      expect(screen.getByTestId('close-guard-wait').textContent).toBe(
        i18n.t('closing.keepWaiting'),
      );
      expect(screen.getByTestId('close-guard-close-anyway').textContent).toBe(
        i18n.t('closing.closeAnyway'),
      );
      expect(screen.queryByTestId('close-guard-save')).toBeNull();
      fireEvent.click(screen.getByTestId('close-guard-close-anyway'));

      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });

      expect(settled()).toBe(true);
      expect(request.preventDefault).not.toHaveBeenCalled();
    });
  });

  it('the texts of the question exist in all three languages and differ from English', async () => {
    const keys = ['slowDescription', 'keepWaiting', 'closeAnyway', 'operationDescription'] as const;

    await initI18n('en');
    const english = keys.map((key) => i18n.t(`closing.${key}`));

    for (const language of ['ru', 'uk'] as const) {
      await initI18n(language);

      keys.forEach((key, index) => {
        const text = i18n.t(`closing.${key}`);

        expect(text).not.toBe(`closing.${key}`);
        expect(text).not.toBe(english[index]);
      });
    }
  });

  it('Esc and "Keep waiting" never close the window', async () => {
    const { request, settled } = await openSlow();

    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(screen.queryByTestId('close-guard-dialog')).toBeNull();
    expect(settled()).toBe(false);
    expect(request.preventDefault).not.toHaveBeenCalled();
  });

  it('a failed operation: the question names the reason in the language of the interface', async () => {
    const path = '/notes/project.json';
    const error = new ProjectOpError({ code: 'io', path });
    let failure: Error | null = null;
    const work: UnsavedWork & { operationError(): Error | null } = {
      hasUnsavedChanges: () => false,
      lastError: () => null,
      flush: async () => {
        failure = error;
      },
      save: async () => {},
      operationError: () => failure,
      freeze: () => {},
      unfreeze: () => {},
    };
    const guard = createCloseGuard({ getWork: () => work, isAutosaveOn: () => true });

    render(<CloseGuardDialog guard={guard} />);
    const request = { preventDefault: vi.fn() };

    void guard.onCloseRequest(request);
    await screen.findByTestId('close-guard-dialog');
    expect(screen.getByTestId('close-guard-dialog').textContent).toBe(
      i18n.t('closing.operationDescription'),
    );
    expect(screen.getByRole('alert').textContent).toBe(i18n.t('errors.writeFailed', { path }));
    expect(screen.queryByTestId('close-guard-save')).toBeNull();
    await userEvent.click(screen.getByTestId('close-guard-cancel'));
    await vi.waitFor(() => expect(request.preventDefault).toHaveBeenCalled());
  });
});

// See docs/code/testing.md, "src/app: a bend drag that is not finished".
describe('a bend drag that is not finished', () => {
  const BENDS = [
    { x: 192, y: 72 },
    { x: 216, y: 72 },
  ];
  /** Where the first bend ends up after `DRAG`: 200,40 snapped to the 12 grid. */
  const DRAGGED = { x: 204, y: 36 };
  const DRAG = [
    { x: 100, y: 100 },
    { x: 130, y: 70 },
    { x: 200, y: 40 },
  ];

  beforeAll(stubSheetDom);

  afterAll(() => {
    vi.unstubAllGlobals();
  });

  // The spies of one test; the ones of `beforeAll` stay for the whole describe
  const spies: { mockRestore(): void }[] = [];

  afterEach(() => {
    for (const spy of spies.splice(0)) {
      spy.mockRestore();
    }
  });

  /** The schema files written: the writes are logged by the storage, a write can be held by the test. */
  const schemaWrites = (storage: ScriptedStorage) =>
    storage.log.filter((call) => call.op === 'writeText' && call.path.includes('/schemas/'));

  interface Point {
    x: number;
    y: number;
  }

  interface Rig {
    storage: ScriptedStorage<MemoryStorage>;
    project: Project;
    guard: ReturnType<typeof createCloseGuard>;
    onBack: ReturnType<typeof vi.fn>;
    /** The screen is shown again, as after a visit to the project list. */
    reopen(): void;
    /** A component of the screen's neighbourhood throws while rendering. */
    crash(): void;
    bendsOnDisk(): Promise<Point[] | undefined>;
  }

  async function setup(autosave: boolean): Promise<Rig> {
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

    storage.log.length = 0;

    const work: { current: UnsavedWork | null } = { current: null };
    const guard = createCloseGuard({ getWork: () => work.current, isAutosaveOn: () => autosave });
    const onBack = vi.fn();
    const control = { reopen: () => {}, crash: () => {} };
    const value = fakeAppContext({
      storage,
      settings: { ...DEFAULT_SETTINGS, autosave },
      setUnsavedWork: (next) => {
        work.current = next;
      },
    });

    function Bomb() {
      const [isExploded, setExploded] = useState(false);

      control.crash = () => setExploded(true);

      if (isExploded) {
        throw new Error('the screen crashed');
      }

      return null;
    }

    function Root() {
      const [isShown, setShown] = useState(true);

      control.reopen = () => setShown(true);

      function handleBack() {
        onBack();
        setShown(false);
      }

      function stayOnScreen() {}

      if (!isShown) {
        return null;
      }

      return (
        <ScreenBoundary onBack={stayOnScreen}>
          <AppContextProvider value={value}>
            <EditorScreen dir={project.dir} onBack={handleBack} />
          </AppContextProvider>
          <Bomb />
        </ScreenBoundary>
      );
    }

    render(
      <>
        <Root />
        <CloseGuardDialog guard={guard} />
      </>,
    );
    await screen.findByTestId('canvas-edge');
    const file = storage.join(project.dir, 'schemas/alpha.json');

    return {
      storage,
      project,
      guard,
      onBack,
      reopen: () => act(() => control.reopen()),
      crash: () => act(() => control.crash()),
      bendsOnDisk: async () =>
        (JSON.parse(await storage.readText(file)) as typeof schema).layout.edges['e_1']?.waypoints,
    };
  }

  const handle = (index = 0) =>
    screen.getAllByTestId('canvas-waypoint')[index] as unknown as SVGGElement;
  const client = (point: Point) => {
    const [x = 0, y = 0, zoom = 1] = (
      document.querySelector('[data-canvas-viewport]')?.getAttribute('data-canvas-viewport') ?? ''
    )
      .split(',')
      .map(Number);

    return { clientX: point.x * zoom + x, clientY: point.y * zoom + y };
  };

  const press = () =>
    fireEvent.pointerDown(handle(), { pointerId: 1, button: 0, buttons: 1, ...client(BENDS[0]!) });
  const move = (...points: Point[]) => {
    for (const point of points) {
      fireEvent.pointerMove(handle(), { pointerId: 1, buttons: 1, ...client(point) });
    }
  };

  const release = () => fireEvent.pointerUp(handle(), { pointerId: 1 });
  const selectEdge = () => fireEvent.click(screen.getByTestId('canvas-edge'));
  const closeRequest = (rig: Rig) => {
    const event = { preventDefault: vi.fn() };

    return { event, done: rig.guard.onCloseRequest(event) };
  };

  const quiet = () => new Promise((resolve) => setTimeout(resolve, AUTOSAVE_DELAY_MS + 300));
  const undoDisabled = () =>
    screen.getByTestId('btn-undo').getAttribute('aria-disabled') === 'true';

  async function drag(autosave: boolean) {
    const rig = await setup(autosave);

    selectEdge();
    press();
    move(...DRAG);

    return rig;
  }

  describe('the window is closed in the middle of it', () => {
    it('Save: the file gets the bends where the pointer was, in one write, and the window closes', async () => {
      const rig = await drag(false);
      const { event, done } = closeRequest(rig);

      await screen.findByTestId('close-guard-dialog');
      expect(schemaWrites(rig.storage)).toHaveLength(0);
      await userEvent.click(screen.getByTestId('close-guard-save'));
      await done;
      expect(event.preventDefault).not.toHaveBeenCalled();
      expect(await rig.bendsOnDisk()).toEqual([DRAGGED, BENDS[1]]);
      expect(schemaWrites(rig.storage)).toHaveLength(1);
      // The pointer coming up after that changes nothing
      release();
      expect(await rig.bendsOnDisk()).toEqual([DRAGGED, BENDS[1]]);
      expect(schemaWrites(rig.storage)).toHaveLength(1);
    });

    it('autosave on: no question; the flush writes where the pointer was before the window closes', async () => {
      const rig = await drag(true);
      const { event, done } = closeRequest(rig);

      await done;
      expect(screen.queryByTestId('close-guard-dialog')).toBeNull();
      expect(event.preventDefault).not.toHaveBeenCalled();
      expect(await rig.bendsOnDisk()).toEqual([DRAGGED, BENDS[1]]);
    });

    it('"Don\'t save": nothing is written and the file keeps the bends from before the drag', async () => {
      const rig = await drag(false);
      const { event, done } = closeRequest(rig);

      await screen.findByTestId('close-guard-dialog');
      await userEvent.click(screen.getByTestId('close-guard-discard'));
      await done;
      expect(event.preventDefault).not.toHaveBeenCalled();
      expect(schemaWrites(rig.storage)).toHaveLength(0);
      expect(await rig.bendsOnDisk()).toEqual(BENDS);
    });

    it('Cancel: the drag goes on, and it is still one history entry that one undo takes back', async () => {
      const rig = await drag(false);
      const { event, done } = closeRequest(rig);

      await screen.findByTestId('close-guard-dialog');
      await userEvent.click(screen.getByTestId('close-guard-cancel'));
      await done;
      expect(event.preventDefault).toHaveBeenCalled();
      move({ x: 300, y: 40 });
      release();
      expect(schemaWrites(rig.storage)).toHaveLength(0);
      await userEvent.click(screen.getByTestId('btn-undo'));
      expect(handle(0).getAttribute('transform')).toBe(`translate(${BENDS[0]!.x} ${BENDS[0]!.y})`);
      expect(undoDisabled()).toBe(true);
    });

    it('a drag that did not move anything is neither a change nor a history entry: the window closes without a question', async () => {
      const rig = await setup(false);

      selectEdge();
      press();
      move(BENDS[0]!);
      release();
      expect(undoDisabled()).toBe(true);
      const { event, done } = closeRequest(rig);

      await done;
      expect(screen.queryByTestId('close-guard-dialog')).toBeNull();
      expect(event.preventDefault).not.toHaveBeenCalled();
      expect(schemaWrites(rig.storage)).toHaveLength(0);
    });

    it('without any drag the guard asks about other unsaved changes as before', async () => {
      const rig = await setup(false);

      selectEdge();
      handle().focus();
      await userEvent.keyboard('{ArrowRight}');
      const { done } = closeRequest(rig);

      await screen.findByTestId('close-guard-dialog');
      await userEvent.click(screen.getByTestId('close-guard-save'));
      await done;
      expect(await rig.bendsOnDisk()).toEqual([{ x: BENDS[0]!.x + 12, y: BENDS[0]!.y }, BENDS[1]]);
    });
  });

  function recordListeners() {
    const added: string[] = [];
    const removed: string[] = [];

    for (const target of [window, document]) {
      const add = target.addEventListener.bind(target);
      const remove = target.removeEventListener.bind(target);

      spies.push(
        vi.spyOn(target, 'addEventListener').mockImplementation((type, ...rest) => {
          added.push(type);
          add(type, ...(rest as [EventListenerOrEventListenerObject]));
        }),
        vi.spyOn(target, 'removeEventListener').mockImplementation((type, ...rest) => {
          removed.push(type);
          remove(type, ...(rest as [EventListenerOrEventListenerObject]));
        }),
      );
    }

    return { added, removed };
  }

  // The modal question of the leave locks the page scroll (touchmove/wheel on the document) while it is open
  function expectScrollLockReleased(added: string[], removed: string[]) {
    const count = (list: string[], type: string) => list.filter((item) => item === type).length;

    for (const type of ['touchmove', 'wheel']) {
      expect(count(removed, type), type).toBe(count(added, type));
    }
  }

  describe('the screen is left in the middle of it', () => {
    it('writes where the pointer was once, then nothing: no listener of the window left, no write or error after', async () => {
      const rig = await setup(false);
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});

      spies.push(errors);
      const { added, removed } = recordListeners();

      selectEdge();
      const stale = handle();
      const before = added.length;

      press();
      move(...DRAG);
      // A drag listens on the handle itself (the pointer is captured there): nothing is put on the window
      // or the document, so there is nothing that could outlive the screen and has to be removed
      expect(added.slice(before)).toEqual([]);

      await userEvent.click(screen.getByRole('button', { name: /Back to projects/ }));
      // Autosave is off and the drag is unsaved: the leave asks first.
      expect(rig.onBack).not.toHaveBeenCalled();
      await userEvent.click(await screen.findByTestId('leave-save'));
      await waitFor(() => expect(rig.onBack).toHaveBeenCalledTimes(1));
      expect(screen.queryByTestId('canvas-edge')).toBeNull();
      expect(await rig.bendsOnDisk()).toEqual([DRAGGED, BENDS[1]]);
      expect(schemaWrites(rig.storage)).toHaveLength(1);

      // What the dead handle gets now goes nowhere
      fireEvent.pointerMove(stale, { pointerId: 1, buttons: 1, ...client({ x: 400, y: 400 }) });
      fireEvent.pointerUp(stale, { pointerId: 1 });
      await quiet();
      expect(schemaWrites(rig.storage)).toHaveLength(1);
      expect(await rig.bendsOnDisk()).toEqual([DRAGGED, BENDS[1]]);
      expect(errors).not.toHaveBeenCalled();

      // And the events a drag follows are not heard anywhere else
      for (const type of ['pointermove', 'mousemove']) {
        expect(added).not.toContain(type);
      }

      expectScrollLockReleased(added, removed);
    });

    it('a move that comes while the write runs is written too; the screen is left only when the file is current', async () => {
      const rig = await setup(false);

      selectEdge();
      press();
      move(DRAG[0]!);
      const held = rig.storage.hold('writeText', (path) => path.includes('/schemas/'));

      await userEvent.click(screen.getByRole('button', { name: /Back to projects/ }));
      // The question comes before any write: nothing is held yet
      expect(schemaWrites(rig.storage)).toHaveLength(0);
      void userEvent.click(await screen.findByTestId('leave-save'));
      await held.reached;
      move(...DRAG.slice(1));
      expect(rig.onBack).not.toHaveBeenCalled();
      held.release();
      await waitFor(() => expect(rig.onBack).toHaveBeenCalledTimes(1));
      expect(await rig.bendsOnDisk()).toEqual([DRAGGED, BENDS[1]]);
    });

    it('opened again: the next command is its own history entry, and one undo goes back to what was written', async () => {
      const rig = await setup(false);

      selectEdge();
      press();
      move(...DRAG);
      await userEvent.click(screen.getByRole('button', { name: /Back to projects/ }));
      // Autosave is off and the drag is unsaved: the leave asks first.
      expect(rig.onBack).not.toHaveBeenCalled();
      await userEvent.click(await screen.findByTestId('leave-save'));
      await waitFor(() => expect(rig.onBack).toHaveBeenCalledTimes(1));

      rig.reopen();
      await screen.findByTestId('canvas-edge');
      expect(undoDisabled()).toBe(true);
      selectEdge();
      expect(handle(0).getAttribute('transform')).toBe(`translate(${DRAGGED.x} ${DRAGGED.y})`);
      handle().focus();
      await userEvent.keyboard('{ArrowRight}');
      expect(handle(0).getAttribute('transform')).toBe(`translate(${DRAGGED.x + 12} ${DRAGGED.y})`);
      await userEvent.click(screen.getByTestId('btn-undo'));
      expect(handle(0).getAttribute('transform')).toBe(`translate(${DRAGGED.x} ${DRAGGED.y})`);
      expect(undoDisabled()).toBe(true);
    });

    it('"Don\'t save" (UX-11): leaves at once, nothing is written, the file keeps the bends from before the drag', async () => {
      const rig = await setup(false);

      selectEdge();
      const stale = handle();

      press();
      move(...DRAG);
      await userEvent.click(screen.getByRole('button', { name: /Back to projects/ }));
      await screen.findByTestId('leave-dialog');
      expect(rig.onBack).not.toHaveBeenCalled();
      await userEvent.click(screen.getByTestId('leave-discard'));
      await waitFor(() => expect(rig.onBack).toHaveBeenCalledTimes(1));
      expect(screen.queryByTestId('canvas-edge')).toBeNull();
      // What the dead handle gets now goes nowhere either
      fireEvent.pointerMove(stale, { pointerId: 1, buttons: 1, ...client({ x: 400, y: 400 }) });
      fireEvent.pointerUp(stale, { pointerId: 1 });
      await quiet();
      expect(schemaWrites(rig.storage)).toHaveLength(0);
      expect(await rig.bendsOnDisk()).toEqual(BENDS);
    });

    it('the screen crashes in the middle of it (autosave on): the final save writes where the pointer was', async () => {
      const rig = await setup(true);

      spies.push(vi.spyOn(console, 'error').mockImplementation(() => {}));
      selectEdge();
      press();
      move(...DRAG);
      rig.crash();
      expect(screen.getByRole('alert')).toBeTruthy();
      await waitFor(async () => expect(await rig.bendsOnDisk()).toEqual([DRAGGED, BENDS[1]]));
      const writes = schemaWrites(rig.storage).length;

      await quiet();
      expect(schemaWrites(rig.storage)).toHaveLength(writes);
    });
  });
});
