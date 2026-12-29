// SSD-361 acceptance (tester): A-18 on the projects screen — focus never lands on a row that cannot be opened.
// With "broken last" ordering a broken row is first only when every project is broken.
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initI18n } from '@/i18n';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { AppContextProvider } from '@/features/app-context';
import { fakeAppContext } from '@/features/app-context/test-support';
import { ProjectsScreen } from './index';

const ROOT = '/projects';

beforeEach(() => {
  window.history.replaceState({}, '', '/');
  initI18n('en');
});
afterEach(cleanup);

describe('SSD-361: focus on entry (A-18)', () => {
  it('F-1: every project is broken — focus goes to "New project", not to a disabled row and not to body', async () => {
    const storage = new MemoryStorage();

    for (const dir of ['a-broken', 'b-broken']) {
      await storage.mkdir(storage.join(ROOT, dir));
      await storage.writeText(storage.join(ROOT, dir, 'project.json'), '{ nope');
    }

    const value = fakeAppContext({
      storage,
      projectsRoot: ROOT,
      platform: { kind: 'web', pickDirectory: async () => null, defaultProjectsRoot: ROOT },
    });

    render(
      <AppContextProvider value={value}>
        <ProjectsScreen onOpen={vi.fn()} />
      </AppContextProvider>,
    );
    await waitFor(() => expect(screen.queryAllByTestId('project-row')).toHaveLength(2));

    // control: the rows are there and cannot be opened
    for (const row of screen.getAllByTestId('project-row')) {
      expect((row as HTMLButtonElement).disabled).toBe(true);
    }

    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId('create-project')));
  });
});
