import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { sampleSchema } from '../canvas/fixtures';
import { stubSheetDom } from '../canvas/fixtures-dom';
import { AppContextProvider } from '../features/app-context';
import { fakeAppContext } from '../features/app-context/test-support';
import { EditorScreen } from '../features/editor/screen';
import { initI18n } from '../i18n';
import { MemoryStorage } from '../storage/adapters/memory/memory-storage';
import { createProject, createSchema, saveSchema } from '../storage/projects';
import { DEFAULT_SETTINGS } from '../storage/settings';
import { ScriptedStorage } from '../storage/testing/scripted-storage';
import { CloseGuardDialog } from './close-guard-dialog';
import { loadPlatform, type Platform } from './platform';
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
        if (!event.isPreventDefault()) await tauri.destroy();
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
vi.mock('../storage/adapters/tauri', async () => {
  const { MemoryStorage: Memory } = await import('../storage/adapters/memory/memory-storage');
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
  const created = await createProject(storage, '/p', 'Chat');
  if (!created.ok) throw new Error('setup');
  const made = await createSchema(storage, created.value, 'Alpha');
  if (!made.ok) throw new Error('setup');
  const schema = { ...sampleSchema(), id: made.value.schema.id, name: 'Alpha' };
  schema.layout.edges['e_1'] = { waypoints: BENDS.map((p) => ({ ...p })) };
  const saved = await saveSchema(storage, made.value.project, schema);
  if (!saved.ok) throw new Error('setup');
  const project = saved.value;
  const platform = await loadPlatform();
  expect(platform.kind).toBe('tauri');
  render(<Harness platform={platform} storage={storage} dir={project.dir} />);
  await screen.findByTestId('canvas-edge');
  // the guard registers itself with the window in an effect, through a dynamic import
  await vi.waitFor(() => expect(tauri.listener).not.toBeNull());
  const file = storage.join(project.dir, 'schemas/alpha.json');
  return {
    bendsOnDisk: async () =>
      (JSON.parse(await storage.readText(file)) as typeof schema).layout.edges['e_1']?.waypoints,
  };
}

const handle = () => screen.getAllByTestId('canvas-waypoint')[0] as unknown as SVGGElement;
const bendOnScreen = (): Point => {
  const match = /translate\((-?[\d.]+) (-?[\d.]+)\)/.exec(handle().getAttribute('transform') ?? '');
  return { x: Number(match?.[1]), y: Number(match?.[2]) };
};
const client = (p: Point) => {
  const [x = 0, y = 0, zoom = 1] = (
    document.querySelector('[data-canvas-viewport]')?.getAttribute('data-canvas-viewport') ?? ''
  )
    .split(',')
    .map(Number);
  return { clientX: p.x * zoom + x, clientY: p.y * zoom + y };
};
const press = () =>
  fireEvent.pointerDown(handle(), { pointerId: 1, button: 0, buttons: 1, ...client(BENDS[0]!) });
const move = (...points: Point[]) => {
  for (const p of points)
    fireEvent.pointerMove(handle(), { pointerId: 1, buttons: 1, ...client(p) });
};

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
