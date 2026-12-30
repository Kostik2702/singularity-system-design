import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { initI18n } from '@/i18n';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createProject } from '@/storage/projects';
import { AppContextProvider } from '@/features/app-context';
import { fakeAppContext } from '@/features/app-context/test-support';
import { ProjectsScreen } from './index';

const ROOT = '/projects';

beforeEach(() => {
  initI18n('en');
});

afterEach(cleanup);

it('takes no focus while a window is above it, and takes it once the window is gone', async () => {
  const storage = new MemoryStorage();

  await createProject(storage, { root: ROOT, name: 'Alpha' });
  const value = fakeAppContext({ storage, projectsRoot: ROOT });
  const view = (isCovered: boolean) => (
    <AppContextProvider value={value}>
      <ProjectsScreen onOpen={vi.fn()} isCovered={isCovered} />
    </AppContextProvider>
  );
  const { rerender } = render(view(true));
  const row = await screen.findByTestId('project-row');

  expect(document.activeElement).toBe(document.body);
  rerender(view(false));
  expect(document.activeElement).toBe(row);
});
