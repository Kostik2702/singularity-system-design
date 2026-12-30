import type { ComponentProps } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sampleSchema } from '@/canvas/testing/fixtures';
import type { AppContextValue } from '@/common/types/features/app-context/app-context';
import type { SheetJob, SheetRenderer } from '@/common/types/features/export/export-files';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { Project } from '@/common/types/storage/projects/project';
import type { Settings } from '@/common/types/storage/settings';
import { initI18n } from '@/i18n';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { loadSettings, saveSettings } from '@/storage/settings';
import { createProject, createSchema, saveSchema } from '@/storage/projects';
import { AppContextProvider } from '@/features/app-context';
import { fakeAppContext, fakeUpdateSettings } from '@/features/app-context/test-support';
import { ExportDialog } from './index';
import { listedExportFiles } from './test-support';

const namespaceFailure = vi.hoisted(() => ({ on: false }));

vi.mock('@/i18n', async (original) => {
  const actual = await original<typeof import('@/i18n')>();

  return {
    ...actual,
    ensureContractsNamespace: () =>
      namespaceFailure.on ? Promise.reject(new Error('chunk')) : actual.ensureContractsNamespace(),
  };
});

// The module that draws pictures is loaded on demand: how often it was asked for, and whether it fails to come.
const sheetModule = vi.hoisted(() => ({ loads: 0, fail: false }));

vi.mock('./sheet-image', () => {
  sheetModule.loads += 1;

  if (sheetModule.fail) {
    throw new Error('chunk');
  }

  return {
    domSheetRenderer: { png: async () => new Uint8Array([7]), svg: async () => '<svg>lazy</svg>' },
  };
});

const ROOT = '/projects';

beforeEach(() => {
  namespaceFailure.on = false;

  return initI18n('en');
});

afterEach(cleanup);

const fakeRenderer: SheetRenderer = {
  png: async (job) => new TextEncoder().encode(`png:${job.schema.name}`),
  svg: async (job) => `<svg>${job.schema.name}</svg>`,
};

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

async function makeProject(storage: MemoryStorage, name: string) {
  const created = await createProject(storage, { root: ROOT, name });

  if (!created.ok) {
    throw new Error('createProject');
  }

  let project: Project = created.value;
  const schemas: SchemaFile[] = [];

  for (const title of ['Overview', 'Storage']) {
    const added = await createSchema({ adapter: storage, project }, title);

    if (!added.ok) {
      throw new Error('createSchema');
    }

    project = added.value.project;
    // What is on disk: one node named after the schema
    const onDisk: SchemaFile = {
      ...added.value.schema,
      nodes: [{ id: 'n_disk', type: 'service', name: `${title} on disk` }],
      layout: { nodes: { n_disk: { x: 0, y: 0 } }, edges: {} },
    };
    const saved = await saveSchema({ adapter: storage, project }, onDisk);

    if (!saved.ok) {
      throw new Error('saveSchema');
    }

    project = saved.value;
    schemas.push(onDisk);
  }

  // The editor's copy of the first schema has a node that is not saved yet
  const current: SchemaFile = {
    ...sampleSchema(),
    id: schemas[0]?.id ?? '',
    name: 'Overview',
    nodes: [...sampleSchema().nodes, { id: 'n_new', type: 'service', name: 'Unsaved node' }],
  };

  return { project, current };
}

const SETTINGS_PATH = '/cfg/settings.json';

/** What src/app builds: settings read from the file, updateSettings writes the file (a failure is a result). */
async function appContext(storage: MemoryStorage, pick: string | null): Promise<AppContextValue> {
  let current: Settings = (await loadSettings(storage, SETTINGS_PATH)).settings;

  return fakeAppContext({
    storage,
    get settings() {
      return current;
    },
    updateSettings: fakeUpdateSettings({
      apply: (patch) => {
        current = { ...current, ...patch };
      },
      write: () => saveSettings(storage, SETTINGS_PATH, current),
    }),
    platform: { kind: 'web', pickDirectory: async () => pick, defaultProjectsRoot: ROOT },
  });
}

interface Options {
  pick?: string | null;
  /** `null`: the dialog is given none and uses its own. */
  renderer?: SheetRenderer | null;
  isEmpty?: boolean;
  /** Which project of a shared storage; the default makes a new storage and a new project. */
  name?: string;
  readContracts?: ComponentProps<typeof ExportDialog>['readContracts'];
}

async function setup({
  pick = null,
  renderer = fakeRenderer,
  isEmpty = false,
  name = 'Chat',
  readContracts,
}: Options = {}) {
  const storage = new MemoryStorage();

  await storage.mkdir('/cfg');
  const { project, current } = await makeProject(storage, name);
  const schema: SchemaFile = isEmpty
    ? { ...current, nodes: [], edges: [], layout: { nodes: {}, edges: {} } }
    : current;
  const onClose = vi.fn();
  const value = await appContext(storage, pick);

  render(
    <AppContextProvider value={value}>
      <ExportDialog
        open
        onClose={onClose}
        project={project}
        schema={schema}
        renderer={renderer ?? undefined}
        readContracts={readContracts}
      />
    </AppContextProvider>,
  );

  return {
    storage,
    project,
    schema,
    onClose,
    user: userEvent.setup(),
    dir: `${project.dir}/export`,
  };
}

function stems(project: Project) {
  return project.manifest.schemas.map((entry) => {
    const base = entry.file.split('/').pop() ?? '';

    return base.slice(0, base.lastIndexOf('.'));
  });
}

const PICKED = '/elsewhere/out';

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

  it('S-17.11: an unreadable file of contracts is an error with the schema and the path, and no file', async () => {
    const readContracts = vi.fn(async () => ({
      ok: false as const,
      error: { code: 'corrupt' as const, path },
    }));
    const { storage, user, onClose, dir } = await setup({ readContracts });

    await user.click(screen.getByTestId('export-run'));

    const alert = await screen.findByRole('alert');

    expect(alert.textContent).toBe(
      `Export failed. The contracts of “Overview” could not be read: ${path}. Open this schema's contracts to see why.`,
    );
    expect(await storage.exists(dir)).toBe(false);
    expect(screen.queryByTestId('export-success')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('S-17.14: pictures are made though the file of contracts is unreadable, and it is not asked for', async () => {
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

describe('ExportDialog when a part of the app does not load (SSD-566)', () => {
  const withContract = async () => ({
    ok: true as const,
    value: {
      formatVersion: 1 as const,
      schemaId: 'x',
      edges: {
        [sampleSchema().edges[0]?.id ?? '']: [{ id: 'c1', form: 'generic' as const, title: 'T' }],
      },
    },
  });
  const unreadable = async () => ({
    ok: false as const,
    error: { code: 'corrupt' as const, path: '/p/x.contracts.json' },
  });

  const TEXT = {
    en: 'Export failed. Part of the app needed to write the contracts did not load. No files were written. Try again; if it keeps failing, close the app and open it again.',
    ru: 'Не удалось выполнить экспорт. Не загрузилась часть приложения, нужная для записи контрактов. Файлы не записаны. Попробуйте ещё раз; если не получится, закройте приложение и откройте его снова.',
    uk: 'Не вдалося виконати експорт. Не завантажилася частина застосунку, потрібна для запису контрактів. Файли не записано. Спробуйте ще раз; якщо не вийде, закрийте застосунок і відкрийте його знову.',
  } as const;

  it.each(['en', 'ru', 'uk'] as const)(
    'a strings chunk that fails while rendering says so in %s, writes nothing, and a retry succeeds',
    async (language) => {
      await initI18n(language);
      namespaceFailure.on = true;
      const { storage, user, dir, onClose } = await setup({ readContracts: withContract });

      await user.click(screen.getByTestId('export-run'));
      expect((await screen.findByTestId('export-error')).textContent).toBe(TEXT[language]);
      expect(await storage.exists(dir)).toBe(false);
      expect(onClose).not.toHaveBeenCalled();

      namespaceFailure.on = false;
      await user.click(screen.getByTestId('export-run'));
      await screen.findByTestId('export-success');
      expect(screen.queryByTestId('export-error')).toBeNull();
    },
  );

  it('a strings chunk that fails while wording a read failure gives the same text', async () => {
    namespaceFailure.on = true;
    const { storage, user, dir } = await setup({ readContracts: unreadable });

    await user.click(screen.getByTestId('export-run'));
    expect((await screen.findByTestId('export-error')).textContent).toBe(TEXT.en);
    expect(await storage.exists(dir)).toBe(false);
  });

  it('a drawing failure names its file, not the chunk that did not load', async () => {
    namespaceFailure.on = true;
    const renderer: SheetRenderer = {
      png: async () => {
        throw new Error('boom');
      },
      svg: async () => '',
    };
    const { user, dir } = await setup({ renderer });

    await user.click(screen.getByTestId('export-format-png'));
    await user.click(screen.getByTestId('export-run'));
    expect((await screen.findByTestId('export-error')).textContent).toBe(
      `Export failed. ${dir}/overview.png`,
    );
  });
});

// The read itself throws (its chunk did not come) and the strings chunk fails too: the refusal stays the same
describe('the read of the contracts throws: with and without the strings chunk', () => {
  const throwing = async (): Promise<never> => {
    throw new Error('storage chunk');
  };

  it('T566-D3 failure + loadFailed, nothing written, the dialog stays open', async () => {
    namespaceFailure.on = true;
    const { storage, user, dir, onClose } = await setup({ readContracts: throwing });

    await user.click(screen.getByTestId('export-run'));
    expect((await screen.findByTestId('export-error')).textContent).toBe(
      'Export failed. Part of the app needed to write the contracts did not load. No files were written. Try again; if it keeps failing, close the app and open it again.',
    );
    expect(await storage.exists(dir)).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('T566-D4 control: the read throws, the strings load - not the load text', async () => {
    const { user } = await setup({ readContracts: throwing });

    await user.click(screen.getByTestId('export-run'));
    const text = (await screen.findByTestId('export-error')).textContent ?? '';

    expect(text.startsWith('Export failed. ')).toBe(true);
    expect(text).not.toContain('did not load');
  });
});

describe('ExportDialog and the drawing code (SSD-851)', () => {
  it('does not load it to open the dialog or to export Markdown', async () => {
    const { user } = await setup({ renderer: null });

    await user.click(screen.getByTestId('export-run'));
    await screen.findByTestId('export-result');
    expect(sheetModule.loads).toBe(0);
  });

  it('a failed load is the drawing error and writes nothing; the next export loads it again', async () => {
    sheetModule.fail = true;
    const { storage, user, dir } = await setup({ renderer: null });

    await user.click(screen.getByTestId('export-format-svg'));
    await user.click(screen.getByTestId('export-run'));
    expect((await screen.findByTestId('export-error')).textContent).toBe(
      `Export failed. ${dir}/overview.svg`,
    );
    expect(await storage.exists(dir)).toBe(false);

    sheetModule.fail = false;
    await user.click(screen.getByTestId('export-run'));
    await screen.findByTestId('export-result');
    expect(screen.queryByTestId('export-error')).toBeNull();
    expect(await storage.readText(`${dir}/overview.svg`)).toBe('<svg>lazy</svg>');
  });
});

describe('ExportDialog and a schema file with a reserved word (SSD-201)', () => {
  it.each(['markdown', 'png', 'svg'] as const)(
    'says which word to replace and writes nothing, %s',
    async (format) => {
      const { storage, project, user, dir } = await setup();
      const path = storage.join(project.dir, project.manifest.schemas[1]!.file);
      const file = JSON.parse(await storage.readText(path)) as SchemaFile;
      const nodes = [{ id: 'prototype', type: 'client', name: 'A' }];

      await storage.writeText(path, JSON.stringify({ ...file, nodes, edges: [] }));
      await user.click(screen.getByRole('radio', { name: 'Whole project' }));
      await user.click(screen.getByTestId(`export-format-${format}`));
      await user.click(screen.getByTestId('export-run'));
      expect((await screen.findByTestId('export-error')).textContent).toBe(
        `Export failed. The “Nodes” section has the id “prototype”, which is a reserved word. Replace it throughout the file and open the diagram again. Path: ${path}`,
      );
      expect(await storage.exists(dir)).toBe(false);
    },
  );
});

describe('ExportDialog and a schema file that holds another diagram (SSD-790)', () => {
  it.each(['markdown', 'svg'] as const)(
    'says whose it is and writes nothing, %s',
    async (format) => {
      const { storage, project, user, dir } = await setup();
      const [first, second] = project.manifest.schemas;
      const path = storage.join(project.dir, second!.file);

      await storage.writeText(path, await storage.readText(storage.join(project.dir, first!.file)));
      await user.click(screen.getByRole('radio', { name: 'Whole project' }));
      await user.click(screen.getByTestId(`export-format-${format}`));
      await user.click(screen.getByTestId('export-run'));
      expect((await screen.findByTestId('export-error')).textContent).toBe(
        `Export failed. The file ${path} holds another diagram, “${first!.name}”. The diagram files seem to have been moved or copied outside the app. Do not delete this file: put the files back in place, for example from git, and try again.`,
      );
      expect(await storage.exists(dir)).toBe(false);
    },
  );
});

describe('ExportDialog and another project in the folder (SSD-904)', () => {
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

describe('ExportDialog and the language of the export (SSD-964)', () => {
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
