import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { sampleSchema } from '@/canvas/fixtures';
import { stubSheetDom } from '@/canvas/fixtures-dom';
import type { UnsavedWork } from '@/common/types/features/app-context/app-context';
import { AppContextProvider } from '@/features/app-context';
import { fakeAppContext } from '@/features/app-context/test-support';
import { EditorScreen } from '@/features/editor/screen';
import { initI18n } from '@/i18n';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createProject, createSchema, saveSchema } from '@/storage/projects';
import { DEFAULT_SETTINGS } from '@/storage/settings';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { createCloseGuard } from './close-guard';
import { CloseGuardDialog } from './close-guard-dialog';

// SSD-205: the way out is decided (the window closes, or the screen is left), the screen is still
// mounted, and one more move of a bend drag arrives. It must not reach the document: the document and
// the file stay the same. The real screen on a project in memory; the "pointer" is the events of the
// handle. Autosave is off throughout, so nothing writes by itself after the decision.
//
// What came BEFORE the decision stays (SSD-178: close-guard-dialog.test.tsx).

beforeAll(() => {
  void initI18n('en');
  stubSheetDom();
});
afterAll(() => {
  vi.unstubAllGlobals();
});
afterEach(cleanup);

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

function schemaWrites(storage: ScriptedStorage) {
  return storage.log.filter((call) => call.op === 'writeText' && call.path.includes('/schemas/'));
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

  storage.log.length = 0;

  const work: { current: UnsavedWork | null } = { current: null };
  const guard = createCloseGuard({ getWork: () => work.current, isAutosaveOn: () => false });
  // The screen stays mounted when it is left: this is the stretch between the decision and the unmount.
  const left = { hook: () => {} };
  const onBack = vi.fn(() => left.hook());

  render(
    <>
      <AppContextProvider
        value={fakeAppContext({
          storage,
          settings: { ...DEFAULT_SETTINGS, autosave: false },
          setUnsavedWork: (next: UnsavedWork | null) => {
            work.current = next;
          },
        })}
      >
        <EditorScreen dir={project.dir} onBack={onBack} />
      </AppContextProvider>
      <CloseGuardDialog guard={guard} />
    </>,
  );
  await screen.findByTestId('canvas-edge');
  const file = storage.join(project.dir, 'schemas/alpha.json');

  return {
    storage,
    guard,
    onBack,
    left,
    /** Resolves when the writes and the operations of the screen are done: nothing is left that could still land. */
    settled: () =>
      act(async () => {
        await work.current?.flush();
      }),
    bendsOnDisk: async () =>
      (JSON.parse(await storage.readText(file)) as typeof schema).layout.edges['e_1']?.waypoints,
  };
}

function handle() {
  return screen.getAllByTestId('canvas-waypoint')[0] as unknown as SVGGElement;
}

/** The first bend as the screen draws it: the document, read from the page. */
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

function selectEdge() {
  return fireEvent.click(screen.getByTestId('canvas-edge'));
}

function closeRequest(guard: ReturnType<typeof createCloseGuard>) {
  const event = { preventDefault: vi.fn() };

  return { event, done: guard.onCloseRequest(event) };
}

/** A drag that is under way: pressed, and two moves made. */
async function dragging() {
  const rig = await setup();

  selectEdge();
  press();
  move(FIRST, SECOND);
  expect(bendOnScreen()).toEqual(BEFORE);

  return rig;
}

describe('a bend drag move that comes after the window is decided to close (autosave off)', () => {
  it('"Save": the late move does not reach the document; the document and the file are the same', async () => {
    const rig = await dragging();
    const { event, done } = closeRequest(rig.guard);

    await screen.findByTestId('close-guard-dialog');
    await userEvent.click(screen.getByTestId('close-guard-save'));
    await done;
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(await rig.bendsOnDisk()).toEqual([BEFORE, BENDS[1]]);

    move(LATE_POINT);

    expect(bendOnScreen()).toEqual(BEFORE);
    expect(await rig.bendsOnDisk()).toEqual([BEFORE, BENDS[1]]);
    expect(schemaWrites(rig.storage)).toHaveLength(1);
  });

  it('"Don\'t save": the late move does not reach the document either', async () => {
    const rig = await dragging();
    const { event, done } = closeRequest(rig.guard);

    await screen.findByTestId('close-guard-dialog');
    await userEvent.click(screen.getByTestId('close-guard-discard'));
    await done;
    expect(event.preventDefault).not.toHaveBeenCalled();

    move(LATE_POINT);

    // what the person chose to throw away stays thrown away, and nothing newer is added to it
    expect(bendOnScreen()).toEqual(BEFORE);
    expect(await rig.bendsOnDisk()).toEqual(BENDS);
    expect(schemaWrites(rig.storage)).toHaveLength(0);
  });

  it('nothing unsaved: the window closes without a question, and a move that comes after is dropped', async () => {
    const rig = await setup();

    selectEdge();
    press();
    const { event, done } = closeRequest(rig.guard);

    await done;
    expect(screen.queryByTestId('close-guard-dialog')).toBeNull();
    expect(event.preventDefault).not.toHaveBeenCalled();

    move(FIRST, LATE_POINT);

    expect(bendOnScreen()).toEqual(BENDS[0]);
    expect(await rig.bendsOnDisk()).toEqual(BENDS);
    expect(schemaWrites(rig.storage)).toHaveLength(0);
  });

  it('Cancel: nothing is frozen, the drag goes on, and a later close writes where it ended', async () => {
    const rig = await dragging();
    const first = closeRequest(rig.guard);

    await screen.findByTestId('close-guard-dialog');
    await userEvent.click(screen.getByTestId('close-guard-cancel'));
    await first.done;
    expect(first.event.preventDefault).toHaveBeenCalled();

    move(LATE_POINT);
    expect(bendOnScreen()).toEqual(LATE);

    const second = closeRequest(rig.guard);

    await screen.findByTestId('close-guard-dialog');
    await userEvent.click(screen.getByTestId('close-guard-save'));
    await second.done;
    expect(second.event.preventDefault).not.toHaveBeenCalled();
    expect(await rig.bendsOnDisk()).toEqual([LATE, BENDS[1]]);
  });
});

describe('a bend drag move that comes after the screen is decided to be left (autosave off)', () => {
  it('the late move, sent from the leave itself, does not reach the document; the document and the file are the same', async () => {
    const rig = await dragging();

    rig.left.hook = () => move(LATE_POINT);

    await userEvent.click(screen.getByRole('button', { name: /Back to projects/ }));
    await userEvent.click(await screen.findByTestId('leave-save'));
    await waitFor(() => expect(rig.onBack).toHaveBeenCalledTimes(1));

    expect(bendOnScreen()).toEqual(BEFORE);
    expect(await rig.bendsOnDisk()).toEqual([BEFORE, BENDS[1]]);
    expect(schemaWrites(rig.storage)).toHaveLength(1);
  });

  it('the late move, sent after the leave has handed over (the screen is still mounted), is dropped too', async () => {
    const rig = await dragging();

    await userEvent.click(screen.getByRole('button', { name: /Back to projects/ }));
    await userEvent.click(await screen.findByTestId('leave-save'));
    await waitFor(() => expect(rig.onBack).toHaveBeenCalledTimes(1));

    move(LATE_POINT);
    await rig.settled();

    expect(bendOnScreen()).toEqual(BEFORE);
    expect(await rig.bendsOnDisk()).toEqual([BEFORE, BENDS[1]]);
    expect(schemaWrites(rig.storage)).toHaveLength(1);
  });

  it('a move that comes while the save of the leave runs came before the decision: it stays and is written', async () => {
    const rig = await dragging();
    const held = rig.storage.hold('writeText', (path) => path.includes('/schemas/'));

    await userEvent.click(screen.getByRole('button', { name: /Back to projects/ }));
    void userEvent.click(await screen.findByTestId('leave-save'));
    await held.reached;
    move(LATE_POINT);
    expect(rig.onBack).not.toHaveBeenCalled();
    held.release();
    await waitFor(() => expect(rig.onBack).toHaveBeenCalledTimes(1));
    expect(bendOnScreen()).toEqual(LATE);
    expect(await rig.bendsOnDisk()).toEqual([LATE, BENDS[1]]);
  });

  it('a save that fails keeps the screen: no hand-over, and the drag goes on', async () => {
    const rig = await dragging();

    rig.storage.failOn('writeText', {
      match: (path) => path.includes('/schemas/'),
      times: Infinity,
    });
    await userEvent.click(screen.getByRole('button', { name: /Back to projects/ }));
    await userEvent.click(await screen.findByTestId('leave-save'));
    await screen.findAllByRole('alert');
    expect(rig.onBack).not.toHaveBeenCalled();

    move(LATE_POINT);
    expect(bendOnScreen()).toEqual(LATE);

    rig.storage.clearFailures();
    act(() => {});
    await userEvent.click(screen.getByRole('button', { name: /Back to projects/ }));
    await userEvent.click(await screen.findByTestId('leave-save'));
    await waitFor(() => expect(rig.onBack).toHaveBeenCalledTimes(1));
    expect(await rig.bendsOnDisk()).toEqual([LATE, BENDS[1]]);
  });
});
