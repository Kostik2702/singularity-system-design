// The question of the closing window above the list being read holds its focus back.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { CloseRequest } from '@/common/types/app/platform';
import {
  DEFAULT_PROJECTS_ROOT,
  SETTINGS_DIR,
  makePlatform,
} from '@/features/app-context/test-support';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createProject } from '@/storage/projects';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { App } from './App';

afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

/** Lets the zero timers of the closing window and of the screen run. */
function settle() {
  return act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));
}

/** A desktop platform whose close request is sent by the test. */
function closablePlatform(storage: ScriptedStorage) {
  let handler: ((request: CloseRequest) => Promise<void>) | undefined;
  const platform = {
    ...makePlatform(storage),
    onCloseRequested: async (next: (request: CloseRequest) => Promise<void>) => {
      handler = next;

      return () => {};
    },
  };

  function close() {
    void handler?.({ preventDefault: () => {} });
  }

  return { platform, close };
}

/** The app on a list still being read, with a settings write that does not end. */
async function renderBusyApp() {
  const storage = new ScriptedStorage(new MemoryStorage());

  await createProject(storage, { root: DEFAULT_PROJECTS_ROOT, name: 'Alpha' });
  const list = storage.hold('list', DEFAULT_PROJECTS_ROOT);

  storage.hold('writeText', SETTINGS_DIR);
  const { platform, close } = closablePlatform(storage);

  render(<App platform={async () => platform} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Settings' }));
  fireEvent.click(await screen.findByTestId('settings-autosave'));
  fireEvent.click(screen.getByTestId('settings-done'));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  await settle();
  // WebKit gives a clicked button no focus
  (document.activeElement as HTMLElement | null)?.blur();

  return { list, close };
}

it('focuses the first row once the question of closing, asked over the list, is answered', async () => {
  const { list, close } = await renderBusyApp();

  vi.useFakeTimers();
  close();
  await act(() => vi.advanceTimersByTimeAsync(5000));
  vi.useRealTimers();
  const wait = screen.getByTestId('close-guard-wait');

  list.release();
  const row = await screen.findByTestId('project-row');

  await settle();
  expect(document.activeElement?.closest('[role="dialog"]')).toBe(wait.closest('[role="dialog"]'));
  fireEvent.click(wait);

  await waitFor(() => expect(document.activeElement).toBe(row));
});
