import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryStorage } from '../../../storage/adapters/memory/memory-storage';
import {
  createProject,
  createSchema,
  loadSchema,
  openProject,
  type Project,
} from '../../../storage/projects';
import { useEditorSession } from './use-editor-session';

afterEach(cleanup);

/** A promise settled by the test, so that the order of events is decided by it and not by a timer. */
function deferred() {
  let release = () => {};
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

/** Lets everything that is ready to run in microtasks run; nothing else (no timers). */
async function drain() {
  await act(async () => {
    for (let i = 0; i < 50; i += 1) await Promise.resolve();
  });
}

/** The write of `project.json` can be held: a rename or a creation is "schema file, then manifest". */
class GatedStorage extends MemoryStorage {
  private gate: { reached: () => void; open: Promise<void> } | null = null;

  /** From now on the next write of `project.json` starts, reports it, and ends when `release()` is called. */
  holdManifest() {
    const reached = deferred();
    const open = deferred();
    this.gate = { reached: reached.release, open: open.promise };
    return { reached: reached.promise, release: open.release };
  }

  override async writeText(path: string, text: string): Promise<void> {
    if (this.gate !== null && path.endsWith('/project.json')) {
      const { reached, open } = this.gate;
      this.gate = null;
      reached();
      await open;
    }
    return super.writeText(path, text);
  }
}

const NOW = () => new Date(2020, 0, 2, 12);

async function setup() {
  const storage = new GatedStorage();
  const created = await createProject(storage, '/p', 'Chat', { now: NOW });
  if (!created.ok) throw new Error('setup');
  let project: Project = created.value;
  const ids: string[] = [];
  for (const name of ['Alpha', 'Beta']) {
    const next = await createSchema(storage, project, name, { now: NOW });
    if (!next.ok) throw new Error('setup');
    project = next.value.project;
    ids.push(next.value.schema.id);
  }
  // stable, like the screen's: a new function every render would reopen the schema every render
  const onLeave = vi.fn();
  const getAutosave = () => false;
  const hook = renderHook(() =>
    useEditorSession({ storage, initial: project, getAutosave, onLeave }),
  );
  await waitFor(() => expect(hook.result.current.session).not.toBeNull());
  /**
   * What the close guard of the window does first: waits for `flush` of the registered work. `settled()`
   * tells whether it is done.
   */
  const requestClose = () => {
    let done = false;
    const result = hook.result.current.unsavedWork.flush().then(() => {
      done = true;
    });
    return { result, settled: () => done };
  };
  /** The project as the disk holds it: the manifest and the schema files it lists. */
  const onDisk = async () => {
    const opened = await openProject(storage, project.dir);
    if (!opened.ok) throw new Error('reopen');
    const files: { id: string; entry: string; inFile: string }[] = [];
    for (const entry of opened.value.manifest.schemas) {
      const loaded = await loadSchema(storage, opened.value, entry.id);
      if (!loaded.ok) throw new Error('reload');
      files.push({ id: entry.id, entry: entry.name, inFile: loaded.value.name });
    }
    return files;
  };
  return { storage, hook, ids, requestClose, onDisk };
}

describe('closing the window during an operation of the project', () => {
  it('rename: the close waits for the manifest write, and the rename on disk is whole', async () => {
    const { storage, hook, ids, requestClose, onDisk } = await setup();
    const manifest = storage.holdManifest();

    act(() => hook.result.current.rename(ids[0]!, 'Gamma'));
    await manifest.reached; // the schema file is written, the manifest is not
    const close = requestClose();
    await drain();

    expect(close.settled()).toBe(false);

    await act(async () => {
      manifest.release();
      await close.result;
    });

    expect(await onDisk()).toEqual([
      { id: ids[0], entry: 'Gamma', inFile: 'Gamma' },
      { id: ids[1], entry: 'Beta', inFile: 'Beta' },
    ]);
  });

  it('create: the close waits for the manifest write, and the new schema is listed', async () => {
    const { storage, hook, requestClose, onDisk } = await setup();
    const manifest = storage.holdManifest();

    act(() => hook.result.current.create('Gamma'));
    await manifest.reached;
    const close = requestClose();
    await drain();
    expect(close.settled()).toBe(false);

    await act(async () => {
      manifest.release();
      await close.result;
    });

    expect((await onDisk()).map((e) => e.entry)).toEqual(['Alpha', 'Beta', 'Gamma']);
  });

  it('delete: the close waits for the manifest write, and the schema is gone from the manifest', async () => {
    const { storage, hook, ids, requestClose, onDisk } = await setup();
    const manifest = storage.holdManifest();

    act(() => hook.result.current.remove(ids[1]!));
    await manifest.reached;
    const close = requestClose();
    await drain();
    expect(close.settled()).toBe(false);

    await act(async () => {
      manifest.release();
      await close.result;
    });

    expect((await onDisk()).map((e) => e.entry)).toEqual(['Alpha']);
  });

  it('a close that comes after the operation was started, before its first write is queued, still waits', async () => {
    const { storage, hook, requestClose } = await setup();
    // `create` first makes sure the open schema is saved: that wait is not a write in the queue yet
    const manifest = storage.holdManifest();
    act(() => hook.result.current.create('Gamma'));
    const close = requestClose();
    await manifest.reached;
    await drain();
    expect(close.settled()).toBe(false);
    await act(async () => {
      manifest.release();
      await close.result;
    });
    expect(close.settled()).toBe(true);
  });

  it('a failed operation does not hold the close back; its notice stays for the screen', async () => {
    const { storage, hook, ids, requestClose } = await setup();
    vi.spyOn(storage, 'readText').mockRejectedValue(new Error('disk gone'));

    act(() => hook.result.current.rename(ids[0]!, 'Gamma'));
    const close = requestClose();
    await act(async () => {
      await close.result;
    });

    expect(close.settled()).toBe(true);
    await waitFor(() => expect(hook.result.current.notice?.kind).toBe('rename'));
  });

  it('nothing is running and nothing is unsaved: the wait is over at once', async () => {
    const { hook, requestClose } = await setup();
    const close = requestClose();
    await drain();
    expect(close.settled()).toBe(true);
    expect(hook.result.current.unsavedWork.hasUnsavedChanges()).toBe(false);
  });
});
