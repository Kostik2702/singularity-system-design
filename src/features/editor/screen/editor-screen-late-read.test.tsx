import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { initI18n } from '@/i18n';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createProject } from '@/storage/projects';
import { unwrap } from '@/storage/testing/results';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { AppContextProvider } from '@/features/app-context';
import { fakeAppContext } from '@/features/app-context/test-support';
import { ignoreCall } from '@/features/editor/test-support';
import { EditorScreen } from './editor-screen';

beforeAll(() => initI18n('en'));
afterEach(cleanup);

/** The screen leaves the first project while its `project.json` is still being read. */
async function leaveBeforeRead() {
  const storage = new ScriptedStorage(new MemoryStorage());
  const slow = unwrap(await createProject(storage, { root: '/p', name: 'Slow' }));
  const next = unwrap(await createProject(storage, { root: '/p', name: 'Next' }));
  const read = storage.hold('readText', (path) => path === `${slow.dir}/project.json`);
  const context = fakeAppContext({ storage });
  const screenOf = (dir: string) => (
    <AppContextProvider value={context}>
      <EditorScreen dir={dir} onBack={ignoreCall} />
    </AppContextProvider>
  );
  const view = render(screenOf(slow.dir));

  await read.reached;
  view.rerender(screenOf(next.dir));
  await screen.findByRole('heading', { level: 1, name: 'Next' });

  return read;
}

describe('a project read that ends after the screen has left that project', () => {
  it('shows no error when it failed', async () => {
    const read = await leaveBeforeRead();

    await act(async () => {
      read.fail();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('heading', { level: 1, name: 'Next' })).toBeTruthy();
  });
});
