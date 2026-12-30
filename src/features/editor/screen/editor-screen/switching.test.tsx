import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initI18n } from '@/i18n';
import {
  registry,
  type TestStorage,
  failSchemaWrites,
  item,
  activeName,
  nodeCount,
  fileOf,
  indexOfLog,
  nodesInSchemaFile,
  answer,
  addNode,
  forgetScreen,
  open,
} from './testing/opened-screen';

vi.mock('@/canvas', async (original) =>
  (await import('./testing/node-canvas')).nodeCanvas(await original()),
);

beforeAll(() => initI18n('en'));

beforeEach(forgetScreen);

afterEach(cleanup);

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
