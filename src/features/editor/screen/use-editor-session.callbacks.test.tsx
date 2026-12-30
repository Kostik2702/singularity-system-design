import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Project } from '@/common/types/storage/projects/project';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createProject, createSchema, loadSchema, openProject } from '@/storage/projects';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { drainInAct } from '@/features/app-context/test-support';
import { makeOldDate } from '@/storage/testing/clock';
import { useEditorSession } from './use-editor-session';

afterEach(cleanup);

async function makeProject() {
  const storage = new ScriptedStorage(new MemoryStorage());
  const created = await createProject(storage, { root: '/p', name: 'Chat' }, { now: makeOldDate });

  if (!created.ok) {
    throw new Error('setup');
  }

  let project: Project = created.value;
  const ids: string[] = [];

  for (const name of ['Alpha', 'Beta']) {
    const next = await createSchema({ adapter: storage, project }, name, { now: makeOldDate });

    if (!next.ok) {
      throw new Error('setup');
    }

    project = next.value.project;
    ids.push(next.value.schema.id);
  }

  /** The nodes the schema file of the first schema holds on the disk. */
  const nodesOnDisk = async () => {
    const opened = await openProject(storage, project.dir);

    if (!opened.ok) {
      throw new Error('reopen');
    }

    const loaded = await loadSchema(storage, opened.value, ids[0]!);

    if (!loaded.ok) {
      throw new Error('reload');
    }

    return loaded.value.nodes.map((node) => node.id).join(',');
  };

  return { storage, project, nodesOnDisk };
}

describe('the callbacks given on a later render', () => {
  it('onLeave of the later render is the one called', async () => {
    const { storage, project } = await makeProject();
    const first = vi.fn();
    const second = vi.fn();
    const getAutosave = () => false;
    const hook = renderHook(
      ({ onLeave }: { onLeave: () => void }) =>
        useEditorSession({ storage, initial: project, isAutosaveOn: getAutosave, onLeave }),
      { initialProps: { onLeave: first } },
    );

    await waitFor(() => expect(hook.result.current.session).not.toBeNull());

    hook.rerender({ onLeave: second });
    act(() => hook.result.current.leave());
    await drainInAct();

    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('getAutosave of the later render decides the flush of the open schema', async () => {
    const { storage, project, nodesOnDisk } = await makeProject();
    const onLeave = vi.fn();
    const hook = renderHook(
      ({ getAutosave }: { getAutosave: () => boolean }) =>
        useEditorSession({ storage, initial: project, isAutosaveOn: getAutosave, onLeave }),
      { initialProps: { getAutosave: (): boolean => false } },
    );

    await waitFor(() => expect(hook.result.current.session).not.toBeNull());
    act(() =>
      hook.result.current.session!.store.getState().dispatch({
        type: 'addNode',
        args: { id: 'edited', type: 'cache', name: 'edited', position: { x: 0, y: 0 } },
      }),
    );
    const key = hook.result.current.session!.key;

    expect(await nodesOnDisk()).toBe(''); // Autosave is off: nothing written yet

    hook.rerender({ getAutosave: () => true });
    await act(() => hook.result.current.unsavedWork.flush());

    expect(hook.result.current.session?.key).toBe(key);
    expect(hook.result.current.unsavedWork.hasUnsavedChanges()).toBe(false);
    expect(await nodesOnDisk()).toBe('edited');
  });

  it('the question of a leave with unsaved changes reaches the screen, and its answer goes back', async () => {
    const { storage, project, nodesOnDisk } = await makeProject();
    const onLeave = vi.fn();
    const hook = renderHook(() =>
      useEditorSession({ storage, initial: project, isAutosaveOn: () => false, onLeave }),
    );

    await waitFor(() => expect(hook.result.current.session).not.toBeNull());
    act(() =>
      hook.result.current.session!.store.getState().dispatch({
        type: 'addNode',
        args: { id: 'edited', type: 'cache', name: 'edited', position: { x: 0, y: 0 } },
      }),
    );

    act(() => hook.result.current.leave());
    expect(hook.result.current.leaveQuestion).toEqual({ name: 'Alpha', error: null });
    expect(onLeave).not.toHaveBeenCalled();

    act(() => hook.result.current.answerLeave('discard'));
    await drainInAct();

    expect(hook.result.current.leaveQuestion).toBeNull();
    expect(onLeave).toHaveBeenCalledTimes(1);
    expect(await nodesOnDisk()).toBe('');
  });
});
