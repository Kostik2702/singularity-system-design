import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { sampleSchema } from '@/canvas/testing/fixtures';
import { initI18n } from '@/i18n';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createProject } from '@/storage/projects';
import { AppContextProvider } from '@/features/app-context';
import { fakeAppContext, fakeUpdateSettings } from '@/features/app-context/test-support';
import { ExportDialog } from './index';

beforeAll(() => initI18n('en'));
afterEach(cleanup);

const OUTSIDE = '/elsewhere/out';

async function makeProject() {
  const storage = new MemoryStorage();
  const created = await createProject(storage, { root: '/projects', name: 'Chat' });

  if (!created.ok) {
    throw new Error('createProject');
  }

  return { storage, project: created.value };
}

/** An export window that can be closed and opened again; the platform picks `picks` one by one. */
async function mount({ picks = [] as string[], isSettingsWriteFailing = false } = {}) {
  const { storage, project } = await makeProject();
  const saved = isSettingsWriteFailing
    ? { ok: false as const, error: new Error('read-only') }
    : { ok: true as const };
  const value = fakeAppContext({
    storage,
    updateSettings: fakeUpdateSettings({ write: () => saved }),
    platform: {
      kind: 'web',
      pickDirectory: async () => picks.shift() ?? null,
      defaultProjectsRoot: '/projects',
    },
  });

  function ignore() {}

  function dialog(isOpen: boolean) {
    return (
      <AppContextProvider value={value}>
        <ExportDialog open={isOpen} onClose={ignore} project={project} schema={sampleSchema()} />
      </AppContextProvider>
    );
  }

  const view = render(dialog(true));

  return {
    storage,
    project,
    user: userEvent.setup(),
    close: () => view.rerender(dialog(false)),
    open: () => view.rerender(dialog(true)),
  };
}

function manifestOf(dir: string) {
  return `${dir}/project.json`;
}

/** Puts another project's manifest into the folder; answers with the one that was there. */
async function putForeignProject(storage: MemoryStorage, dir: string) {
  const own = await storage.readText(manifestOf(dir));
  const foreign = JSON.stringify({ ...JSON.parse(own), id: 'prj_other' });

  await storage.writeText(manifestOf(dir), foreign);

  return own;
}

function runButton() {
  return screen.getByTestId('export-run') as HTMLButtonElement;
}

function foreignWarning() {
  return screen.queryByTestId('export-foreign-warning');
}

function folderText() {
  return screen.getByTestId('export-folder').textContent;
}

describe('ExportDialog opened again', () => {
  it('does not repeat that the chosen folder was not saved', async () => {
    const { user, close, open } = await mount({ picks: [OUTSIDE], isSettingsWriteFailing: true });

    await user.click(screen.getByTestId('export-choose-folder'));
    await screen.findByTestId('export-folder-warning');
    await user.click(screen.getByTestId('export-cancel'));
    close();
    open();

    expect(folderText()).toBe(OUTSIDE);
    expect(screen.queryByTestId('export-folder-warning')).toBeNull();
  });

  it('takes the warning of another project away once the folder holds its own again', async () => {
    const { storage, project, user, close, open } = await mount();
    const own = await putForeignProject(storage, project.dir);

    close();
    open();
    await screen.findByTestId('export-foreign-warning');
    await user.click(screen.getByTestId('export-cancel'));
    close();
    await storage.writeText(manifestOf(project.dir), own);
    open();

    expect(foreignWarning()).toBeNull();
    expect(runButton().disabled).toBe(false);
  });
});

describe('ExportDialog after a folder was picked in answer to the warning', () => {
  it('does not check the next picked folder of the project either', async () => {
    const picks: string[] = [];
    const { storage, project, user, close, open } = await mount({ picks });

    picks.push(`${project.dir}/docs`, `${project.dir}/other`);
    await putForeignProject(storage, project.dir);
    close();
    open();
    await screen.findByTestId('export-foreign-warning');
    await user.click(screen.getByTestId('export-choose-folder'));
    await waitFor(() => expect(folderText()).toBe(`${project.dir}/docs`));
    await user.click(screen.getByTestId('export-choose-folder'));
    await waitFor(() => expect(folderText()).toBe(`${project.dir}/other`));

    expect(foreignWarning()).toBeNull();
    await user.click(runButton());
    await screen.findByTestId('export-result');
    expect(await storage.list(`${project.dir}/other`)).toHaveLength(1);
  });
});
