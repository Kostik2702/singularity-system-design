import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Project } from '@/common/types/storage/projects/project';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { AppContextProvider } from '@/features/app-context';
import { ExportDialog } from './index';
import {
  fakeRenderer,
  makeProject,
  PICKED,
  resetExport,
  appContext,
} from './testing/opened-dialog';

vi.mock('@/i18n', async (original) =>
  (await import('./testing/flaky-chunks')).failingI18n(await original()),
);

vi.mock('./sheet-image', async () => (await import('./testing/flaky-chunks')).countedSheet());

beforeEach(resetExport);

afterEach(cleanup);

describe('ExportDialog and another project in the folder', () => {
  const WARNING =
    'The project folder now holds a different project. Choose another folder for the export.';
  const manifestOf = (project: Project) => `${project.dir}/project.json`;
  const swap = async (storage: MemoryStorage, project: Project) => {
    const manifest = JSON.parse(await storage.readText(manifestOf(project)));

    await storage.writeText(manifestOf(project), JSON.stringify({ ...manifest, id: 'prj_other' }));
  };

  const runButton = () => screen.getByTestId('export-run') as HTMLButtonElement;
  const chooseButton = () => screen.getByTestId('export-choose-folder');
  const folderText = () => screen.getByTestId('export-folder').textContent;

  async function mount({ swapped = true, remembered = '', pick = PICKED as string | null } = {}) {
    const storage = new MemoryStorage();

    await storage.mkdir('/cfg');
    const { project, current } = await makeProject(storage, 'Chat');

    if (swapped) {
      await swap(storage, project);
    }

    const value = await appContext(storage, pick);

    if (remembered !== '') {
      const folder = remembered.replace('<dir>', project.dir);

      await value.updateSettings({ exportFolders: { [project.dir]: folder } });
    }

    const dialog = (open: boolean) => (
      <AppContextProvider value={value}>
        <ExportDialog
          open={open}
          onClose={() => undefined}
          project={project}
          schema={current}
          renderer={fakeRenderer}
        />
      </AppContextProvider>
    );
    const view = render(dialog(true));

    return {
      storage,
      project,
      user: userEvent.setup(),
      reopen: (between: () => Promise<unknown> = async () => undefined) => {
        view.rerender(dialog(false));

        return between().then(() => view.rerender(dialog(true)));
      },
    };
  }

  it('offers no folder, names the reason on the choose button and disables the export', async () => {
    await mount();
    const warning = await screen.findByTestId('export-foreign-warning');

    expect(warning.textContent).toBe(WARNING);
    expect(folderText()).toBe('');
    expect(runButton().disabled).toBe(true);
    expect((chooseButton() as HTMLButtonElement).disabled).toBe(false);
    expect(chooseButton().getAttribute('aria-describedby')).toBe(warning.id);
  });

  it.each(['markdown', 'png', 'svg'])(
    'swapped under the open window: %s writes nothing and the focus goes to the folder button',
    async (format) => {
      const { storage, project, user } = await mount({ swapped: false });

      await user.click(screen.getByTestId(`export-format-${format}`));
      await swap(storage, project);
      const write = vi.spyOn(storage, 'writeText');
      const writeBytes = vi.spyOn(storage, 'writeBytes');
      const mkdir = vi.spyOn(storage, 'mkdir');

      await user.click(runButton());
      await screen.findByTestId('export-foreign-warning');
      expect(write).not.toHaveBeenCalled();
      expect(writeBytes).not.toHaveBeenCalled();
      expect(mkdir).not.toHaveBeenCalled();
      expect(screen.queryByTestId('export-error')).toBeNull();
      expect(screen.queryByTestId('export-result')).toBeNull();
      expect(folderText()).toBe('');
      await waitFor(() => expect(document.activeElement).toBe(chooseButton()));
    },
  );

  it('a repeated Enter or Space on the folder button is swallowed, a first press is not', async () => {
    await mount();

    for (const key of ['Enter', ' ']) {
      expect(fireEvent.keyDown(chooseButton(), { key, repeat: true })).toBe(false);
      expect(fireEvent.keyDown(chooseButton(), { key })).toBe(true);
    }
  });

  it.each(['/elsewhere/out', '<dir>/docs'])(
    'the folder %s picked after the warning is used and kept by a reopened window',
    async (template) => {
      // The project is made inside `mount`, its folder is the same in every new storage
      const probe = await makeProject(new MemoryStorage(), 'Chat');
      const pick = template.replace('<dir>', probe.project.dir);
      const { storage, user, reopen } = await mount({ pick });

      await screen.findByTestId('export-foreign-warning');
      await user.click(chooseButton());
      await waitFor(() => expect(folderText()).toBe(pick));
      expect(screen.queryByTestId('export-foreign-warning')).toBeNull();
      await reopen();
      await user.click(runButton());
      await screen.findByTestId('export-result');
      expect(screen.queryByTestId('export-foreign-warning')).toBeNull();
      expect((await storage.list(pick)).length).toBe(1);
    },
  );

  it.each(['<dir>', '<dir>/docs', '<dir>/EXPORT'])(
    'the remembered folder %s is not offered',
    async (remembered) => {
      await mount({ remembered });
      await screen.findByTestId('export-foreign-warning');
      expect(folderText()).toBe('');
    },
  );

  it('the remembered folder in another case of the project name is inside it', async () => {
    const probe = await makeProject(new MemoryStorage(), 'Chat');

    await mount({ remembered: probe.project.dir.toUpperCase() });
    await screen.findByTestId('export-foreign-warning');
  });

  it.each(['/elsewhere/out', '<dir>-export', '/projects'])(
    'the remembered folder %s outside the project is offered as before',
    async (remembered) => {
      const { storage, project, user } = await mount({ remembered });
      const read = vi.spyOn(storage, 'readText');

      await waitFor(() => expect(folderText()).toBe(remembered.replace('<dir>', project.dir)));
      await user.click(runButton());
      await screen.findByTestId('export-result');
      expect(screen.queryByTestId('export-foreign-warning')).toBeNull();
      expect(read.mock.calls.filter(([path]) => path === manifestOf(project))).toEqual([]);
    },
  );

  it.each(['own', 'missing', 'broken'])(
    'project.json %s: the window and the export are as before',
    async (state) => {
      const { storage, project, user, reopen } = await mount({ swapped: false });

      await reopen(async () => {
        if (state === 'missing') {
          await storage.remove(manifestOf(project));
        }

        if (state === 'broken') {
          await storage.writeText(manifestOf(project), '{');
        }
      });

      await user.click(runButton());
      await screen.findByTestId('export-result');
      expect(screen.queryByTestId('export-foreign-warning')).toBeNull();
      expect(folderText()).toBe(`${project.dir}/export`);
    },
  );

  it('the answer of an earlier opening, late, does not bring the warning back', async () => {
    const { storage, project, reopen } = await mount({ swapped: false });
    const own = await storage.readText(manifestOf(project));
    let answer: () => void = () => undefined;
    const real = storage.readText.bind(storage);

    await reopen(async () => {
      await swap(storage, project);
      const foreign = await real(manifestOf(project));

      vi.spyOn(storage, 'readText').mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            answer = () => resolve(foreign);
          }),
      );
    });

    await reopen(() => storage.writeText(manifestOf(project), own));
    await act(async () => answer());
    expect(screen.queryByTestId('export-foreign-warning')).toBeNull();
    expect(runButton().disabled).toBe(false);
  });
});
