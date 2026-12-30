// The part that needs a browser is in tests/e2e/editor/history-focus.spec.ts.
import {
  act,
  cleanup,
  configure,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCloseGuard } from '@/app/close-guard';
import { CloseGuardDialog } from '@/app/close-guard-dialog';
import { stubSheetDom } from '@/canvas/testing/fixtures-dom';
import type { EditorStore } from '@/common/types/editor/store';
import type { UnsavedWork } from '@/common/types/features/app-context/app-context';
import type { TopBarProps } from '@/common/types/features/editor/top-bar';
import { AUTOSAVE_DELAY_MS, type EditorProvider } from '@/editor';
import { AppContextProvider } from '@/features/app-context';
import { fakeAppContext } from '@/features/app-context/test-support';
import { EditorScreen } from '@/features/editor/screen';
import { TopBar } from '@/features/editor/top-bar/top-bar';
import { initI18n } from '@/i18n';
import { blankSchema } from '@/model/fixtures';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createProject, createSchema, saveSchema } from '@/storage/projects';
import { DEFAULT_SETTINGS } from '@/storage/settings';
import { unwrap } from '@/storage/testing/results';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import type { TestUser } from '@/features/app-context/test-support';

configure({ asyncUtilTimeout: 15_000 });
vi.setConfig({ testTimeout: 60_000 });

const probe: { store: EditorStore | null } = { store: null };

vi.mock('@/editor', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/editor')>();

  return {
    ...original,
    EditorProvider: (props: Parameters<typeof EditorProvider>[0]) => {
      probe.store = props.store;

      return original.EditorProvider(props);
    },
  };
});

beforeAll(() => {
  stubSheetDom();
  initI18n('ru');
});

afterAll(() => {
  vi.unstubAllGlobals();
});

beforeEach(() => {
  probe.store = null;
});

afterEach(cleanup);

type Id = 'btn-undo' | 'btn-redo';
const IDS = ['btn-undo', 'btn-redo'] as const;

function other(id: Id): Id {
  return id === 'btn-undo' ? 'btn-redo' : 'btn-undo';
}

function button(id: Id) {
  return screen.getByTestId<HTMLButtonElement>(id);
}

function off(id: Id) {
  return button(id).getAttribute('aria-disabled');
}

function state() {
  return probe.store!.getState();
}

function nameOfSchemaA() {
  return state().schema.nodes.find((node) => node.id === 'a')!.name;
}

function saveState() {
  return screen.getByTestId('save-status').getAttribute('data-state');
}

function rename(name: string) {
  act(() => {
    state().dispatch({ type: 'updateNode', id: 'a', patch: { name } });
  });
}

function key(init: KeyboardEventInit) {
  return fireEvent.keyDown(document, { ctrlKey: true, ...init });
}

function redoKey() {
  return key({ key: 'Z', code: 'KeyZ', shiftKey: true });
}

async function open(autosave: boolean) {
  const storage = new ScriptedStorage(new MemoryStorage());
  const created = unwrap(await createProject(storage, { root: '/p', name: 'Chat' }));
  const made = unwrap(await createSchema({ adapter: storage, project: created }, 'Alpha'));
  const schema = blankSchema({
    id: made.schema.id,
    name: 'Alpha',
    nodes: [{ id: 'a', type: 'service', name: 'A' }],
    edges: [],
    layout: { nodes: { a: { x: 0, y: 0 } }, edges: {} },
  });
  const project = unwrap(await saveSchema({ adapter: storage, project: made.project }, schema));
  const work: { current: UnsavedWork | null } = { current: null };
  const guard = createCloseGuard({ getWork: () => work.current, isAutosaveOn: () => autosave });
  const context = fakeAppContext({
    storage,
    settings: { ...DEFAULT_SETTINGS, autosave },
    setUnsavedWork: (next) => {
      work.current = next;
    },
  });

  render(
    <>
      <AppContextProvider value={context}>
        <EditorScreen dir={project.dir} onBack={vi.fn()} />
      </AppContextProvider>
      <CloseGuardDialog guard={guard} />
    </>,
  );
  await screen.findByTestId('title-block');
  const writes = () => storage.log.filter((call) => call.op === 'writeText').length;

  return { guard, writes, user: userEvent.setup() };
}

/** Steps the history holds each way, counted by walking it to the ends and back to where it was. */
function lengths(): [number, number] {
  let back = 0;
  let ahead = 0;

  act(() => {
    while (state().canUndo) {
      state().undo();
      back += 1;
    }

    for (let i = 0; i < back; i += 1) {
      state().redo();
    }

    while (state().canRedo) {
      state().redo();
      ahead += 1;
    }

    for (let i = 0; i < ahead; i += 1) {
      state().undo();
    }
  });

  return [back, ahead];
}

const WAYS = ['click', '{Enter}', ' '];

async function press(user: TestUser, id: (typeof IDS)[number], way: string) {
  if (way === 'click') {
    await user.click(button(id));
  } else {
    await user.keyboard(way);
  }
}

// Control: while there is a step, the same press makes it, and the focus stays
async function expectEachWayMakesStep(user: TestUser, id: (typeof IDS)[number]) {
  for (const way of WAYS) {
    const before = state().schema;

    await press(user, id, way);
    expect(state().schema, `${way} makes the step`).not.toBe(before);
    expect(nameOfSchemaA()).toBe(id === 'btn-undo' ? 'A' : 'Z');
    expect(off(id)).toBe('true');
    expect(document.activeElement).toBe(button(id));

    if (way !== WAYS.at(-1)) {
      key(id === 'btn-undo' ? { key: 'y', code: 'KeyY' } : { key: 'z', code: 'KeyZ' });
    }
  }
}

function seenState(writes: () => unknown) {
  return {
    schema: state().schema,
    unsaved: [state().isDirty, saveState()],
    steps: [state().canUndo, state().canRedo],
    rev: state().schemaRevision,
    said: screen.getByTestId('frame-status').textContent,
    alerts: screen.queryAllByRole('alert').length,
    writes: writes(),
  };
}

function watchAnnouncements() {
  const said: string[] = [];
  const observer = new MutationObserver(() =>
    said.push(screen.getByTestId('frame-status').textContent),
  );

  observer.observe(screen.getByTestId('frame-status'), {
    childList: true,
    characterData: true,
    subtree: true,
  });

  return { said, observer };
}

describe('S-2: a press without a step does nothing', () => {
  it.each(IDS)(
    '%s: the document, the history, "unsaved", the announcement, the writes',
    async (id) => {
      const { user, writes } = await open(true);

      rename('Z');

      if (id === 'btn-redo') {
        await user.click(button('btn-undo'));
      }

      act(() => button(id).focus());

      await expectEachWayMakesStep(user, id);

      await waitFor(() => expect(saveState()).toBe('saved'));
      const { said, observer } = watchAnnouncements();
      const before = seenState(writes);

      for (const way of WAYS) {
        await press(user, id, way);
        expect(seenState(writes), way).toEqual(before);
        expect(state().schema).toBe(before.schema);
        expect(document.activeElement).toBe(button(id));
      }

      // The autosave that a wrong "unsaved" would start had its time
      await act(() => new Promise((resolve) => setTimeout(resolve, AUTOSAVE_DELAY_MS + 300)));
      observer.disconnect();
      expect(writes()).toBe(before.writes);
      expect(said).toEqual([]);
      expect(lengths()).toEqual(id === 'btn-undo' ? [0, 1] : [1, 0]);
    },
  );
});

describe('S-4: a new step brings the button back without moving the focus', () => {
  it.each(IDS)('%s: the same element, still focused, Enter makes the step', async (id) => {
    const { user } = await open(false);

    rename('Z');

    if (id === 'btn-redo') {
      await user.click(button('btn-undo'));
    }

    const element = button(id);

    act(() => element.focus());
    await user.keyboard('{Enter}');
    expect(off(id)).toBe('true');
    let blurs = 0;

    element.addEventListener('blur', () => {
      blurs += 1;
    });

    if (id === 'btn-undo') {
      redoKey();
    } else {
      key({ key: 'z', code: 'KeyZ' });
    }

    expect(nameOfSchemaA()).toBe(id === 'btn-undo' ? 'Z' : 'A');
    expect(button(id)).toBe(element);
    expect([element.hasAttribute('aria-disabled'), element.hasAttribute('disabled')]).toEqual([
      false,
      false,
    ]);
    expect(document.activeElement).toBe(element);
    expect(blurs).toBe(0);
    await user.keyboard('{Enter}');
    expect(nameOfSchemaA()).toBe(id === 'btn-undo' ? 'A' : 'Z');
  });
});

const HINT = 'Следующий шаг на схеме';

interface Reasons {
  isUndo: boolean;
  hasStep: boolean;
  isWaiting: boolean;
  hasHint: boolean;
}

interface Presses {
  onStep: () => void;
  onOther: () => void;
}

function hintProps({ isUndo, hasHint }: Reasons) {
  if (!hasHint) {
    return {};
  }

  if (isUndo) {
    return { undoHint: HINT };
  }

  return { redoHint: HINT };
}

function topBarProps(reasons: Reasons, { onStep, onOther }: Presses): TopBarProps {
  const { isUndo, hasStep, isWaiting } = reasons;

  return {
    projectName: 'Chat',
    schemaName: 'Alpha',
    canUndo: isUndo ? hasStep : true,
    canRedo: isUndo ? true : hasStep,
    isHistoryHeld: isWaiting,
    ...hintProps(reasons),
    onUndo: isUndo ? onStep : onOther,
    onRedo: isUndo ? onOther : onStep,
    onSave: vi.fn(),
    onExport: vi.fn(),
    onOpenSettings: vi.fn(),
    onBack: vi.fn(),
  };
}

describe('S-5: the reasons to be off do not cancel each other', () => {
  // Step, waits, hint -> aria-disabled, aria-description, steps made by a click
  const ROWS = [
    { hasStep: true, isWaiting: false, hasHint: false, aria: null, said: null, made: 1 },
    { hasStep: false, isWaiting: false, hasHint: false, aria: 'true', said: null, made: 0 },
    { hasStep: false, isWaiting: true, hasHint: false, aria: 'true', said: null, made: 0 },
    { hasStep: true, isWaiting: true, hasHint: false, aria: 'true', said: null, made: 0 },
    { hasStep: false, isWaiting: false, hasHint: true, aria: 'true', said: HINT, made: 0 },
  ] as const;
  const NAMES = {
    'btn-undo': ['Отменить', 'Control+Z'],
    'btn-redo': ['Повторить', 'Control+Y Control+Shift+Z'],
  };

  describe.each(IDS)('%s', (id) => {
    for (const { hasStep, isWaiting, hasHint, aria, said, made } of ROWS) {
      it(`step ${hasStep}, waits ${isWaiting}, hint ${hasHint}`, async () => {
        const isUndo = id === 'btn-undo';
        const onStep = vi.fn();
        const onOther = vi.fn();

        const props = topBarProps({ isUndo, hasStep, isWaiting, hasHint }, { onStep, onOther });

        render(<TopBar {...props} />);
        const element = button(id);

        expect(element.getAttribute('aria-disabled')).toBe(aria);
        expect(element.getAttribute('aria-description')).toBe(said);
        expect(element.hasAttribute('disabled')).toBe(false);
        expect([
          element.getAttribute('aria-label'),
          element.getAttribute('aria-keyshortcuts'),
        ]).toEqual(NAMES[id]);
        // Each way of pressing on its own
        const user = userEvent.setup();

        await user.click(element);
        expect(onStep).toHaveBeenCalledTimes(made);
        act(() => element.focus());
        await user.keyboard('{Enter}');
        expect(onStep).toHaveBeenCalledTimes(made * 2);
        await user.keyboard(' ');
        expect(onStep).toHaveBeenCalledTimes(made * 3);
        expect(onOther).not.toHaveBeenCalled();
        // The reason of one button is not said by the other
        expect(button(other(id)).getAttribute('aria-description')).toBeNull();
      });
    }
  });
});

describe('S-7: a neighbour action brings the person back to the same button', () => {
  async function undone() {
    const world = await open(false);

    rename('Z');
    key({ key: 's', code: 'KeyS' });
    await waitFor(() => expect(saveState()).toBe('saved'));
    act(() => button('btn-undo').focus());
    await world.user.keyboard('{Enter}');
    expect(nameOfSchemaA()).toBe('A');
    expect(saveState()).toBe('dirty');
    expect(document.activeElement).toBe(button('btn-undo'));

    return world;
  }

  const expectBack = async () => {
    await waitFor(() => expect(document.activeElement).toBe(button('btn-undo')));
    expect([off('btn-undo'), button('btn-undo').hasAttribute('disabled')]).toEqual(['true', false]);
    expect(off('btn-redo')).toBeNull();
    expect(lengths()).toEqual([0, 1]);
  };

  it('saved by the key, the write is over', async () => {
    const { writes } = await undone();
    const element = button('btn-undo');
    let blurs = 0;

    element.addEventListener('blur', () => {
      blurs += 1;
    });

    const before = writes();

    key({ key: 's', code: 'KeyS' });
    await waitFor(() => expect(saveState()).toBe('saved'));
    expect(writes()).toBeGreaterThan(before);
    expect(blurs).toBe(0);
    await expectBack();
  });

  it('the window is asked to close, the question is shown, Cancel', async () => {
    const { guard, user } = await undone();
    const event = { preventDefault: vi.fn() };
    const done = guard.onCloseRequest(event);
    const dialog = await screen.findByTestId('close-guard-dialog');

    // Control: the question took the focus, so it has something to give back
    await waitFor(() => expect(document.activeElement).not.toBe(screen.getByTestId('btn-undo')));
    await user.click(screen.getByTestId('close-guard-cancel'));
    await done;
    expect(event.preventDefault).toHaveBeenCalled();
    await waitFor(() => expect(dialog.isConnected).toBe(false));
    await expectBack();
  });
});
