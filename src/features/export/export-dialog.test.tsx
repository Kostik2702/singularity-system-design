import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sampleSchema } from '@/canvas/testing/fixtures';
import type { SheetJob, SheetRenderer } from '@/common/types/features/export/export-files';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { Project } from '@/common/types/storage/projects/project';
import { initI18n } from '@/i18n';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { AppContextProvider } from '@/features/app-context';
import { ExportDialog } from './index';
import { listedExportFiles } from './test-support';
import {
  fakeRenderer,
  makeProject,
  SETTINGS_PATH,
  PICKED,
  resetExport,
  appContext,
  setup,
} from './testing/opened-dialog';

vi.mock('@/i18n', async (original) =>
  (await import('./testing/flaky-chunks')).failingI18n(await original()),
);

vi.mock('./sheet-image', async () => (await import('./testing/flaky-chunks')).countedSheet());

beforeEach(resetExport);

afterEach(cleanup);

/**
 * Records every call and answers each one with its own number, so a file can only match the answer
 * to the schema it was drawn from. The real picture is covered by tests/e2e/export.
 */
function recordingRenderer() {
  const calls: { format: 'png' | 'svg'; job: SheetJob }[] = [];
  const answers = new Map<string, string>();
  const answer = (format: 'png' | 'svg', job: SheetJob) => {
    calls.push({ format, job });
    const text = `${format.toUpperCase()}-DRAWING-${calls.length}`;

    answers.set(job.schema.id, text);

    return text;
  };

  const renderer: SheetRenderer = {
    png: async (job) => new TextEncoder().encode(answer('png', job)),
    svg: async (job) => answer('svg', job),
  };

  return { renderer, calls, answers };
}

function stems(project: Project) {
  return project.manifest.schemas.map((entry) => {
    const base = entry.file.split('/').pop() ?? '';

    return base.slice(0, base.lastIndexOf('.'));
  });
}

async function openAgain(
  storage: MemoryStorage,
  {
    project,
    current,
    pick = null,
  }: { project: Project; current: SchemaFile; pick?: string | null },
) {
  // A new run of the app: the settings are read from the file again, the dialog is mounted anew.
  cleanup();
  render(
    <AppContextProvider value={await appContext(storage, pick)}>
      <ExportDialog
        open
        onClose={() => undefined}
        project={project}
        schema={current}
        renderer={fakeRenderer}
      />
    </AppContextProvider>,
  );
}

describe('ExportDialog', () => {
  it('starts with the current diagram, Markdown and the export folder of the project', async () => {
    const { project, dir } = await setup();

    expect(screen.getByTestId('export-dialog')).toBeTruthy();
    expect(
      screen.getByRole('radio', { name: 'Current diagram' }).getAttribute('aria-checked'),
    ).toBe('true');
    expect(screen.getByTestId('export-format-markdown').getAttribute('aria-checked')).toBe('true');
    expect(screen.getByTestId('export-folder').textContent).toBe(dir);
    expect(dir).toBe(`${project.dir}/export`);
    expect(screen.queryByTestId('export-result')).toBeNull();
    expect(screen.queryByTestId('export-error')).toBeNull();
  });

  const matrix = [
    ['currentDiagram', 'markdown'],
    ['currentDiagram', 'png'],
    ['currentDiagram', 'svg'],
    ['wholeProject', 'markdown'],
    ['wholeProject', 'png'],
    ['wholeProject', 'svg'],
  ] as const;

  async function exportWith(scope: (typeof matrix)[number][0], format: (typeof matrix)[number][1]) {
    const recorder = recordingRenderer();
    const exported = await setup({ renderer: recorder.renderer });
    const { user } = exported;

    if (scope === 'wholeProject') {
      await user.click(screen.getByRole('radio', { name: 'Whole project' }));
    }

    await user.click(screen.getByTestId(`export-format-${format}`));
    await user.click(screen.getByTestId('export-run'));
    await screen.findByTestId('export-result');

    const [first, second] = stems(exported.project) as [string, string];
    const read = (name: string) => exported.storage.readText(`${exported.dir}/${name}`);

    return { ...exported, scope, recorder, first, second, read };
  }

  type Exported = Awaited<ReturnType<typeof exportWith>>;

  function expectedNames(
    { first, second }: Exported,
    scope: string,
    format: (typeof matrix)[number][1],
  ) {
    const extension = { markdown: 'md', png: 'png', svg: 'svg' }[format];

    if (scope === 'currentDiagram') {
      return [`${first}.${extension}`];
    }

    const names = [`${first}.${extension}`, `${second}.${extension}`];

    if (format === 'markdown') {
      names.push('index.md');
    }

    return names;
  }

  async function expectMarkdownTexts({ first, second, read, recorder }: Exported, scope: string) {
    const text = await read(`${first}.md`);

    expect(text).toContain('# Overview');
    // The editor's copy, not the file on disk
    expect(text).toContain('Unsaved node');
    expect(text).not.toContain('Overview on disk');

    if (scope === 'wholeProject') {
      const other = await read(`${second}.md`);
      const index = await read('index.md');

      expect(other).toContain('Storage on disk');
      expect(index).toContain(`${first}.md`);
      expect(index).toContain(`${second}.md`);
    }

    expect(recorder.calls).toEqual([]);
  }

  /** The renderer of the selected format was asked once per schema, in project order, with the right schemas. */
  function expectDrawnSchemas(
    { recorder, schema, scope }: Exported,
    format: string,
    wantedIds: string[],
  ) {
    expect(recorder.calls.map((call) => call.format)).toEqual(wantedIds.map(() => format));
    expect(recorder.calls.map((call) => call.job.schema.id)).toEqual(wantedIds);
    // The editor's copy with its unsaved node, not the file on disk
    expect(recorder.calls[0]?.job.schema).toEqual(schema);
    expect(recorder.calls[0]?.job.schema.nodes.map((node) => node.id)).toContain('n_new');

    if (scope === 'wholeProject') {
      expect(recorder.calls[1]?.job.schema.nodes.map((node) => node.name)).toEqual([
        'Storage on disk',
      ]);
    }
  }

  /** Each file holds exactly the answer given for its own schema. */
  async function expectDrawings(
    { recorder, first, second, read }: Exported,
    format: string,
    wantedIds: string[],
  ) {
    for (const [position, id] of wantedIds.entries()) {
      const stem = position === 0 ? first : second;
      const drawn = recorder.answers.get(id);
      const written = await read(`${stem}.${format}`);

      expect(drawn).toMatch(/^(PNG|SVG)-DRAWING-\d$/);
      expect(written).toBe(drawn);
    }

    expect(new Set(recorder.answers.values()).size).toBe(wantedIds.length);
  }

  it.each(matrix)('%s as %s writes the expected files into the folder', async (scope, format) => {
    const exported = await exportWith(scope, format);
    const { storage, project, dir } = exported;
    const names = expectedNames(exported, scope, format);

    expect(listedExportFiles()).toEqual(names);
    expect((await storage.list(dir)).map((entry) => entry.name).sort()).toEqual([...names].sort());

    if (format === 'markdown') {
      await expectMarkdownTexts(exported, scope);
    } else {
      const ids = project.manifest.schemas.map((entry) => entry.id);
      const wantedIds = scope === 'currentDiagram' ? ids.slice(0, 1) : ids;

      expectDrawnSchemas(exported, format, wantedIds);
      await expectDrawings(exported, format, wantedIds);
    }

    expect(screen.queryByTestId('export-error')).toBeNull();
  });

  it('gives the picture renderer the stamp data of the schema', async () => {
    const jobs: SheetJob[] = [];
    const renderer: SheetRenderer = {
      png: async (job) => {
        jobs.push(job);

        return new Uint8Array([1]);
      },
      svg: async (job) => {
        jobs.push(job);

        return '';
      },
    };
    const { user, project } = await setup({ renderer });

    await user.click(screen.getByRole('radio', { name: 'Whole project' }));
    await user.click(screen.getByTestId('export-format-png'));
    await user.click(screen.getByTestId('export-run'));
    await screen.findByTestId('export-result');
    expect(jobs.map((job) => [job.stamp.projectName, job.stamp.index, job.stamp.total])).toEqual([
      ['Chat', 1, 2],
      ['Chat', 2, 2],
    ]);
    expect(jobs[0]?.stamp.modified).toBe(project.manifest.schemas[0]?.updatedAt);
  });

  function expectChoicesKept() {
    expect(screen.getByTestId('export-format-svg').getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('radio', { name: 'Whole project' }).getAttribute('aria-checked')).toBe(
      'true',
    );
    expect((screen.getByTestId('export-run') as HTMLButtonElement).disabled).toBe(false);
  }

  it('shows the error of a failed write, stays open and keeps the choices', async () => {
    const { storage, user, onClose } = await setup();

    await user.click(screen.getByRole('radio', { name: 'Whole project' }));
    await user.click(screen.getByTestId('export-format-svg'));
    storage.failNextWrite();
    await user.click(screen.getByTestId('export-run'));

    const alert = await screen.findByRole('alert');

    expect(alert).toBe(screen.getByTestId('export-error'));
    expect(alert.textContent).toContain('Export failed.');
    // One phrase, then the next step, the path last
    expect(alert.textContent).toContain('Check that the folder is writable and try again.');
    expect(alert.textContent).toMatch(/ File: \/projects\/\S+$/);
    expect(alert.textContent).not.toMatch(/Could not.*Could not/);
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId('export-dialog')).toBeTruthy();
    expect(screen.queryByTestId('export-result')).toBeNull();
    expectChoicesKept();

    // The retry works and clears the error
    await user.click(screen.getByTestId('export-run'));
    await screen.findByTestId('export-result');
    expect(screen.queryByTestId('export-error')).toBeNull();
  });

  it('shows the read wording when another schema of the project cannot be read', async () => {
    const { storage, user, onClose } = await setup();

    await user.click(screen.getByRole('radio', { name: 'Whole project' }));
    await user.click(screen.getByTestId('export-format-svg'));
    const spy = vi.spyOn(storage, 'readText').mockRejectedValue(new Error('disk gone'));

    await user.click(screen.getByTestId('export-run'));

    const alert = await screen.findByRole('alert');

    spy.mockRestore();
    expect(alert.textContent).toContain('Export failed.');
    // The read wording names the next step and puts the path last
    expect(alert.textContent).toContain('Check that the file is in place and readable.');
    expect(alert.textContent).toMatch(/ File: \/projects\/\S+$/);
    expect(alert.textContent).not.toContain('writable');
    expect(alert.textContent).not.toContain('Could not write');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('shows a drawing failure as an error and writes nothing', async () => {
    const renderer: SheetRenderer = {
      png: async () => {
        throw new Error('boom');
      },
      svg: async () => '',
    };
    const { storage, user, dir } = await setup({ renderer });

    await user.click(screen.getByTestId('export-format-png'));
    await user.click(screen.getByTestId('export-run'));
    expect((await screen.findByTestId('export-error')).textContent).toBe(
      `Export failed. ${dir}/overview.png`,
    );
    expect(await storage.exists(dir)).toBe(false);
  });

  it('marks the success: a check, the folder once, Done becomes the primary button', async () => {
    const { user, dir } = await setup();
    const primary = (id: string) => screen.getByTestId(id).className.includes('bg-accent');

    expect(screen.queryByTestId('export-success')).toBeNull();
    expect(primary('export-run')).toBe(true);
    expect(primary('export-cancel')).toBe(false);
    await user.click(screen.getByTestId('export-run'));
    await screen.findByTestId('export-result');
    const success = screen.getByTestId('export-success');

    expect(success.querySelector('svg')).not.toBeNull();
    expect(success.textContent).toContain(dir);
    expect(screen.getByTestId('export-cancel').textContent).toBe('Done');
    expect(primary('export-cancel')).toBe(true);
    expect(primary('export-run')).toBe(false);

    for (const file of screen.getAllByTestId('export-result-file')) {
      expect(file.textContent).not.toContain(dir);
    }
  });

  it('overwrites the files of an earlier export', async () => {
    const { storage, user, dir, project } = await setup();
    const file = `${dir}/${stems(project)[0]}.md`;

    await user.click(screen.getByTestId('export-run'));
    await screen.findByTestId('export-result');
    await storage.writeText(file, 'old text');
    await user.click(screen.getByTestId('export-run'));
    await waitFor(async () => expect(await storage.readText(file)).toContain('# Overview'));
    expect(listedExportFiles()).toEqual([`${stems(project)[0]}.md`]);
  });

  it.each(['markdown', 'png', 'svg'] as const)('exports an empty diagram as %s', async (format) => {
    const recorder = recordingRenderer();
    const { storage, user, dir, project } = await setup({
      isEmpty: true,
      renderer: recorder.renderer,
    });

    await user.click(screen.getByTestId(`export-format-${format}`));
    await user.click(screen.getByTestId('export-run'));
    await screen.findByTestId('export-result');
    expect(screen.queryByTestId('export-error')).toBeNull();
    const extension = { markdown: 'md', png: 'png', svg: 'svg' }[format];
    const text = await storage.readText(`${dir}/${stems(project)[0]}.${extension}`);

    if (format === 'markdown') {
      expect(text).toBe('# Overview\n');
      expect(recorder.calls).toEqual([]);
    } else {
      // The renderer got a schema that really is empty, and the file is its answer
      expect(recorder.calls.map((call) => call.format)).toEqual([format]);
      const sent = recorder.calls[0]?.job.schema;

      expect(sent?.name).toBe('Overview');
      expect(sent?.nodes).toEqual([]);
      expect(sent?.edges).toEqual([]);
      expect(sent?.layout).toEqual({ nodes: {}, edges: {} });
      expect(text).toBe(recorder.answers.get(sent?.id ?? ''));
    }
  });

  it('creates the default folder when it does not exist', async () => {
    const { storage, user, dir } = await setup();

    expect(await storage.exists(dir)).toBe(false);
    await user.click(screen.getByTestId('export-run'));
    await screen.findByTestId('export-result');
    expect(await storage.exists(dir)).toBe(true);
  });

  it('writes into the folder chosen through the platform, and a cancelled choice keeps the folder', async () => {
    const { storage, user, project } = await setup({ pick: '/elsewhere/out', name: 'Picked' });

    await user.click(screen.getByTestId('export-choose-folder'));
    await waitFor(() =>
      expect(screen.getByTestId('export-folder').textContent).toBe('/elsewhere/out'),
    );
    await user.click(screen.getByTestId('export-run'));
    await screen.findByTestId('export-result');
    expect(listedExportFiles()).toEqual([`${stems(project)[0]}.md`]);
    expect(await storage.exists('/elsewhere/out')).toBe(true);
  });

  it('keeps the folder when the platform picks nothing', async () => {
    const { user, dir } = await setup({ pick: null });

    await user.click(screen.getByTestId('export-choose-folder'));
    await waitFor(() =>
      expect((screen.getByTestId('export-choose-folder') as HTMLButtonElement).disabled).toBe(
        false,
      ),
    );
    expect(screen.getByTestId('export-folder').textContent).toBe(dir);
  });

  it('blocks the buttons while the export runs and leaves the dialog open', async () => {
    let finish: (bytes: Uint8Array) => void = () => undefined;
    const renderer: SheetRenderer = {
      png: () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
      svg: async () => '',
    };
    const { user, onClose } = await setup({ renderer });

    await user.click(screen.getByTestId('export-format-png'));
    await user.click(screen.getByTestId('export-run'));

    for (const id of ['export-run', 'export-cancel', 'export-choose-folder']) {
      expect((screen.getByTestId(id) as HTMLButtonElement).disabled).toBe(true);
    }

    await user.keyboard('{Escape}');
    expect(onClose).not.toHaveBeenCalled();
    finish(new Uint8Array([1]));
    await screen.findByTestId('export-result');
    expect((screen.getByTestId('export-run') as HTMLButtonElement).disabled).toBe(false);
    expect(within(screen.getByTestId('export-cancel')).queryByText('Cancel')).toBeNull();
    await user.click(screen.getByTestId('export-cancel'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  describe('remembering the folder between launches', () => {
    it('writes the chosen folder to the settings file; a new run shows it and exports into it', async () => {
      const { storage, user, project, schema: current } = await setup({ pick: PICKED });

      await user.click(screen.getByTestId('export-choose-folder'));
      await waitFor(() => expect(screen.getByTestId('export-folder').textContent).toBe(PICKED));
      await waitFor(async () =>
        expect(JSON.parse(await storage.readText(SETTINGS_PATH)).exportFolders).toEqual({
          [project.dir]: PICKED,
        }),
      );

      await openAgain(storage, { project, current });
      expect(screen.getByTestId('export-folder').textContent).toBe(PICKED);
      await userEvent.click(screen.getByTestId('export-run'));
      await screen.findByTestId('export-result');
      expect(listedExportFiles()).toEqual([`${stems(project)[0]}.md`]);
      expect(await storage.exists(`${project.dir}/export`)).toBe(false);
    });

    it('keeps a folder per project; a project without a choice exports into its own export folder', async () => {
      const { storage, user, project, schema: current } = await setup({ pick: PICKED });

      await user.click(screen.getByTestId('export-choose-folder'));
      await waitFor(() => expect(screen.getByTestId('export-folder').textContent).toBe(PICKED));
      await waitFor(async () => expect(await storage.readText(SETTINGS_PATH)).toContain(PICKED));

      const other = await makeProject(storage, 'Other');

      await openAgain(storage, { project: other.project, current: other.current });
      expect(screen.getByTestId('export-folder').textContent).toBe(`${other.project.dir}/export`);

      await openAgain(storage, { project, current });
      expect(screen.getByTestId('export-folder').textContent).toBe(PICKED);

      await openAgain(storage, {
        project: other.project,
        current: other.current,
        pick: '/second/out',
      });
      await userEvent.click(screen.getByTestId('export-choose-folder'));
      await waitFor(() =>
        expect(screen.getByTestId('export-folder').textContent).toBe('/second/out'),
      );
      await waitFor(async () =>
        expect(JSON.parse(await storage.readText(SETTINGS_PATH)).exportFolders).toEqual({
          [project.dir]: PICKED,
          [other.project.dir]: '/second/out',
        }),
      );
    });

    it('a failed settings write shows a warning and the export still goes into the chosen folder', async () => {
      const { storage, user, project } = await setup({ pick: PICKED });

      expect(screen.queryByTestId('export-folder-warning')).toBeNull();
      storage.failNextWrite();
      await user.click(screen.getByTestId('export-choose-folder'));
      const warning = await screen.findByTestId('export-folder-warning');

      expect(warning.textContent).toContain('could not be saved');
      expect(screen.getByTestId('export-folder').textContent).toBe(PICKED);
      expect(await storage.exists(SETTINGS_PATH)).toBe(false);

      await user.click(screen.getByTestId('export-run'));
      await screen.findByTestId('export-result');
      expect(listedExportFiles()).toEqual([`${stems(project)[0]}.md`]);
      expect(screen.queryByTestId('export-error')).toBeNull();
    });
  });
});

describe('ExportDialog and the contracts', () => {
  const path = '/projects/chat/schemas/overview.contracts.json';

  it('an unreadable file of contracts is an error with the schema and the path, and no file', async () => {
    const readContracts = vi.fn(async () => ({
      ok: false as const,
      error: { code: 'corrupt' as const, path },
    }));
    const { storage, user, onClose, dir } = await setup({ readContracts });

    await user.click(screen.getByTestId('export-run'));

    const alert = await screen.findByRole('alert');

    expect(alert.textContent).toBe(
      `Export failed. The contracts of “Overview” could not be read: ${path}. Open this diagram's contracts to see why.`,
    );
    expect(await storage.exists(dir)).toBe(false);
    expect(screen.queryByTestId('export-success')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('pictures are made though the file of contracts is unreadable, and it is not asked for', async () => {
    const readContracts = vi.fn(async () => ({
      ok: false as const,
      error: { code: 'corrupt' as const, path },
    }));
    const { user } = await setup({ readContracts });

    await user.click(screen.getByTestId('export-format-png'));
    await user.click(screen.getByTestId('export-run'));
    await screen.findByTestId('export-success');
    expect(screen.queryByTestId('export-error')).toBeNull();
    expect(readContracts).not.toHaveBeenCalled();
  });

  it('writes the section of the contracts the session lends, in the language of the interface', async () => {
    const readContracts = vi.fn(async () => ({
      ok: true as const,
      value: {
        formatVersion: 1 as const,
        schemaId: 'x',
        edges: {
          [sampleSchema().edges[0]?.id ?? '']: [
            { id: 'c1', form: 'generic', title: 'Open title', description: 'text' },
          ],
        },
      },
    }));
    const { storage, user, dir } = await setup({ readContracts });

    await user.click(screen.getByTestId('export-run'));
    await screen.findByTestId('export-success');
    expect(readContracts).toHaveBeenCalledTimes(1);
    const text = await storage.readText(`${dir}/overview.md`);

    expect(text).toContain('## Contracts');
    expect(text).toContain('Open title');
  });
});

describe('ExportDialog layout', () => {
  it('is a wide window (600px)', async () => {
    await setup();
    expect(screen.getByTestId('export-panel').className).toContain('w-150');
  });

  it('keeps the folder path and the choose button in one row, the button after the path', async () => {
    await setup();
    const path = screen.getByTestId('export-folder');
    const button = screen.getByTestId('export-choose-folder');
    const row = screen.getByTestId('export-destination-row');

    expect(path.parentElement).toBe(row);
    expect(button.parentElement).toBe(row);
    expect(path.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('ExportDialog and the language of the export', () => {
  it('asks for the sheet in the language of the window', async () => {
    initI18n('uk');
    const { renderer, calls } = recordingRenderer();
    const { user } = await setup({ renderer });

    await user.click(screen.getByTestId('export-format-svg'));
    await user.click(screen.getByTestId('export-run'));
    await screen.findByTestId('export-result');
    expect(calls.map((call) => call.job.language)).toEqual(['uk']);
  });
});
