import { cleanup, fireEvent, render, screen } from '@testing-library/react';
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
import { createCloseGuard } from './close-guard';
import { CloseGuardDialog } from './close-guard-dialog';

// One more mouse button held together with the main one does not end a bend drag: the bend follows the
// pointer, and a window closed after it gets the last position into the file. The real screen on a
// project in memory, autosave off.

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
// pointer positions and where the bend lands, snapped to the 12 grid
const FIRST = { x: 130, y: 70 };
const FIRST_SNAPPED = { x: 132, y: 72 };
const NEXT = { x: 200, y: 40 };
const NEXT_SNAPPED = { x: 204, y: 36 };

/** `buttons` is a bit set: 1 the main button, 2 the secondary, 4 the middle one. */
const MAIN = 1;

async function setup() {
  const storage = new MemoryStorage();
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

  const work: { current: UnsavedWork | null } = { current: null };
  const guard = createCloseGuard({ getWork: () => work.current, isAutosaveOn: () => false });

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
        <EditorScreen dir={project.dir} onBack={() => {}} />
      </AppContextProvider>
      <CloseGuardDialog guard={guard} />
    </>,
  );
  await screen.findByTestId('canvas-edge');
  fireEvent.click(screen.getByTestId('canvas-edge'));
  const file = storage.join(project.dir, 'schemas/alpha.json');

  /** Closes the window, answers "Save" and reads the first bend from the file. */
  const bendSavedOnClose = async (): Promise<Point | undefined> => {
    const done = guard.onCloseRequest({ preventDefault: () => {} });

    await userEvent.click(await screen.findByTestId('close-guard-save'));
    await done;
    const written = JSON.parse(await storage.readText(file)) as typeof schema;

    return written.layout.edges['e_1']?.waypoints?.[0];
  };

  return { bendSavedOnClose };
}

function handle() {
  return screen.getAllByTestId('canvas-waypoint')[0] as unknown as SVGGElement;
}

/** The first bend as the screen draws it. */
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
    buttons: MAIN,
    ...client(BENDS[0]!),
  });
}

function move(to: Point, buttons = MAIN) {
  return fireEvent.pointerMove(handle(), { pointerId: 1, buttons, ...client(to) });
}

describe('a bend drag with more than one mouse button held', () => {
  it.each([
    ['the secondary button', MAIN + 2],
    ['the middle button', MAIN + 4],
  ])('goes on with %s held too, and the closed window saves the last position', async (_, held) => {
    const rig = await setup();

    press();
    move(FIRST);
    expect(bendOnScreen()).toEqual(FIRST_SNAPPED);

    move(NEXT, held);

    expect(bendOnScreen()).toEqual(NEXT_SNAPPED);
    expect(await rig.bendSavedOnClose()).toEqual(NEXT_SNAPPED);
  });
});
