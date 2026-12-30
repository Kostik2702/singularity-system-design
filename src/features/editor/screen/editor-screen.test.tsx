import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Component, StrictMode, useEffect, useState, type ReactNode } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CanvasProps } from '@/common/types/canvas/canvas';
import type { UnsavedWork } from '@/common/types/features/app-context/app-context';
import type { Project } from '@/common/types/storage/projects/project';
import type { Settings } from '@/common/types/storage/settings';
import { AUTOSAVE_DELAY_MS, useEditor } from '@/editor';
import { initI18n } from '@/i18n';
import { ModelError } from '@/model/ops';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createProject, createSchema, openProject } from '@/storage/projects';
import {
  ScriptedStorage,
  type HeldCall,
  type StorageOp,
  createScriptedStorage,
} from '@/storage/testing/scripted-storage';
import { DEFAULT_SETTINGS } from '@/storage/settings';
import { AppContextProvider } from '@/features/app-context';
import { fakeAppContext, fakeUpdateSettings } from '@/features/app-context/test-support';
import { makeOldDate } from '@/storage/testing/clock';
import { isManifestPath } from '@/storage/testing/paths';
import { ignoreCall } from '@/features/editor/test-support';
import { EditorScreen } from './editor-screen';

// `jsdom` has no layout engine for React Flow; the stub draws one button per node and selects on click,
// which is all the screen needs from the sheet.
const probe: { props: CanvasProps; shouldCrashOnNodes?: boolean } = { props: {} };
/** What the screen registered through the app context; the calls in order. */
const registry: { work: UnsavedWork | null; calls: (UnsavedWork | null)[] } = {
  work: null,
  calls: [],
};

vi.mock('@/canvas', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/canvas')>();

  function Canvas(props: CanvasProps) {
    useEffect(() => {
      probe.props = props;
    });

    const schema = useEditor((state) => state.schema);
    const select = useEditor((state) => state.select);

    if (probe.shouldCrashOnNodes && schema.nodes.length > 0) {
      throw new Error('canvas crashed');
    }

    return (
      <div data-testid="canvas">
        {schema.nodes.map((node) => (
          <button
            key={node.id}
            data-testid="canvas-node"
            onClick={() => select({ nodes: [node.id], edges: [] })}
          >
            {node.name}
          </button>
        ))}
      </div>
    );
  }

  return { ...original, Canvas };
});

beforeAll(() => initI18n('en'));

beforeEach(() => {
  probe.props = {};
  registry.work = null;
  registry.calls = [];
});

afterEach(cleanup);

type TestStorage = ScriptedStorage<MemoryStorage>;

function isSchemaFile(path: string) {
  return path.includes('/schemas/');
}

/** Every write of a schema file from now on refuses. */
function failSchemaWrites(storage: TestStorage) {
  storage.failOn('writeText', {
    match: isSchemaFile,
    times: Infinity,
    error: new Error('disk full'),
  });
}

/** Every read of `project.json` from now on refuses. */
function failManifestReads(storage: TestStorage) {
  storage.failOn('readText', {
    match: isManifestPath,
    times: Infinity,
    error: new Error('disk gone'),
  });
}

async function makeProject(storage: TestStorage, names: string[]): Promise<Project> {
  const created = await createProject(storage, { root: '/p', name: 'Chat' }, { now: makeOldDate });

  if (!created.ok) {
    throw new Error('setup');
  }

  let project = created.value;

  for (const name of names) {
    const next = await createSchema({ adapter: storage, project }, name, { now: makeOldDate });

    if (!next.ok) {
      throw new Error('setup');
    }

    project = next.value.project;
  }

  return project;
}

function register(work: UnsavedWork | null) {
  registry.work = work;
  registry.calls.push(work);
}

function Host({
  storage,
  project,
  autosave,
  onBack,
  onSettings,
}: {
  storage: TestStorage;
  project: Project;
  autosave: boolean;
  onBack(): void;
  onSettings(settings: Settings): void;
}): ReactNode {
  const [settings, setSettings] = useState<Settings>({ ...DEFAULT_SETTINGS, autosave });
  const value = fakeAppContext({
    storage,
    settings,
    updateSettings: fakeUpdateSettings({
      apply: (patch) => {
        const next = { ...settings, ...patch };

        setSettings(next);
        onSettings(next);
      },
    }),
    setUnsavedWork: register,
  });

  return (
    <AppContextProvider value={value}>
      <EditorScreen dir={project.dir} onBack={onBack} />
    </AppContextProvider>
  );
}

interface OpenOptions {
  isAutosaveOn?: boolean;
}

async function open(
  names: string[] = ['Alpha', 'Beta'],
  { isAutosaveOn = true }: OpenOptions = {},
) {
  const storage = createScriptedStorage();
  const project = await makeProject(storage, names);
  const onBack = vi.fn();
  const onSettings = vi.fn();

  render(
    <Host
      storage={storage}
      project={project}
      autosave={isAutosaveOn}
      onBack={onBack}
      onSettings={onSettings}
    />,
  );
  await screen.findByTestId(names.length > 0 ? 'title-block' : 'create-first-schema');
  // What the setup and the first load did is not what the tests look at
  storage.log.length = 0;

  return { storage, project, onBack, onSettings, user: userEvent.setup() };
}

function item(name: string) {
  return screen
    .getAllByTestId('schema-item')
    .find((element) => element.textContent?.includes(name)) as HTMLElement;
}

function activeName() {
  return screen
    .getAllByTestId('schema-item')
    .find((element) => element.getAttribute('data-active') === 'true')
    ?.textContent?.trim();
}

function nodeCount() {
  return screen.getByTestId('node-count').textContent;
}

function fileOf(name: string) {
  return `/schemas/${name}.json`;
}

function indexOfLog(storage: TestStorage, op: StorageOp, name: string) {
  return storage.log.findIndex((call) => call.op === op && call.path.endsWith(fileOf(name)));
}

/** The node count of a schema file as the storage holds it (not the editor state). */
async function nodesInSchemaFile(storage: TestStorage, project: Project, name: string) {
  const file = await storage.readText(storage.join(project.dir, `schemas/${name}.json`));

  return (JSON.parse(file) as { nodes: unknown[] }).nodes.length;
}

/** The answer to the question before a schema with unsaved changes is left. */
function answer(user: ReturnType<typeof userEvent.setup>, which: 'save' | 'discard' | 'cancel') {
  return user.click(screen.getByTestId(`leave-${which}`));
}

async function addNode(user: ReturnType<typeof userEvent.setup>, type = 'service') {
  const palette = screen
    .getAllByTestId('palette-item')
    .find((element) => element.getAttribute('data-node-type') === type) as HTMLElement;

  palette.focus();
  await user.keyboard('{Enter}');
}

describe('EditorScreen: the project is read from the disk at every mount', () => {
  async function mount(storage: TestStorage, hint: Project) {
    render(
      <Host
        storage={storage}
        project={hint}
        autosave={true}
        onBack={ignoreCall}
        onSettings={ignoreCall}
      />,
    );
  }

  it('lists the schemas of the disk, not those of the snapshot it was given', async () => {
    const storage = createScriptedStorage();
    const stale = await makeProject(storage, []);
    const current = await createSchema({ adapter: storage, project: stale }, 'Alpha', {
      now: makeOldDate,
    });

    if (!current.ok) {
      throw new Error('setup');
    }

    await mount(storage, stale);
    await screen.findByTestId('title-block');
    expect(
      screen.getAllByTestId('schema-item').map((element) => element.textContent?.trim()),
    ).toEqual(['Alpha']);
    expect(screen.queryByTestId('create-first-schema')).toBeNull();
  });

  it('shows loading, without the invitation to create a schema, until the read ends', async () => {
    const storage = createScriptedStorage();
    const stale = await makeProject(storage, []);
    const current = await createSchema({ adapter: storage, project: stale }, 'Alpha', {
      now: makeOldDate,
    });

    if (!current.ok) {
      throw new Error('setup');
    }

    const gate = storage.hold('readText', isManifestPath);

    await mount(storage, stale);
    const sheetless = await screen.findByTestId('editor-no-sheet');

    expect(sheetless.getAttribute('data-kind')).toBe('loading');
    expect(sheetless.textContent).toContain('Opening the project…');
    expect(sheetless.textContent).not.toContain('Opening the diagram…');
    expect(within(screen.getByRole('banner')).getByTestId('btn-settings')).toBeTruthy();
    expect(within(screen.getByRole('banner')).getByTestId('btn-back')).toBeTruthy();
    expect(screen.queryByTestId('create-first-schema')).toBeNull();
    expect(screen.queryByTestId('schema-list')).toBeNull();
    gate.release();
    await screen.findByTestId('title-block');
  });

  it('shows the failure, not an empty project, when project.json cannot be read', async () => {
    const storage = createScriptedStorage();
    const stale = await makeProject(storage, ['Alpha']);

    failManifestReads(storage);
    await mount(storage, stale);
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Check that the file is in place and readable. File: /p/chat/project.json',
    );
    expect(screen.getByTestId('editor-no-sheet').getAttribute('data-kind')).toBe('failed');
    const failedBar = within(screen.getByRole('banner'));

    expect(failedBar.getByTestId('btn-back')).toBeTruthy();
    expect(failedBar.getByTestId('btn-settings')).toBeTruthy();
    expect(failedBar.queryByTestId('btn-save')).toBeNull();
    expect(screen.queryByTestId('create-first-schema')).toBeNull();
    expect(screen.queryByText('No diagrams in this project yet')).toBeNull();
    expect(screen.queryByTestId('schema-list')).toBeNull();
  });

  it('shows a damaged project.json as damaged', async () => {
    const storage = createScriptedStorage();
    const stale = await makeProject(storage, ['Alpha']);

    await storage.writeText('/p/chat/project.json', '{ not json');
    await mount(storage, stale);
    expect((await screen.findByRole('alert')).textContent).toContain('The file is damaged');
    expect(screen.queryByTestId('create-first-schema')).toBeNull();
  });

  it('survives the double mount of StrictMode: one list, no second sheet', async () => {
    const storage = createScriptedStorage();
    const project = await makeProject(storage, ['Alpha']);

    render(
      <StrictMode>
        <Host
          storage={storage}
          project={project}
          autosave={true}
          onBack={ignoreCall}
          onSettings={ignoreCall}
        />
      </StrictMode>,
    );
    await screen.findByTestId('title-block');
    expect(screen.getAllByTestId('schema-item')).toHaveLength(1);
    expect(screen.getAllByTestId('title-block')).toHaveLength(1);
  });

  it('lets the user go back while the read runs and after it failed', async () => {
    const storage = createScriptedStorage();
    const stale = await makeProject(storage, ['Alpha']);

    failManifestReads(storage);
    const onBack = vi.fn();

    render(
      <Host
        storage={storage}
        project={stale}
        autosave={true}
        onBack={onBack}
        onSettings={ignoreCall}
      />,
    );
    await screen.findByRole('alert');
    const user = userEvent.setup();

    await user.click(screen.getByTestId('btn-back'));
    expect(onBack).toHaveBeenCalledTimes(1);
    await user.click(screen.getByTestId('no-session-back'));
    expect(onBack).toHaveBeenCalledTimes(2);
  });
});

describe('EditorScreen: the frame without a sheet (UX-07)', () => {
  const noEditButtons = () => {
    for (const id of ['btn-undo', 'btn-redo', 'btn-save', 'btn-export']) {
      expect(screen.queryByTestId(id)).toBeNull();
    }
  };

  it('an empty project has the bar with the project name and Settings, and no edit buttons', async () => {
    const { user } = await open([]);
    const bar = within(screen.getByRole('banner'));

    expect(bar.getByTestId('btn-back').textContent).toContain('Chat');
    expect(bar.getByRole('button', { name: /Back to projects/ })).toBeTruthy();
    expect(bar.getByRole('heading', { level: 1 }).textContent).toBe('Chat');
    expect(screen.getByTestId('editor-no-sheet').getAttribute('data-kind')).toBe('empty');
    noEditButtons();
    expect(bar.getByTestId('btn-back').querySelector('[data-icon="chevron-down"]')).toBeNull();
    expect(bar.getByTestId('btn-back').querySelector('[data-icon="arrow-left"]')).not.toBeNull();
    await user.click(bar.getByTestId('btn-settings'));
  });

  it('puts the focus on the project button, not on the body', async () => {
    await open([]);
    expect(document.activeElement).toBe(screen.getByTestId('btn-back'));
  });

  it('a kept file is told by a yellow bar with no schema open too (SSD-790)', async () => {
    const user = userEvent.setup();
    const { storage, project } = await open(['Alpha', 'Beta']);
    const [first, second] = project.manifest.schemas.map((entry) =>
      storage.join(project.dir, entry.file),
    );
    const [textA, textB] = [await storage.readText(first!), await storage.readText(second!)];

    await storage.writeText(first!, textB);
    await storage.writeText(second!, textA);

    await user.click(screen.getAllByRole('button', { name: 'Delete diagram' })[0]!);
    await user.click(screen.getByRole('button', { name: /^delete$/i }));

    await waitFor(() =>
      expect(screen.getByTestId('editor-no-sheet').getAttribute('data-kind')).toBe('none-open'),
    );
    const bars = screen.getByTestId('warning-bars');

    expect(bars.textContent).toContain('it holds the diagram “Beta”');
    expect(screen.queryByText(/Could not open/)).toBeNull();
    await user.click(within(bars).getByRole('button'));
    expect(bars.textContent).toBe('');
  });

  it('schemas exist but none could be opened: the bar stays', async () => {
    const storage = createScriptedStorage();
    const project = await makeProject(storage, ['Alpha']);

    storage.failOn('readText', {
      match: isSchemaFile,
      times: Infinity,
      error: new Error('disk gone'),
    });
    render(
      <Host
        storage={storage}
        project={project}
        autosave={true}
        onBack={ignoreCall}
        onSettings={ignoreCall}
      />,
    );
    await waitFor(() =>
      expect(screen.getByTestId('editor-no-sheet').getAttribute('data-kind')).toBe('none-open'),
    );
    const bar = within(screen.getByRole('banner'));

    expect(bar.getByTestId('btn-back').textContent).toContain('Chat');
    expect(bar.getByTestId('btn-settings')).toBeTruthy();
    noEditButtons();
  });

  it('names the sidebars and has exactly one h1 with the sheet open', async () => {
    await open();
    expect(screen.getByRole('complementary', { name: 'Project diagrams' })).toBeTruthy();
    expect(screen.getByRole('complementary', { name: 'Properties' })).toBeTruthy();
    const headings = screen.getAllByRole('heading', { level: 1 });

    expect(headings).toHaveLength(1);
    expect(headings[0]?.textContent).toBe('Diagram “Alpha”, project “Chat”');
  });
});

describe('EditorScreen: assembly', () => {
  it('puts the panels, the sheet and the title block on the screen', async () => {
    await open();
    expect(screen.getByTestId('btn-save')).toBeTruthy();
    expect(screen.getByTestId('save-status').getAttribute('data-state')).toBe('saved');
    expect(screen.getAllByTestId('schema-item')).toHaveLength(2);
    expect(screen.getAllByTestId('palette-item')).toHaveLength(8);
    expect(screen.getByTestId('canvas')).toBeTruthy();
    expect(screen.getByTestId('inspector')).toBeTruthy();
    expect(screen.getByTestId('title-block-sheet').textContent).toBe('1 of 2');
    expect(activeName()).toBe('Alpha');
  });

  it('shows an added node in the counter and the dirty state', async () => {
    const { user } = await open(['Alpha'], { isAutosaveOn: false });

    await addNode(user);
    expect(nodeCount()).toBe('1 node');
    expect(screen.getByTestId('save-status').getAttribute('data-state')).toBe('dirty');
  });
});

describe('EditorScreen: switching schemas (decision 1)', () => {
  it('flushes the old schema before it reads the next one', async () => {
    const { storage, project, user } = await open(['Alpha', 'Beta'], { isAutosaveOn: true });

    await addNode(user);
    storage.log.length = 0;
    await user.click(within(item('Beta')).getByRole('button', { name: 'Beta' }));
    await waitFor(() => expect(activeName()).toBe('Beta'));
    const write = indexOfLog(storage, 'writeText', 'alpha');
    const read = indexOfLog(storage, 'readText', 'beta');

    expect(write).toBeGreaterThanOrEqual(0);
    expect(read).toBeGreaterThan(write);
    expect(await nodesInSchemaFile(storage, project, 'alpha')).toBe(1);
  });

  it('does not lose unsaved changes with autosave off', async () => {
    const { storage, user } = await open(['Alpha', 'Beta'], { isAutosaveOn: false });

    await addNode(user);
    // Nothing was written yet: the switch itself has to do it
    expect(
      storage.log.some((call) => call.op === 'writeText' && call.path.endsWith(fileOf('alpha'))),
    ).toBe(false);
    await user.click(within(item('Beta')).getByRole('button', { name: 'Beta' }));
    await answer(user, 'save');
    await waitFor(() => expect(activeName()).toBe('Beta'));
    expect(nodeCount()).toBe('0 nodes');
    await user.click(within(item('Alpha')).getByRole('button', { name: 'Alpha' }));
    await waitFor(() => expect(activeName()).toBe('Alpha'));
    expect(nodeCount()).toBe('1 node');
  });

  it('stays on the current schema and says so when the write fails', async () => {
    const { storage, user } = await open(['Alpha', 'Beta'], { isAutosaveOn: false });

    await addNode(user);
    failSchemaWrites(storage);
    storage.log.length = 0;
    await user.click(within(item('Beta')).getByRole('button', { name: 'Beta' }));
    await answer(user, 'save');
    await screen.findByText(/Unsaved changes could not be saved/);
    expect(screen.getAllByRole('alert').length).toBeGreaterThan(0);
    expect(activeName()).toBe('Alpha');
    expect(nodeCount()).toBe('1 node');
    expect(indexOfLog(storage, 'readText', 'beta')).toBe(-1);
  });

  it('gives every schema its own history', async () => {
    const { user } = await open(['Alpha', 'Beta'], { isAutosaveOn: true });

    await addNode(user);
    expect(screen.getByTestId('btn-undo').getAttribute('aria-disabled')).toBeNull();
    await user.click(within(item('Beta')).getByRole('button', { name: 'Beta' }));
    await waitFor(() => expect(activeName()).toBe('Beta'));
    expect(screen.getByTestId('btn-undo').getAttribute('aria-disabled')).toBe('true');
    await user.click(within(item('Alpha')).getByRole('button', { name: 'Alpha' }));
    await waitFor(() => expect(activeName()).toBe('Alpha'));
    expect(nodeCount()).toBe('1 node');
    expect(screen.getByTestId('btn-undo').getAttribute('aria-disabled')).toBe('true');
  });
});

describe('EditorScreen: leaving (decision 2)', () => {
  it('saves before it goes back to the projects', async () => {
    const { storage, project, user, onBack } = await open(['Alpha'], { isAutosaveOn: false });

    await addNode(user);
    await user.click(screen.getByRole('button', { name: /Chat/ }));
    await answer(user, 'save');
    await waitFor(() => expect(onBack).toHaveBeenCalledTimes(1));
    expect(await nodesInSchemaFile(storage, project, 'alpha')).toBe(1);
  });

  it('stays and reports when saving fails', async () => {
    const { storage, user, onBack } = await open(['Alpha'], { isAutosaveOn: false });

    await addNode(user);
    failSchemaWrites(storage);
    await user.click(screen.getByRole('button', { name: /Chat/ }));
    await answer(user, 'save');
    await screen.findByText(/Unsaved changes could not be saved/);
    expect(onBack).not.toHaveBeenCalled();
    expect(screen.queryByTestId('leave-dialog')).toBeNull();
  });

  it('goes back at once when nothing is unsaved', async () => {
    const { user, onBack } = await open(['Alpha'], { isAutosaveOn: false });

    await user.click(screen.getByRole('button', { name: /Chat/ }));
    await waitFor(() => expect(onBack).toHaveBeenCalledTimes(1));
  });
});

// The same three answers as at the close of the window: changes that would be lost are asked about.
describe('EditorScreen: the question before the schema is left', () => {
  const writesOf = (storage: TestStorage) =>
    storage.log.filter((call) => call.op === 'writeText').length;

  it('autosave off, an edit, "to the projects": a dialog with three buttons, nothing written, nothing left', async () => {
    const { storage, user, onBack } = await open(['Alpha'], { isAutosaveOn: false });

    await addNode(user);
    await user.click(screen.getByRole('button', { name: /Chat/ }));

    const dialog = await screen.findByTestId('leave-dialog');

    expect(within(dialog).getByText('Save changes?')).toBeTruthy();
    expect(screen.getByTestId('leave-dialog-text').textContent).toBe(
      'Diagram “Alpha” has unsaved changes.',
    );
    expect(
      within(dialog)
        .getAllByRole('button')
        .map((element) => element.textContent),
    ).toEqual(['Cancel', "Don't save", 'Save']);
    expect(onBack).not.toHaveBeenCalled();
    expect(writesOf(storage)).toBe(0);
  });

  it('"Cancel", also Esc: the screen and the edit stay, nothing is written', async () => {
    const { storage, user, onBack } = await open(['Alpha'], { isAutosaveOn: false });

    await addNode(user);
    await user.click(screen.getByRole('button', { name: /Chat/ }));
    await answer(user, 'cancel');
    await waitFor(() => expect(screen.queryByTestId('leave-dialog')).toBeNull());
    expect(nodeCount()).toBe('1 node');

    await user.click(screen.getByRole('button', { name: /Chat/ }));
    await screen.findByTestId('leave-dialog');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByTestId('leave-dialog')).toBeNull());

    expect(onBack).not.toHaveBeenCalled();
    expect(nodeCount()).toBe('1 node');
    expect(screen.getByTestId('save-status').getAttribute('data-state')).toBe('dirty');
    expect(writesOf(storage)).toBe(0);
  });

  it('"Don’t save": leaves, and the disk never gets the edit (also after the screen is gone)', async () => {
    const { storage, project, user, onBack } = await open(['Alpha'], { isAutosaveOn: false });

    await addNode(user);
    await user.click(screen.getByRole('button', { name: /Chat/ }));
    await answer(user, 'discard');
    await waitFor(() => expect(onBack).toHaveBeenCalledTimes(1));
    cleanup();
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(writesOf(storage)).toBe(0);
    expect(await nodesInSchemaFile(storage, project, 'alpha')).toBe(0);
  });

  it('a switch and a new schema ask the same way; "Don’t save" opens the other one without writing', async () => {
    const { storage, user } = await open(['Alpha', 'Beta'], { isAutosaveOn: false });

    await addNode(user);
    await user.click(within(item('Beta')).getByRole('button', { name: 'Beta' }));
    await answer(user, 'discard');
    await waitFor(() => expect(activeName()).toBe('Beta'));
    expect(writesOf(storage)).toBe(0);

    await addNode(user);
    await user.click(screen.getByTestId('create-schema'));
    await user.type(screen.getByLabelText('Diagram name'), 'Gamma{Enter}');
    await screen.findByTestId('leave-dialog');
    await answer(user, 'cancel');
    expect(activeName()).toBe('Beta');
    expect(screen.getAllByTestId('schema-item')).toHaveLength(2);
  });

  it('autosave on, the write failed: the dialog carries the error; "Don’t save" leaves without a retry', async () => {
    const { storage, user, onBack } = await open(['Alpha'], { isAutosaveOn: true });

    await addNode(user);
    failSchemaWrites(storage);
    await user.click(screen.getByRole('button', { name: /Chat/ }));

    const dialog = await screen.findByTestId('leave-dialog');

    expect(within(dialog).getByRole('alert').textContent).toContain('Could not save the diagram');
    expect(screen.queryByText(/Unsaved changes could not be saved/)).toBeNull();
    expect(onBack).not.toHaveBeenCalled();

    // Every call is logged at its start, also a failing one: a retry would show
    const before = writesOf(storage);

    await answer(user, 'discard');
    await waitFor(() => expect(onBack).toHaveBeenCalledTimes(1));
    cleanup();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(writesOf(storage)).toBe(before);
  });

  it('autosave on, the write works: no question, it saves and leaves', async () => {
    const { user, onBack } = await open(['Alpha'], { isAutosaveOn: true });

    await addNode(user);
    await user.click(screen.getByRole('button', { name: /Chat/ }));
    await waitFor(() => expect(onBack).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId('leave-dialog')).toBeNull();
  });

  it('a window close while the question is open closes the question and leaves the guard to ask', async () => {
    const { user, onBack } = await open(['Alpha'], { isAutosaveOn: false });

    await addNode(user);
    await user.click(screen.getByRole('button', { name: /Chat/ }));
    await screen.findByTestId('leave-dialog');

    await act(async () => {
      await registry.work?.flush();
    });

    expect(screen.queryByTestId('leave-dialog')).toBeNull();
    expect(onBack).not.toHaveBeenCalled();
    expect(registry.work?.hasUnsavedChanges()).toBe(true);
  });
});

describe('EditorScreen: the screen goes away with unsaved changes', () => {
  /** The node count of the schema file as the storage holds it (not the editor state). */
  const nodesInFile = async (storage: TestStorage, project: Project) => {
    const path = storage.join(project.dir, project.manifest.schemas[0]!.file);
    const file = await storage.readText(path);

    return (JSON.parse(file) as { nodes: unknown[] }).nodes.length;
  };

  /** Same contract as `ScreenBoundary` (`features` may not import `app`): an error panel with a way back. */
  class Boundary extends Component<
    { children: ReactNode; onBack(): void },
    { hasFailed: boolean }
  > {
    override state = { hasFailed: false };
    static getDerivedStateFromError() {
      return { hasFailed: true };
    }
    override render() {
      if (!this.state.hasFailed) {
        return this.props.children;
      }

      return (
        <main role="alert">
          <button onClick={this.props.onBack}>to projects</button>
        </main>
      );
    }
  }

  const schemaWrites = (storage: TestStorage) =>
    storage.log.filter((call) => call.op === 'writeText' && isSchemaFile(call.path));

  it('writes them with autosave on', async () => {
    const { storage, project, user } = await open(['Alpha'], { isAutosaveOn: true });

    await addNode(user);
    cleanup(); // Well before the autosave timer
    await waitFor(() => expect(schemaWrites(storage)).toHaveLength(1));
    expect(await nodesInFile(storage, project)).toBe(1);
  });

  it('writes nothing with autosave off', async () => {
    const { storage, project } = await open(['Alpha'], { isAutosaveOn: false });

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

    try {
      // Not userEvent: its waits run on the timers that are faked here
      fireEvent.keyDown(
        screen
          .getAllByTestId('palette-item')
          .find((element) => element.getAttribute('data-node-type') === 'service')!,
        { key: 'Enter' },
      );
      expect(nodeCount()).toBe('1 node');
      cleanup();
      // Well past the autosave delay: a timer that outlived the screen would have written by now
      await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS * 5);
    } finally {
      vi.useRealTimers();
    }

    expect(schemaWrites(storage)).toEqual([]);
    expect(await nodesInFile(storage, project)).toBe(0);
  });

  it('writes them when the screen fails and the user goes to the projects (autosave on)', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const storage = createScriptedStorage();
    const project = await makeProject(storage, ['Alpha']);
    const onBack = vi.fn();

    render(
      <Boundary onBack={onBack}>
        <Host
          storage={storage}
          project={project}
          autosave={true}
          onBack={ignoreCall}
          onSettings={ignoreCall}
        />
      </Boundary>,
    );
    await screen.findByTestId('title-block');
    storage.log.length = 0;
    probe.shouldCrashOnNodes = true;

    try {
      await addNode(userEvent.setup());
      await screen.findByRole('alert');
      await userEvent.setup().click(screen.getByRole('button', { name: 'to projects' }));
      expect(onBack).toHaveBeenCalledTimes(1);
      await waitFor(() => expect(schemaWrites(storage)).toHaveLength(1));
      expect(await nodesInFile(storage, project)).toBe(1);
    } finally {
      probe.shouldCrashOnNodes = false;
      errors.mockRestore();
    }
  });
});

describe('EditorScreen: the screen goes away while a write is running', () => {
  const nodesOnDisk = async (storage: TestStorage, project: Project) => {
    const path = storage.join(project.dir, project.manifest.schemas[0]!.file);

    return (JSON.parse(await storage.readText(path)) as { nodes: unknown[] }).nodes.length;
  };

  const schemaWrites = (storage: TestStorage) =>
    storage.log.filter((call) => call.op === 'writeText' && isSchemaFile(call.path));

  /** The autosave timer fires and the (held) write of the first edit starts. */
  async function startHeldWrite(held: HeldCall) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, AUTOSAVE_DELAY_MS + 200));
    });

    await held.reached;
  }

  it('edit A, write A running, edit B, unmount: both are on the disk (autosave on)', async () => {
    const { storage, project, user } = await open(['Alpha'], { isAutosaveOn: true });
    const held = storage.hold('writeText', isSchemaFile);

    await addNode(user);
    await startHeldWrite(held);
    await addNode(user);
    cleanup();
    held.release();
    await waitFor(async () => expect(await nodesOnDisk(storage, project)).toBe(2));
    expect(schemaWrites(storage)).toHaveLength(2);
  });

  it('the final write fails: the error is reported, not lost', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});

    try {
      const { storage, project, user } = await open(['Alpha'], { isAutosaveOn: true });

      await addNode(user);
      failSchemaWrites(storage);
      cleanup();
      await waitFor(() =>
        expect(errors).toHaveBeenCalledWith(
          'The final save of the schema failed',
          expect.objectContaining({ name: 'ProjectOpError' }),
        ),
      );
      expect(await nodesOnDisk(storage, project)).toBe(0);
    } finally {
      errors.mockRestore();
    }
  });

  it('autosave off: as before, a running write ends and nothing more is written', async () => {
    const { storage, project, user } = await open(['Alpha'], { isAutosaveOn: false });
    const held = storage.hold('writeText', isSchemaFile);

    await addNode(user);
    void registry.work!.save();
    await held.reached;
    await addNode(user);
    cleanup();
    held.release();

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, AUTOSAVE_DELAY_MS + 200));
    });

    expect(schemaWrites(storage)).toHaveLength(1);
    expect(await nodesOnDisk(storage, project)).toBe(1);
  });
});

describe('EditorScreen: unsaved work for the close guard of the window', () => {
  it('registers one stable object that sees the unsaved changes and writes them', async () => {
    const { storage, project, user } = await open(['Alpha'], { isAutosaveOn: false });
    const work = registry.work!;

    expect(work).not.toBeNull();
    expect(work.hasUnsavedChanges()).toBe(false);
    await addNode(user);
    expect(work.hasUnsavedChanges()).toBe(true);
    storage.log.length = 0;
    await work.flush();
    expect(work.hasUnsavedChanges()).toBe(true);
    expect(await nodesInSchemaFile(storage, project, 'alpha')).toBe(0);
    await work.save();
    expect(work.hasUnsavedChanges()).toBe(false);
    expect(await nodesInSchemaFile(storage, project, 'alpha')).toBe(1);
    expect(registry.calls.filter((call) => call !== null)).toEqual([work]);
  });

  it('reports the error of a failed write', async () => {
    const { storage, user } = await open(['Alpha'], { isAutosaveOn: false });

    await addNode(user);
    failSchemaWrites(storage);
    await registry.work!.save();
    expect(registry.work!.hasUnsavedChanges()).toBe(true);
    expect(registry.work!.lastError()).toBeInstanceOf(Error);
  });

  it('after a switch of the schema the same object answers for the new schema', async () => {
    const { storage, project, user } = await open(['Alpha', 'Beta'], { isAutosaveOn: false });
    const work = registry.work!;

    await user.click(within(item('Beta')).getByRole('button', { name: 'Beta' }));
    await waitFor(() => expect(activeName()).toBe('Beta'));
    expect(registry.work).toBe(work);
    expect(work.hasUnsavedChanges()).toBe(false);
    await addNode(user);
    expect(work.hasUnsavedChanges()).toBe(true);
    storage.log.length = 0;
    await work.save();
    expect(await nodesInSchemaFile(storage, project, 'beta')).toBe(1);
    expect(await nodesInSchemaFile(storage, project, 'alpha')).toBe(0);
    expect(indexOfLog(storage, 'writeText', 'alpha')).toBe(-1);
  });

  it('with autosave on, flush waits for the write', async () => {
    const { storage, project, user } = await open(['Alpha'], { isAutosaveOn: true });

    await addNode(user);
    storage.log.length = 0;
    await registry.work!.flush();
    expect(registry.work!.hasUnsavedChanges()).toBe(false);
    expect(await nodesInSchemaFile(storage, project, 'alpha')).toBe(1);
  });

  it('takes the registration back when the screen goes away', async () => {
    await open(['Alpha'], { isAutosaveOn: true });
    expect(registry.work).not.toBeNull();
    cleanup();
    expect(registry.work).toBeNull();
  });
});

describe('EditorScreen: creating, renaming, deleting', () => {
  async function remove(user: ReturnType<typeof userEvent.setup>, name: string) {
    await user.click(within(item(name)).getByRole('button', { name: 'Delete diagram' }));
    await user.click(await screen.findByRole('button', { name: 'Delete' }));
  }

  it('opens the next schema when the active one is deleted', async () => {
    const { user } = await open(['Alpha', 'Beta', 'Gamma'], { isAutosaveOn: true });

    await user.click(within(item('Beta')).getByRole('button', { name: 'Beta' }));
    await waitFor(() => expect(activeName()).toBe('Beta'));
    await remove(user, 'Beta');
    await waitFor(() => expect(screen.getAllByTestId('schema-item')).toHaveLength(2));
    expect(activeName()).toBe('Gamma');
    expect(screen.getByTestId('title-block-sheet').textContent).toBe('2 of 2');
  });

  it('opens the previous schema when the last one is deleted', async () => {
    const { user } = await open(['Alpha', 'Beta'], { isAutosaveOn: true });

    await user.click(within(item('Beta')).getByRole('button', { name: 'Beta' }));
    await waitFor(() => expect(activeName()).toBe('Beta'));
    await remove(user, 'Beta');
    await waitFor(() => expect(screen.getAllByTestId('schema-item')).toHaveLength(1));
    expect(activeName()).toBe('Alpha');
  });

  it('keeps the open schema when another one is deleted', async () => {
    const { user } = await open(['Alpha', 'Beta'], { isAutosaveOn: true });

    await remove(user, 'Beta');
    await waitFor(() => expect(screen.getAllByTestId('schema-item')).toHaveLength(1));
    expect(activeName()).toBe('Alpha');
  });

  it('invites to create a first schema when the last one is deleted, and opens it', async () => {
    const { user } = await open(['Alpha'], { isAutosaveOn: true });

    await remove(user, 'Alpha');
    const create = await screen.findByTestId('create-first-schema');

    expect(screen.queryByTestId('title-block')).toBeNull();
    await user.click(create);
    await screen.findByTestId('title-block');
    expect(activeName()).toBe('Diagram 1');
  });

  it('shows the invitation for a project that has no schemas', async () => {
    await open([]);
    expect(screen.getByText('No diagrams in this project yet')).toBeTruthy();
    expect(screen.getByTestId('create-first-schema')).toBeTruthy();
    expect(screen.queryByTestId('canvas')).toBeNull();
    expect(screen.queryByTestId('title-block')).toBeNull();
  });

  it('creates a schema from the list and opens it', async () => {
    const { user } = await open(['Alpha'], { isAutosaveOn: true });

    await user.click(screen.getByTestId('create-schema'));
    await user.keyboard('Beta{Enter}');
    await waitFor(() => expect(activeName()).toBe('Beta'));
    expect(screen.getByTestId('title-block-sheet').textContent).toBe('2 of 2');
  });

  it('saves the open schema before it creates a new one (autosave off)', async () => {
    const { storage, user } = await open(['Alpha'], { isAutosaveOn: false });

    await addNode(user);
    await user.click(screen.getByTestId('create-schema'));
    await user.keyboard('Beta{Enter}');
    await answer(user, 'save');
    await waitFor(() => expect(activeName()).toBe('Beta'));
    const saved = JSON.parse(await storage.readText('/p/chat/schemas/alpha.json'));

    expect(saved.nodes).toHaveLength(1);
    expect(screen.getByTestId('title-block-sheet').textContent).toBe('2 of 2');
  });

  it('creates nothing and stays when the open schema cannot be saved first', async () => {
    const { storage, user } = await open(['Alpha'], { isAutosaveOn: false });

    await addNode(user);
    failSchemaWrites(storage);
    await user.click(screen.getByTestId('create-schema'));
    await user.keyboard('Beta{Enter}');
    await answer(user, 'save');
    const message = await screen.findByText(/Unsaved changes could not be saved/);

    expect(message.closest('[role="alert"]')).not.toBeNull();
    expect(activeName()).toBe('Alpha');
    expect(nodeCount()).toBe('1 node');
    const manifest = JSON.parse(await storage.readText('/p/chat/project.json'));

    expect(manifest.schemas.map((schema: { name: string }) => schema.name)).toEqual(['Alpha']);
    expect(screen.getAllByTestId('schema-item')).toHaveLength(1);
  });

  it('shows the new name and a new date in the stamp after a rename', async () => {
    const { user } = await open(['Alpha', 'Beta'], { isAutosaveOn: true });

    expect(screen.getByTestId('title-block-schema').textContent).toBe('Alpha');
    expect(screen.getByTestId('title-block-modified').textContent).toBe('January 2, 2020');
    await user.click(within(item('Alpha')).getByRole('button', { name: 'Rename' }));
    const field = screen.getByLabelText('Diagram name');

    await user.clear(field);
    await user.type(field, 'Overview{Enter}');
    await waitFor(() =>
      expect(screen.getByTestId('title-block-schema').textContent).toBe('Overview'),
    );
    expect(screen.getByTestId('title-block-modified').textContent).not.toBe('January 2, 2020');
    expect(screen.getByText('Overview', { selector: 'header span' })).toBeTruthy();
  });

  it('does not take the old name back when an unsaved schema is saved after a rename', async () => {
    const { storage, user } = await open(['Alpha'], { isAutosaveOn: false });

    await addNode(user);
    await user.click(within(item('Alpha')).getByRole('button', { name: 'Rename' }));
    const field = screen.getByLabelText('Diagram name');

    await user.clear(field);
    await user.type(field, 'Overview{Enter}');
    await waitFor(() =>
      expect(screen.getByTestId('title-block-schema').textContent).toBe('Overview'),
    );
    await user.click(screen.getByTestId('btn-save'));
    await waitFor(() =>
      expect(screen.getByTestId('save-status').getAttribute('data-state')).toBe('saved'),
    );
    const files = await storage.list('/p/chat/schemas');
    const text = await storage.readText(`/p/chat/schemas/${files[0]?.name}`);

    expect(JSON.parse(text).name).toBe('Overview');
    expect(JSON.parse(text).nodes).toHaveLength(1);
    expect(screen.getByTestId('title-block-schema').textContent).toBe('Overview');
  });
});

describe('EditorScreen: the date in the stamp', () => {
  const renderProject = (storage: TestStorage, project: Project) =>
    render(
      <Host
        storage={storage}
        project={project}
        autosave={false}
        onBack={vi.fn()}
        onSettings={vi.fn()}
      />,
    );

  it('saving schema A leaves the date of schema B alone', async () => {
    const storage = createScriptedStorage();
    const created = await createProject(
      storage,
      { root: '/p', name: 'Chat' },
      { now: makeOldDate },
    );

    if (!created.ok) {
      throw new Error('setup');
    }

    const firstResult = await createSchema({ adapter: storage, project: created.value }, 'Alpha', {
      now: makeOldDate,
    });

    if (!firstResult.ok) {
      throw new Error('setup');
    }

    const secondResult = await createSchema(
      { adapter: storage, project: firstResult.value.project },
      'Beta',
      {
        now: () => new Date(2021, 2, 5, 12),
      },
    );

    if (!secondResult.ok) {
      throw new Error('setup');
    }

    renderProject(storage, secondResult.value.project);
    await screen.findByTestId('title-block');
    const user = userEvent.setup();

    expect(screen.getByTestId('title-block-schema').textContent).toBe('Alpha');
    expect(screen.getByTestId('title-block-modified').textContent).toBe('January 2, 2020');
    await addNode(user);
    await user.click(screen.getByTestId('btn-save'));
    await waitFor(() =>
      expect(screen.getByTestId('save-status').getAttribute('data-state')).toBe('saved'),
    );
    expect(screen.getByTestId('title-block-modified').textContent).not.toBe('January 2, 2020');

    await user.click(within(item('Beta')).getByRole('button', { name: 'Beta' }));
    await waitFor(() => expect(screen.getByTestId('title-block-schema').textContent).toBe('Beta'));
    expect(screen.getByTestId('title-block-modified').textContent).toBe('March 5, 2021');
  });

  it('a project written before the field existed shows the date of the project', async () => {
    const storage = createScriptedStorage();
    const created = await createProject(
      storage,
      { root: '/p', name: 'Chat' },
      { now: makeOldDate },
    );

    if (!created.ok) {
      throw new Error('setup');
    }

    const result = await createSchema({ adapter: storage, project: created.value }, 'Alpha', {
      now: makeOldDate,
    });

    if (!result.ok) {
      throw new Error('setup');
    }

    const manifest = JSON.parse(await storage.readText('/p/chat/project.json'));

    manifest.updatedAt = '2019-07-04T12:00:00.000Z';

    for (const entry of manifest.schemas) {
      delete entry.updatedAt;
    }

    await storage.writeText('/p/chat/project.json', JSON.stringify(manifest));
    const opened = await openProject(storage, '/p/chat');

    if (!opened.ok) {
      throw new Error('setup');
    }

    renderProject(storage, opened.value);

    await screen.findByTestId('title-block');
    expect(screen.getByTestId('title-block-modified').textContent).toBe('July 4, 2019');
  });
});

describe('EditorScreen: messages', () => {
  it('tells the user when the sheet rejects a command', async () => {
    await open(['Alpha']);
    expect(screen.queryByRole('alert')).toBeNull();
    act(() => probe.props.onCommandRejected?.(new ModelError('empty_name', 'x')));
    expect((await screen.findByRole('alert')).textContent).toContain('the name must not be empty');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('tells the user when the write of the schema fails', async () => {
    const { storage, user } = await open(['Alpha'], { isAutosaveOn: false });

    await addNode(user);
    failSchemaWrites(storage);
    await user.click(screen.getByTestId('btn-save'));
    await waitFor(() =>
      expect(screen.getByTestId('save-status').getAttribute('data-state')).toBe('error'),
    );
    expect((await screen.findByRole('alert')).textContent).toContain('Could not save the diagram');
    expect(nodeCount()).toBe('1 node');
  });

  it('says which schema could not be opened and stays on the current one', async () => {
    const { storage, user } = await open(['Alpha', 'Beta']);

    await storage.writeText('/p/chat/schemas/beta.json', '{ not json');
    await user.click(within(item('Beta')).getByRole('button', { name: 'Beta' }));
    expect((await screen.findByRole('alert')).textContent).toContain('“Beta”');
    expect(activeName()).toBe('Alpha');
  });
});

describe('EditorScreen: autosave switch', () => {
  it('writes at once after it is switched on, not when an old timer fires', async () => {
    const { storage, project, user, onSettings } = await open(['Alpha'], { isAutosaveOn: false });

    await addNode(user);
    storage.log.length = 0;

    // The autosave timer of the edit fires with autosave off and writes nothing
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, AUTOSAVE_DELAY_MS + 200));
    });

    expect(storage.log).toEqual([]);
    expect(screen.getByTestId('save-status').getAttribute('data-state')).toBe('dirty');

    await user.click(screen.getByTestId('autosave-switch'));
    expect(onSettings).toHaveBeenCalledWith(expect.objectContaining({ autosave: true }));
    await waitFor(() =>
      expect(screen.getByTestId('save-status').getAttribute('data-state')).toBe('saved'),
    );
    expect(await nodesInSchemaFile(storage, project, 'alpha')).toBe(1);
  });
});

describe('EditorScreen: shortcuts (decision 5)', () => {
  const key = (init: KeyboardEventInit, target: Element = document.body) =>
    fireEvent.keyDown(target, init);

  function pressOnPage(init: KeyboardEventInit) {
    const isDefaultKept = key(init);

    return { isDefaultKept, nodes: nodeCount() };
  }

  it('undo, redo and save work with the focus outside a field', async () => {
    const { storage, project, user } = await open(['Alpha'], { isAutosaveOn: false });

    await addNode(user);
    (document.activeElement as HTMLElement).blur();
    expect(nodeCount()).toBe('1 node');

    const undone = { isDefaultKept: false, nodes: '0 nodes' };
    const redone = { isDefaultKept: false, nodes: '1 node' };

    expect(pressOnPage({ key: 'z', ctrlKey: true })).toEqual(undone);
    expect(pressOnPage({ key: 'z', metaKey: true, shiftKey: true })).toEqual(redone);
    expect(pressOnPage({ key: 'z', ctrlKey: true })).toEqual(undone);
    expect(pressOnPage({ key: 'Z', ctrlKey: true, shiftKey: true })).toEqual(redone);

    storage.log.length = 0;
    expect(key({ key: 's', ctrlKey: true })).toBe(false);
    await waitFor(() =>
      expect(screen.getByTestId('save-status').getAttribute('data-state')).toBe('saved'),
    );
    expect(await nodesInSchemaFile(storage, project, 'alpha')).toBe(1);
  });

  it('leaves undo and redo to the field, but still saves, while the focus is in a field', async () => {
    const { storage, project, user } = await open(['Alpha'], { isAutosaveOn: false });

    await addNode(user);
    await user.click(screen.getByTestId('canvas-node'));
    const field = screen.getByTestId('inspector-name');

    field.focus();

    expect(key({ key: 'z', ctrlKey: true }, field)).toBe(true);
    expect(key({ key: 'z', metaKey: true, shiftKey: true }, field)).toBe(true);
    expect(nodeCount()).toBe('1 node');
    const description = screen.getByTestId('inspector-description');

    expect(key({ key: 'z', ctrlKey: true }, description)).toBe(true);
    expect(nodeCount()).toBe('1 node');
    expect(screen.getByTestId('btn-undo').getAttribute('aria-disabled')).toBeNull();

    storage.log.length = 0;
    expect(key({ key: 's', ctrlKey: true }, field)).toBe(false);
    await waitFor(() =>
      expect(screen.getByTestId('save-status').getAttribute('data-state')).toBe('saved'),
    );
    expect(await nodesInSchemaFile(storage, project, 'alpha')).toBe(1);
  });

  it('saves the text typed into the properties field right before Ctrl+S', async () => {
    const { storage, user } = await open(['Alpha'], { isAutosaveOn: false });

    await addNode(user);
    await user.click(screen.getByTestId('canvas-node'));
    const field = screen.getByTestId('inspector-name');

    await user.clear(field);
    await user.type(field, 'Chat Server');
    // The field still has the focus: no blur has happened
    expect(document.activeElement).toBe(field);
    await user.keyboard('{Control>}s{/Control}');
    await waitFor(() =>
      expect(screen.getByTestId('save-status').getAttribute('data-state')).toBe('saved'),
    );
    const files = await storage.list('/p/chat/schemas');
    const saved = JSON.parse(await storage.readText(`/p/chat/schemas/${files[0]?.name}`));

    expect(saved.nodes.map((node: { name: string }) => node.name)).toEqual(['Chat Server']);
  });
});
