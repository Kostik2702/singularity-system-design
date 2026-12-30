// A repeated "Create" must not make a second project, and the created one is opened once.
// Slow storage (setDelay) keeps the first create in flight.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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

function setup(storage: MemoryStorage) {
  const onOpen = vi.fn();
  const value = fakeAppContext({
    storage,
    projectsRoot: ROOT,
    platform: { kind: 'web', pickDirectory: async () => null, defaultProjectsRoot: ROOT },
  });

  render(
    <AppContextProvider value={value}>
      <ProjectsScreen onOpen={onOpen} />
    </AppContextProvider>,
  );

  return onOpen;
}

async function projectFolders(storage: MemoryStorage): Promise<string[]> {
  storage.setDelay(0);

  const isRootThere = await storage.exists(ROOT);

  if (!isRootThere) {
    return [];
  }

  const out: string[] = [];

  for (const entry of await storage.list(ROOT)) {
    const isProject = await storage.exists(storage.join(ROOT, entry.name, 'project.json'));

    if (isProject) {
      out.push(entry.name);
    }
  }

  return out.sort();
}

async function openDialogWith(name: string) {
  await screen.findByTestId('projects-empty');
  await userEvent.click(screen.getByTestId('create-project'));
  const dialog = screen.getByRole('dialog');

  await userEvent.type(within(dialog).getByLabelText('Project name'), name);

  return dialog;
}

describe('SSD-361: repeated create trigger (race)', () => {
  it('R-1: double Enter while the first create is in flight makes ONE project and opens it once', async () => {
    const storage = new MemoryStorage();
    const onOpen = setup(storage);
    const dialog = await openDialogWith('Race');
    const field = within(dialog).getByLabelText('Project name');

    storage.setDelay(30);
    fireEvent.keyDown(field, { key: 'Enter' });
    fireEvent.keyDown(field, { key: 'Enter' });
    await waitFor(() => expect(onOpen).toHaveBeenCalled(), { timeout: 3000 });
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(await projectFolders(storage)).toEqual(['race']);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('R-2: double click on "Create" while the first create is in flight makes ONE project and opens it once', async () => {
    const storage = new MemoryStorage();
    const onOpen = setup(storage);
    const dialog = await openDialogWith('Race');
    const create = within(dialog).getByRole('button', { name: 'Create' });

    storage.setDelay(30);
    fireEvent.click(create);
    fireEvent.click(create);
    await waitFor(() => expect(onOpen).toHaveBeenCalled(), { timeout: 3000 });
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(await projectFolders(storage)).toEqual(['race']);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('R-control: one Enter makes one project and opens it once (the counting sees a project)', async () => {
    const storage = new MemoryStorage();
    const onOpen = setup(storage);
    const dialog = await openDialogWith('Race');

    storage.setDelay(30);
    fireEvent.keyDown(within(dialog).getByLabelText('Project name'), { key: 'Enter' });
    await waitFor(() => expect(onOpen).toHaveBeenCalled(), { timeout: 3000 });
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(await projectFolders(storage)).toEqual(['race']);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('R-busy: while the create is in flight the button is disabled and busy; after it a failed create re-enables it and retry works', async () => {
    const storage = new MemoryStorage();
    const onOpen = setup(storage);
    const dialog = await openDialogWith('Race');
    const field = within(dialog).getByLabelText('Project name');
    const create = within(dialog).getByRole('button', { name: 'Create' }) as HTMLButtonElement;

    storage.setDelay(30);
    storage.failNextWrite();
    fireEvent.keyDown(field, { key: 'Enter' });
    await waitFor(() => expect(create.disabled).toBe(true));
    expect(create.getAttribute('aria-busy')).toBe('true');
    await within(dialog).findByRole('alert');
    expect(onOpen).not.toHaveBeenCalled();
    expect(create.disabled).toBe(false);
    expect(create.getAttribute('aria-busy')).toBeNull();
    fireEvent.click(create);
    await waitFor(() => expect(onOpen).toHaveBeenCalledTimes(1), { timeout: 3000 });
    // the failed attempt leaves an empty folder, so the retry gets the next free name; still one project
    expect(await projectFolders(storage)).toHaveLength(1);
  });
});

describe('SSD-361: second trigger after the first create has listed the folder', () => {
  it('R-4: Enter, a short pause (first create past its folder listing), Enter again: still ONE project', async () => {
    const storage = new MemoryStorage();
    const onOpen = setup(storage);
    const dialog = await openDialogWith('Race');
    const field = within(dialog).getByLabelText('Project name');

    storage.setDelay(30);
    fireEvent.keyDown(field, { key: 'Enter' });
    await new Promise((resolve) => setTimeout(resolve, 75));

    if (screen.queryByRole('dialog')) {
      fireEvent.keyDown(field, { key: 'Enter' });
    }

    await waitFor(() => expect(onOpen).toHaveBeenCalled(), { timeout: 3000 });
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(await projectFolders(storage)).toEqual(['race']);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });
});
