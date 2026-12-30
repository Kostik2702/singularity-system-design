import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Component, type ReactNode } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Project } from '@/common/types/storage/projects/project';
import { AUTOSAVE_DELAY_MS } from '@/editor';
import { initI18n } from '@/i18n';
import { type HeldCall, createScriptedStorage } from '@/storage/testing/scripted-storage';
import { ignoreCall } from '@/features/editor/test-support';
import {
  registry,
  type TestStorage,
  isSchemaFile,
  failSchemaWrites,
  makeProject,
  item,
  activeName,
  nodeCount,
  indexOfLog,
  nodesInSchemaFile,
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
