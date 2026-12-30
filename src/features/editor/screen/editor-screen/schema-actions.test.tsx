import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Project } from '@/common/types/storage/projects/project';
import { AUTOSAVE_DELAY_MS } from '@/editor';
import { initI18n } from '@/i18n';
import { ModelError } from '@/model/ops';
import { createProject, createSchema, openProject } from '@/storage/projects';
import { createScriptedStorage } from '@/storage/testing/scripted-storage';
import { makeOldDate } from '@/storage/testing/clock';
import {
  type TestStorage,
  failSchemaWrites,
  item,
  activeName,
  nodeCount,
  nodesInSchemaFile,
  answer,
  addNode,
  forgetScreen,
  Host,
  open,
} from './testing/opened-screen';
import { probe } from './testing/node-canvas';

vi.mock('@/canvas', async (original) =>
  (await import('./testing/node-canvas')).nodeCanvas(await original()),
);

beforeAll(() => initI18n('en'));

beforeEach(forgetScreen);

afterEach(cleanup);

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
