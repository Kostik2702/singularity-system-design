// A window over the folder of the room and what the person does in it.
import { expect } from 'vitest';
import { createProjectSession } from '@/features/editor/screen/project-session';
import type { NodeFsAdapter } from '@tests/storage/node-fs-adapter';
import { SCHEMA_X } from '@tests/storage/stale-project/support';
import type { World } from '@tests/storage/stale-project/support';
import { waitUntil } from '@tests/editor/stale-project/stage';
import type { Calls } from './calls';

export interface Folder {
  world: World;
  disk: NodeFsAdapter;
  calls: Calls;
  /** Every message shown, in order; the same one that stays is one. */
  shown: { kind: string; path?: string; hasDropped?: boolean }[];
  isAutosaveOn: boolean;
}

export interface View extends Folder {
  session: ReturnType<typeof createProjectSession>;
}

/** A window over the folder: opened again, it is a new session of the schema. */
async function start(folder: Folder) {
  const { world, disk, calls, shown } = folder;
  const { project } = await world.open();
  const session = createProjectSession({
    storage: calls.wrap(disk, world.dir),
    initial: project,
    isAutosaveOn: () => folder.isAutosaveOn,
    onLeave: () => {},
  });
  let last: unknown = null;

  session.subscribe(() => {
    const { notice } = session.getSnapshot();

    if (notice !== last && notice !== null) {
      shown.push(notice as never);
    }

    last = notice;
  });

  session.start();
  await waitUntil(() => expect(session.getSnapshot().session?.schemaId).toBe(SCHEMA_X.id));
  calls.log = [];

  return session;
}

export async function openRoom(folder: Folder): Promise<View> {
  return Object.assign(folder, { session: await start(folder) });
}

export function handsOf(view: View) {
  const open = () => view.session.getSnapshot().session!;
  const editor = () => open().store.getState();
  const dispatch = (command: unknown) =>
    expect(editor().dispatch(command as never)).toMatchObject({ ok: true });
  const settled = () => waitUntil(() => expect(open().persistence.status).not.toBe('saving'));

  return {
    open,
    editor,
    dispatch,
    settled,
    autosave: (isOn: boolean) => {
      view.isAutosaveOn = isOn;
    },
    async restart() {
      view.session.dispose();
      view.session = await start(view);
    },
    enter: () => open().contracts.enter(),
    leave: () => open().contracts.leave(),
    phase: () => editor().contracts.kind,
    title: (value: string, edgeId = 'e1', contractId = 'c1') =>
      dispatch({ type: 'setContractValue', edgeId, contractId, path: ['title'], value }),
    remove: (id: string) => dispatch({ type: 'removeEdges', ids: [id] }),
    async save() {
      await open().persistence.save();
      await settled();
    },
    status: () => open().persistence.status,
    error: () =>
      (open().persistence.lastError as { projectError?: { code: string } } | null)?.projectError
        ?.code,
    notice: () => view.session.getSnapshot().notice as { kind: string; path?: string } | null,
  };
}
