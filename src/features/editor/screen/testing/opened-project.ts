import { vi } from 'vitest';
import type { ProjectSession } from '@/common/types/features/editor/session/project-session';
import type { Project } from '@/common/types/storage/projects/project';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createProject, createSchema, loadSchema, openProject } from '@/storage/projects';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { makeOldDate } from '@/storage/testing/clock';
import { nextTask } from '@/storage/testing/tasks';
import { createProjectSession } from '@/features/editor/screen/project-session';
import { sessionState } from '@/features/editor/screen/test-support';

export function holdSchemaFile(storage: ScriptedStorage) {
  return storage.hold('writeText', (path) => path.includes('/schemas/'));
}

export async function setup({
  autosave = false,
  schemas = ['Alpha', 'Beta'],
  started = true,
} = {}) {
  const storage = new ScriptedStorage(new MemoryStorage());
  const created = await createProject(storage, { root: '/p', name: 'Chat' }, { now: makeOldDate });

  if (!created.ok) {
    throw new Error('setup');
  }

  let project: Project = created.value;
  const ids: string[] = [];

  for (const name of schemas) {
    const next = await createSchema({ adapter: storage, project }, name, { now: makeOldDate });

    if (!next.ok) {
      throw new Error('setup');
    }

    project = next.value.project;
    ids.push(next.value.schema.id);
  }

  const onLeave = vi.fn();
  const session = createProjectSession({
    storage,
    initial: project,
    isAutosaveOn: () => autosave,
    onLeave,
  });

  if (started) {
    session.start();
    await nextTask();
  }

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

  const nodesOnDisk = async (id: string) => {
    const opened = await openProject(storage, project.dir);

    if (!opened.ok) {
      throw new Error('reopen');
    }

    const loaded = await loadSchema(storage, opened.value, id);

    if (!loaded.ok) {
      throw new Error('reload');
    }

    return loaded.value.nodes.map((node) => node.id);
  };

  /** What the close guard of the window does first: waits for `flush` of the registered work. */
  const requestClose = (target: ProjectSession = session) => {
    let isDone = false;
    const result = target.unsavedWork.flush().then(() => {
      isDone = true;
    });

    return { result, settled: () => isDone };
  };

  return { storage, session, ids, onLeave, onDisk, nodesOnDisk, requestClose };
}

export function opened(session: ProjectSession) {
  const current = sessionState(session).session;

  if (current === null) {
    throw new Error('no open schema');
  }

  return current;
}

export function edit(session: ProjectSession, name: string) {
  return opened(session).store.getState().dispatch({ type: 'renameSchema', name });
}
