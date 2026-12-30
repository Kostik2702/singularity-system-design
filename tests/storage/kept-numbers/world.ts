// @vitest-environment node
// A project on disk whose files hold such numbers, and what the reader must say about a file.
import { expect } from 'vitest';
import { createProjectSession } from '@/features/editor/screen/project-session';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createProject, createSchema, openProject } from '@/storage/projects';
import { parseProjectFile, parseSchemaFile } from '@/storage/serialization';
import { unwrap } from '@/storage/testing/results';
import type { RawRecord } from '@/common/types/shared/raw-record';
import { nextTask } from '@/storage/testing/tasks';
import { normalize, DANGEROUS, numbers, pretty, docOf } from './documents';

export const AT = '2026-01-02T03:04:05.678Z';

export type Entry = { id: string; file: string; name: string } & RawRecord;

export function entryOf(entry: { id: string; file: string; name: string }): Entry {
  return {
    id: entry.id,
    file: entry.file,
    name: entry.name,
    ticket: numbers(),
    updatedAt: AT,
  };
}

export function manifestOf(id: string, schemas: Entry[]): RawRecord {
  return {
    formatVersion: 1,
    id,
    name: 'Chat',
    createdAt: AT,
    updatedAt: AT,
    schemas,
    ext: numbers(),
    list: [DANGEROUS.map(normalize)],
  };
}

/** The dates are the only thing a save changes in project.json. */
export function undated(text: string) {
  return text.replace(/"\d{4}-\d\d-\d\dT[\d:.]+Z"/g, `"${AT}"`);
}

/** A project on disk with the schemas Alpha (the text of the case) and Beta, numbers in project.json too. */
export async function openWorld(textOf: (id: string) => string = (id) => pretty(docOf(id))) {
  const storage = new MemoryStorage();
  let project = unwrap(await createProject(storage, { root: '/p', name: 'Chat' }));
  const alpha = unwrap(await createSchema({ adapter: storage, project }, 'Alpha'));
  const beta = unwrap(await createSchema({ adapter: storage, project: alpha.project }, 'Beta'));

  project = beta.project;
  const [firstEntry, secondEntry] = project.manifest.schemas.map(entryOf) as [Entry, Entry];
  const path = storage.join(project.dir, firstEntry.file);
  const manifestPath = storage.join(project.dir, 'project.json');
  const manifest = pretty(manifestOf(project.manifest.id, [firstEntry, secondEntry]));

  await storage.writeText(manifestPath, manifest);
  const text = textOf(firstEntry.id);

  await storage.writeText(path, text);
  const open = async () => unwrap(await openProject(storage, project.dir));

  const start = async (schemaId = firstEntry.id) => {
    const session = createProjectSession({
      storage,
      initial: await open(),
      isAutosaveOn: () => false,
      onLeave: () => {},
    });

    session.start();
    await nextTask();

    if (session.getSnapshot().session?.schemaId !== schemaId) {
      session.select(schemaId);
    }

    await nextTask();

    return session;
  };

  let session = await start();
  const store = () => session.getSnapshot().session!.store.getState();

  type Command = Parameters<ReturnType<typeof store>['dispatch']>[0];

  return {
    storage,
    dir: project.dir,
    projectId: project.manifest.id,
    firstEntry,
    secondEntry,
    path,
    text,
    manifest,
    manifestPath,
    open,
    store,
    snapshot: () => session.getSnapshot(),
    session: () => session,
    do: (command: Command) => {
      store().dispatch(command);
    },
    save: async () => {
      await session.getSnapshot().session!.persistence.save();
      await nextTask();
    },
    reopen: async (schemaId?: string) => {
      session = await start(schemaId);
    },
    disk: (file = path) => storage.readText(file),
    expectManifest: async (...entries: RawRecord[]) =>
      expect(undated(await storage.readText(manifestPath))).toBe(
        pretty(manifestOf(project.manifest.id, entries as Entry[])),
      ),
  };
}

export type World = Awaited<ReturnType<typeof openWorld>>;

export function renameNodeC(world: World, name: string) {
  world.do({ type: 'updateNode', id: 'c', patch: { name } });
}

export function renamedNodeC(text: string, name: string) {
  return text.replace('"name": "C"', `"name": "${name}"`);
}

/** What the reader says about a file: the errors, or the warnings of an opened one. */
export function outcome(result: ReturnType<typeof parseSchemaFile | typeof parseProjectFile>) {
  return (result.ok ? result.warnings : result.errors).map((issue) =>
    [issue.code, issue.path, 'line' in issue ? issue.line : undefined]
      .filter((part) => part !== undefined)
      .join(' '),
  );
}

/** The file stays closed with the reason, and no save, rename or opening writes it. */
export async function expectRefused(text: string, reason: string[]) {
  expect(outcome(parseSchemaFile(text))).toEqual(reason);
  const world = await openWorld(() => text);
  // `readText` leaves the BOM out
  const bytes = await world.storage.readBytes(world.path);
  const { session, notice } = world.snapshot();

  expect(session).toBeNull();
  expect(notice).toMatchObject({ kind: 'load', error: { code: 'corrupt' } });
  expect((await world.session().rename(world.firstEntry.id, 'Renamed')).ok).toBe(false);
  await world.reopen(world.secondEntry.id);
  world.do({
    type: 'addNode',
    args: { id: 'x', type: 'service', name: 'X', position: { x: 0, y: 0 } } as never,
  });
  await world.save();
  expect(world.snapshot().session!.persistence.lastError).toBeNull();
  await world.expectManifest(world.firstEntry, world.secondEntry);
  expect(await world.storage.readBytes(world.path)).toEqual(bytes);
  expect(bytes).toEqual(new TextEncoder().encode(text));
}
