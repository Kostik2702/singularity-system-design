import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Project } from '@/common/types/storage/projects/project';
import { initI18n } from '@/i18n';
import { createSchema } from '@/storage/projects';
import { createScriptedStorage } from '@/storage/testing/scripted-storage';
import { makeOldDate } from '@/storage/testing/clock';
import { isManifestPath } from '@/storage/testing/paths';
import { ignoreCall } from '@/features/editor/test-support';
import {
  type TestStorage,
  isSchemaFile,
  makeProject,
  activeName,
  nodeCount,
  addNode,
  forgetScreen,
  Host,
  open,
} from './testing/opened-screen';

vi.mock('@/canvas', async (original) =>
  (await import('./testing/node-canvas')).nodeCanvas(await original()),
);

beforeAll(() => initI18n('en'));

beforeEach(forgetScreen);

afterEach(cleanup);

/** Every read of `project.json` from now on refuses. */
function failManifestReads(storage: TestStorage) {
  storage.failOn('readText', {
    match: isManifestPath,
    times: Infinity,
    error: new Error('disk gone'),
  });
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

describe('EditorScreen: the frame without a sheet', () => {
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

  it('a kept file is told by a yellow bar with no schema open too', async () => {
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
