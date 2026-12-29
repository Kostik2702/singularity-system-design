// SSD-822 (tester), S-30: the screen crashed while drawing and a reversal still waited for the contracts. The composition
// of the application is the real one: the boundary, the registry of unsaved work, the hook of the guard, the screen.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { ScreenBoundary } from '../../../src/app/screen-boundary';
import { CloseGuardDialog } from '../../../src/app/close-guard-dialog';
import { useCloseGuard } from '../../../src/app/use-close-guard';
import { useSettingsStore } from '../../../src/app/use-settings-store';
import { useUnsavedWorkRegistry } from '../../../src/app/use-unsaved-work-registry';
import type { CloseRequestHandler, Platform } from '../../../src/common/types/app/platform';
import { useEditor } from '../../../src/editor';
import { AppContextProvider } from '../../../src/features/app-context';
import { fakeAppContext } from '../../../src/features/app-context/test-support';
import { EditorScreen } from '../../../src/features/editor/screen/editor-screen';
import { initI18n } from '../../../src/i18n';
import { DEFAULT_SETTINGS } from '../../../src/storage/settings';
import { calm, pass, stand, type Stand } from './leave-wait';

vi.mock('../../../src/canvas', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../../src/canvas')>();

  function Canvas() {
    const select = useEditor((state) => state.select);
    const from = useEditor((state) => state.schema.edges[0]!.from.node);
    const [broken, setBroken] = useState(false);

    if (broken) {
      throw new Error('the sheet is broken');
    }

    return (
      <div data-testid="canvas" data-from={from}>
        <button data-testid="pick" onClick={() => select({ nodes: [], edges: ['e1'] })} />
        <button data-testid="break" onClick={() => setBroken(true)} />
      </div>
    );
  }

  return { ...original, Canvas };
});

vi.setConfig({ testTimeout: 30_000 });

let errors: ReturnType<typeof vi.spyOn>;

beforeAll(() => initI18n('ru'));
beforeEach(() => {
  errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  cleanup();
  errors.mockRestore();
  vi.useRealTimers();
});

function App({ platform, dir, autosave }: { platform: Platform; dir: string; autosave: boolean }) {
  const settings = useSettingsStore(platform, { ...DEFAULT_SETTINGS, autosave });
  const registry = useUnsavedWorkRegistry();
  const guard = useCloseGuard(platform, registry, settings);

  return (
    <AppContextProvider
      value={fakeAppContext({
        storage: platform.storage,
        settings: { ...DEFAULT_SETTINGS, autosave },
        setUnsavedWork: registry.setUnsavedWork,
      })}
    >
      <ScreenBoundary onBack={() => undefined}>
        <EditorScreen dir={dir} onBack={() => undefined} />
      </ScreenBoundary>
      <CloseGuardDialog guard={guard} />
    </AppContextProvider>
  );
}

const sheet = () => screen.findByTestId('canvas', undefined, { timeout: 10_000 });

/** The application over the files of the stand; the reversal waits. */
async function waiting(autosave: boolean) {
  const files: Stand = await stand({ autosave });

  files.session.dispose();
  cleanup();
  let request: CloseRequestHandler | null = null;
  const platform: Platform = {
    kind: 'tauri',
    storage: files.storage,
    settingsPath: '/settings.json',
    defaultProjectsRoot: '/p',
    pickDirectory: async () => null,
    onCloseRequested: async (handler) => {
      request = handler;

      return () => undefined;
    },
  };
  const dir = files.paths.manifest.replace(/\/project\.json$/, '');

  render(<App platform={platform} dir={dir} autosave={autosave} />);
  await sheet();
  const held = files.storage.hold('readText', (p) => p === files.paths.contracts);

  fireEvent.click(screen.getByTestId('pick'));
  fireEvent.click(screen.getByTestId('inspector-reverse'));
  await held.reached;
  vi.useFakeTimers();
  const close = () => {
    const seen = { settled: false, prevented: false };

    void request!({ preventDefault: () => void (seen.prevented = true) }).then(
      () => (seen.settled = true),
    );

    return seen;
  };

  return { files, held, close };
}

const nothing = async (files: Stand) => {
  expect(await files.files()).toEqual(files.initial);
  expect(screen.queryByTestId('close-guard-dialog')).toBeNull();
  expect(document.body.textContent).not.toMatch(/не применено|не развёрнута/);
};

it('control: before the crash the window does wait for the read', async () => {
  const { files, held, close } = await waiting(true);
  const closing = close();

  await calm();
  expect(closing.settled).toBe(false);
  await files.release(held);
  expect(closing).toEqual({ settled: true, prevented: false });
  expect((await files.pair()).from).toBe('b');
});

it.each([true, false])('autosave %s: the window closes without the read', async (autosave) => {
  const { files, held, close } = await waiting(autosave);

  fireEvent.click(screen.getByTestId('break'));
  expect(screen.getByRole('button', { name: 'Повторить' })).toBeTruthy();
  const closing = close();

  await calm();
  expect(closing).toEqual({ settled: true, prevented: false });
  await nothing(files);
  await files.release(held);
  await pass(5000);
  await nothing(files);
});

it('"Retry" opens the project anew while the old read is still held', async () => {
  const { files, held } = await waiting(true);

  fireEvent.click(screen.getByTestId('break'));
  fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
  await calm();
  expect(screen.getByTestId('canvas').dataset.from).toBe('a');
  fireEvent.click(screen.getByTestId('pick'));
  expect(screen.getByTestId('inspector-reverse').getAttribute('aria-busy')).toBeNull();
  await nothing(files);
  await files.release(held);
  await act(async () => void (await vi.advanceTimersByTimeAsync(5000)));
  await calm();
  await nothing(files);
  expect(screen.getByTestId('canvas').dataset.from).toBe('a');
  expect(screen.getByTestId('title-block')).toBeTruthy();
});
