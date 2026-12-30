import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Project } from '@/common/types/storage/project';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createProject, createSchema, loadSchema, openProject } from '@/storage/projects';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { drainInAct } from '@/features/app-context/test-support';
import { ProjectOpError } from './errors';
import { useEditorSession } from './use-editor-session';

afterEach(cleanup);

/** A write can be held: a rename or a creation is "schema file, then manifest"; a save is the same two writes. */
function holdManifest(storage: ScriptedStorage) {
  return storage.hold('writeText', (path) => path.endsWith('/project.json'));
}

function holdSchemaFile(storage: ScriptedStorage) {
  return storage.hold('writeText', (path) => path.includes('/schemas/'));
}

function now() {
  return new Date(2020, 0, 2, 12);
}

async function setup(autosave = false) {
  const storage = new ScriptedStorage(new MemoryStorage());
  const created = await createProject(storage, { root: '/p', name: 'Chat' }, { now });

  if (!created.ok) {
    throw new Error('setup');
  }

  let project: Project = created.value;
  const ids: string[] = [];

  for (const name of ['Alpha', 'Beta']) {
    const next = await createSchema({ adapter: storage, project }, name, { now });

    if (!next.ok) {
      throw new Error('setup');
    }

    project = next.value.project;
    ids.push(next.value.schema.id);
  }

  // stable, like the screen's: a new function every render would reopen the schema every render
  const onLeave = vi.fn();
  const getAutosave = () => autosave;
  const hook = renderHook(() =>
    useEditorSession({ storage, initial: project, isAutosaveOn: getAutosave, onLeave }),
  );

  await waitFor(() => expect(hook.result.current.session).not.toBeNull());
  /**
   * What the close guard of the window does first: waits for `flush` of the registered work. `settled()`
   * tells whether it is done.
   */
  const requestClose = () => {
    let isDone = false;
    const result = hook.result.current.unsavedWork.flush().then(() => {
      isDone = true;
    });

    return { result, settled: () => isDone };
  };

  /** The project as the disk holds it: the manifest and the schema files it lists. */
  const onDisk = async () => {
    const opened = await openProject(storage, project.dir);

    if (!opened.ok) {
      throw new Error('reopen');
    }

    const files: { id: string; entry: string; inFile: string }[] = [];

    for (const entry of opened.value.manifest.schemas) {
      const loaded = await loadSchema(storage, opened.value, entry.id);

      if (!loaded.ok) {
        throw new Error('reload');
      }

      files.push({ id: entry.id, entry: entry.name, inFile: loaded.value.name });
    }

    return files;
  };

  return { storage, hook, ids, requestClose, onDisk };
}

describe('closing the window during an operation of the project', () => {
  it('rename: the close waits for the manifest write, and the rename on disk is whole', async () => {
    const { storage, hook, ids, requestClose, onDisk } = await setup();
    const manifest = holdManifest(storage);

    act(() => {
      void hook.result.current.rename(ids[0]!, 'Gamma');
    });
    await manifest.reached; // the schema file is written, the manifest is not
    const close = requestClose();

    await drainInAct();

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
    const manifest = holdManifest(storage);

    act(() => {
      void hook.result.current.create('Gamma');
    });
    await manifest.reached;
    const close = requestClose();

    await drainInAct();
    expect(close.settled()).toBe(false);

    await act(async () => {
      manifest.release();
      await close.result;
    });

    expect((await onDisk()).map((entry) => entry.entry)).toEqual(['Alpha', 'Beta', 'Gamma']);
  });

  it('delete: the close waits for the manifest write, and the schema is gone from the manifest', async () => {
    const { storage, hook, ids, requestClose, onDisk } = await setup();
    const manifest = holdManifest(storage);

    act(() => {
      void hook.result.current.remove(ids[1]!);
    });
    await manifest.reached;
    const close = requestClose();

    await drainInAct();
    expect(close.settled()).toBe(false);

    await act(async () => {
      manifest.release();
      await close.result;
    });

    expect((await onDisk()).map((entry) => entry.entry)).toEqual(['Alpha']);
  });

  it('a close that comes after the operation was started, before its first write is queued, still waits', async () => {
    const { storage, hook, requestClose } = await setup();
    // `create` first makes sure the open schema is saved: that wait is not a write in the queue yet
    const manifest = holdManifest(storage);

    act(() => {
      void hook.result.current.create('Gamma');
    });
    const close = requestClose();

    await manifest.reached;
    await drainInAct();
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

    act(() => {
      void hook.result.current.rename(ids[0]!, 'Gamma');
    });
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

    await drainInAct();
    expect(close.settled()).toBe(true);
    expect(hook.result.current.unsavedWork.hasUnsavedChanges()).toBe(false);
  });
});

describe('a failed operation, as the close guard of the window sees it', () => {
  it('no failure before the first one; every failure is a new error with the project error inside', async () => {
    const { storage, hook, ids } = await setup();

    expect(hook.result.current.unsavedWork.operationError()).toBeNull();
    vi.spyOn(storage, 'readText').mockRejectedValue(new Error('disk gone'));

    act(() => {
      void hook.result.current.rename(ids[0]!, 'Gamma');
    });
    await waitFor(() => expect(hook.result.current.notice?.kind).toBe('rename'));
    const first = hook.result.current.unsavedWork.operationError();

    expect(first).toBeInstanceOf(ProjectOpError);
    expect((first as ProjectOpError).projectError.code).toBeTypeOf('string');

    vi.restoreAllMocks();
    storage.failOn('writeText');
    act(() => {
      void hook.result.current.remove(ids[1]!);
    });
    await waitFor(() => expect(hook.result.current.notice?.kind).toBe('delete'));
    const second = hook.result.current.unsavedWork.operationError();

    expect(second).not.toBeNull();
    expect(second).not.toBe(first);
  });
});

describe('closing the window after the screen has gone', () => {
  it('the close waits for the final write of the session, including what was edited during a write', async () => {
    const { storage, hook, requestClose } = await setup(true);
    const { store, persistence } = hook.result.current.session!;
    const edit = (name: string) => store.getState().dispatch({ type: 'renameSchema', name });

    edit('One');
    const manifest = holdManifest(storage);

    void persistence.save(); // the first write: the schema file is written, the manifest is held
    await manifest.reached;
    edit('Two'); // edited while that write runs

    hook.unmount(); // the final flush of the screen starts: it has to write 'Two' after the first write
    const close = requestClose();

    await drainInAct();
    expect(close.settled()).toBe(false);

    await act(async () => {
      manifest.release();
      await close.result;
    });
    expect(persistence.hasUnsavedChanges()).toBe(false);
    expect(hook.result.current.unsavedWork.hasUnsavedChanges()).toBe(false);
  });
});

describe('a new session of the same project while the closed one is still writing', () => {
  /** The screen closing with unsaved work: autosave on, one edit, the schema file write held on the disk. */
  async function closeWithHeldWrite() {
    const made = await setup(true);
    const { store } = made.hook.result.current.session!;

    // not a rename: the name written is the one of `project.json`, so a node is the mark of the final write
    store.getState().dispatch({
      type: 'addNode',
      args: { id: 'n1', type: 'cache', name: 'Final', position: { x: 0, y: 0 } },
    });
    const file = holdSchemaFile(made.storage);

    return { ...made, file };
  }

  it('openProject started in the same tick as the unmount waits and returns the final manifest', async () => {
    const { storage, hook, ids, file } = await closeWithHeldWrite();
    const dir = hook.result.current.project.dir;

    hook.unmount(); // the final write is requested here
    const reopened = openProject(storage, dir); // what the new screen does in the same commit

    await file.reached;
    await drainInAct();
    await act(async () => {
      file.release();
    });

    const project = await reopened;

    if (!project.ok) {
      throw new Error('open');
    }

    // the final write moved `updatedAt` of the entry off the value `setup` gave it
    expect(project.value.manifest.schemas.find((entry) => entry.id === ids[0])?.updatedAt).not.toBe(
      now().toISOString(),
    );
  });

  it('loadSchema of the new session waits for the final write and reads it, not the older text', async () => {
    const { storage, hook, ids, file } = await closeWithHeldWrite();
    const project = hook.result.current.project;

    hook.unmount();
    await file.reached; // the final write is on its way, the file still holds the older text
    let isSettled = false;
    const loading = loadSchema(storage, project, ids[0]!).then((result) => {
      isSettled = true;

      return result;
    });

    await drainInAct();
    expect(isSettled).toBe(false);

    await act(async () => {
      file.release();
    });
    const loaded = await loading;

    if (!loaded.ok) {
      throw new Error('load');
    }

    expect(loaded.value.nodes.map((node) => node.name)).toEqual(['Final']);
  });
});
