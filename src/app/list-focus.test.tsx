// SSD-907: the windows of the app above the list being read hold its focus back.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { DEFAULT_PROJECTS_ROOT, makePlatform } from '@/features/app-context/test-support';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createProject } from '@/storage/projects';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { App } from './App';

afterEach(cleanup);

/** Lets the zero timers of the closing window and of the screen run. */
function settle() {
  return act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));
}

it('focuses the first row once "Settings", opened with the focus nowhere, is closed', async () => {
  const storage = new ScriptedStorage(new MemoryStorage());

  await createProject(storage, { root: DEFAULT_PROJECTS_ROOT, name: 'Alpha' });
  const held = storage.hold('list', DEFAULT_PROJECTS_ROOT);
  const platform = makePlatform(storage);

  render(<App platform={async () => platform} />);
  // A click that gives the button no focus, as in WebKit.
  fireEvent.click(await screen.findByRole('button', { name: 'Settings' }));
  // the clear layer that stands there while the code of the window comes is a dialog too
  const dialog = await screen.findByRole('dialog', { name: 'Settings' });

  held.release();
  const row = await screen.findByTestId('project-row');

  await settle();

  expect(dialog.contains(document.activeElement)).toBe(true);
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
  await settle();
  expect(document.activeElement).toBe(row);
});
