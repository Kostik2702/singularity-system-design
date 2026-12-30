// SSD-949 (tester): a project of four schemas whose disk stops or refuses at any call the test names. X is open, Y is
// the one chosen instead of it, W and V are the others. Expectations come from the ticket, never from the code.
import { vi, expect } from 'vitest';
import type { EditorCommand } from '@/common/types/editor/editor-command';
import type { ProjectSessionState } from '@/common/types/features/editor/project-session';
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

export { CONTRACTS_PATH_X, CONTRACTS_PATH_Y, arrive, calm, DIR, TempDisk };

export async function four({ autosave = true }: { autosave?: boolean } = {}) {
  const disk = new TempDisk();

  await putProject(disk.inner, DIR);

  for (const name of ['W', 'V']) {
    ok(
      await createSchema(
        { adapter: disk.inner, project: ok(await openProject(disk.inner, DIR)) },
        name,
      ),
    );
  }

  const initial = ok(await openProject(disk, DIR));
  const [entry, listedEntry] = initial.manifest.schemas.slice(-2);
  const settings = { autosave };
  const onLeave = vi.fn();
  const session = createProjectSession({
    storage: disk,
    initial,
    isAutosaveOn: () => settings.autosave,
    onLeave,
  });

  session.start();
  await calm();
  const now = () => session.getSnapshot();

  expect(now().session?.schemaId).toBe(CONTRACTS_PATH_X.id);
  const files = folder(disk.inner, DIR);
  const nameOf = (id?: string) =>
    now().project.manifest.schemas.find((schemaEntry) => schemaEntry.id === id)?.name ?? null;
  const seen: ProjectSessionState[] = [];

  session.subscribe(() => {
    seen.push(now());
  });
  disk.log.length = 0;
  disk.events.length = 0;

  return {
    disk,
    session,
    settings,
    onLeave,
    x: CONTRACTS_PATH_X.id,
    y: CONTRACTS_PATH_Y.id,
    w: entry!.id,
    v: listedEntry!.id,
    fileOf: Object.fromEntries(
      initial.manifest.schemas.map((schemaEntry) => [schemaEntry.id, schemaEntry.file]),
    ),
    files,
    now,
    seen,
    nameOf,
    open: () => now().session?.schemaId ?? null,
    names: () => now().project.manifest.schemas.map((schemaEntry) => schemaEntry.name),
    onDisk: async () => (await files.manifest()).schemas.map((schemaEntry) => schemaEntry.name),
    nodesOnDisk: (id: string) =>
      files.nodes(initial.manifest.schemas.find((schemaEntry) => schemaEntry.id === id)!.file),
    /** The next call of the kind stops until `release` or `fail`. */
    stop: (op: 'writeText' | 'remove' | 'readText', ends: string) =>
      disk.hold(op, (path) => path.endsWith(ends)),
    edit: (name: string) =>
      expect(
        now()
          .session!.store.getState()
          .dispatch({
            type: 'addNode',
            args: { id: `n_${name}`, type: 'service', name, position: { x: 900, y: 0 } },
          } as EditorCommand),
      ).toMatchObject({ ok: true }),
    shown: () =>
      Object.values(now().session!.store.getState().schema.nodes).map(
        (node) => (node as { name: string }).name,
      ),
    unsaved: () => now().session!.persistence.hasUnsavedChanges(),
  };
}

export type Four = Awaited<ReturnType<typeof four>>;
