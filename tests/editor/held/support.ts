// The session of a project whose disk stops at any call the test names. X is open, A and B are the other schemas, Z is
// being created.
import { expect, vi } from 'vitest';
import { createCloseGuard } from '@/app/close-guard';
import type { EditorCommand } from '@/common/types/editor/editor-command';
import { createProjectSession } from '@/features/editor/screen/project-session';
import { createSchema, openProject } from '@/storage/projects';
import {
  DIR,
  TempDisk,
  CONTRACTS_PATH_X,
  CONTRACTS_PATH_Y,
  arrive,
  calm,
  folder,
  ok,
  putProject,
} from '@tests/editor/reopen/support';

export { CONTRACTS_PATH_X, CONTRACTS_PATH_Y as A, arrive, calm };

export async function createWorld({ autosave = true }: { autosave?: boolean } = {}) {
  const disk = new TempDisk();

  await putProject(disk.inner, DIR);
  const made = ok(
    await createSchema(
      { adapter: disk.inner, project: ok(await openProject(disk.inner, DIR)) },
      'Beta',
    ),
  );
  const listedEntry = made.project.manifest.schemas.at(-1)!;
  const settings = { autosave };
  const onLeave = vi.fn();
  const session = createProjectSession({
    storage: disk,
    initial: ok(await openProject(disk, DIR)),
    isAutosaveOn: () => settings.autosave,
    onLeave,
  });

  session.start();
  await calm();
  const now = () => session.getSnapshot();

  expect(now().session?.schemaId).toBe(CONTRACTS_PATH_X.id);
  const files = folder(disk.inner, DIR);
  const nameOf = (id?: string) =>
    now().project.manifest.schemas.find((listedEntry) => listedEntry.id === id)?.name;

  disk.log.length = 0;
  const guard = createCloseGuard({
    getWork: () => session.unsavedWork,
    isAutosaveOn: () => settings.autosave,
  });

  return {
    disk,
    session,
    settings,
    onLeave,
    entryB: listedEntry,
    files,
    guard,
    now,
    nameOf,
    open: () => nameOf(now().session?.schemaId) ?? null,
    names: () => now().project.manifest.schemas.map((listedEntry) => listedEntry.name),
    onDisk: async () => (await files.manifest()).schemas.map((listedEntry) => listedEntry.name),
    calls: () => disk.log.map((call) => `${call.op} ${call.path.slice(DIR.length + 1) || '.'}`),
    /** The next call of the kind stops until `release` or `fail`. */
    stop: (op: 'writeText' | 'remove' | 'readText' | 'readBytes', ends: string) =>
      disk.hold(op, (path) => path.endsWith(ends)),
    addNode: (name: string) =>
      expect(
        now()
          .session!.store.getState()
          .dispatch({
            type: 'addNode',
            args: { id: `n_${name}`, type: 'service', name, position: { x: 900, y: 0 } },
          } as EditorCommand),
      ).toMatchObject({ ok: true }),
    close: () => {
      let isStopped = false;
      let isDone = false;

      void guard
        .onCloseRequest({
          preventDefault: () => {
            isStopped = true;

            return isStopped;
          },
        } as never)
        .then(() => {
          isDone = true;
        });

      return { done: () => isDone, stopped: () => isStopped };
    },
  };
}

export type World = Awaited<ReturnType<typeof createWorld>>;

export function nodeNamesOnSheet(world: World) {
  const { session } = world.now();

  if (!session) {
    throw new Error('no session on the sheet');
  }

  return Object.values(session.store.getState().schema.nodes).map((node) => node.name);
}
