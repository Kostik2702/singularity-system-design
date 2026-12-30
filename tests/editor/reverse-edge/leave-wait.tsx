// A way out and the close of the window over a reversal that waits for the contracts. The project session, the guard of
// the window and the hook of the sheet are the real ones; only the storage is scripted.
import { act } from '@testing-library/react';
import { expect, vi } from 'vitest';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { DIRECT, REVERSED, TWIN, contractsText } from './leave-wait/data';
import type { Options } from './leave-wait/data';
import { callsSince, readersOf } from './leave-wait/files';
import { ALL_WAYS, READ_CONTRACTS, answersOf, editsOf, waysOf } from './leave-wait/person';
import type { Way } from './leave-wait/person';
import { contractsBefore, createChat, pathsOf } from './leave-wait/project';
import { watchedSession } from './leave-wait/session';
import { renderSheet } from './leave-wait/sheet';
import { guardedWindow } from './leave-wait/window-close';

export { ALL_WAYS, DIRECT, READ_CONTRACTS, REVERSED, TWIN, contractsText };
export type { Way };

const realImmediate = setImmediate;

/** Everything that needs no clock is over: turns of the loop, never the (possibly fake) timers. */
export async function calm(turns = 40): Promise<void> {
  await act(async () => {
    for (let i = 0; i < turns; i += 1) {
      await new Promise<void>((done) => realImmediate(done));
    }
  });
}

/** The fake clock goes on by `ms`, and what that started is over. */
export async function pass(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

  await calm();
}

async function mountChat(options: Options) {
  const storage = new ScriptedStorage(new MemoryStorage());
  const { project, ids } = await createChat(storage, options);
  const paths = pathsOf(storage, project, ids);
  const given = contractsBefore(options, ids);

  if (given !== null) {
    await storage.inner.writeText(paths.contracts, given);
  }

  const setting = { autosave: options.autosave ?? true };
  const watched = watchedSession(storage, project, setting);
  const { session } = watched;

  session.start();
  await vi.waitFor(() => expect(session.getSnapshot().session).not.toBeNull(), { interval: 1 });
  const sheet = renderSheet(session);

  await calm(2);
  const alpha = session.getSnapshot().session!;
  const folder = { storage, dir: project.dir, paths };

  return { folder, ids, setting, watched, sheet, alpha, before: storage.log.length };
}

export async function stand(options: Options = {}) {
  const mounted = await mountChat(options);
  const { folder, ids, setting, watched, sheet, alpha, before } = mounted;
  const { storage, paths } = folder;
  const { session, onLeave } = watched;
  const readers = readersOf(folder);
  const initial = await readers.files();
  const closing = guardedWindow(session, setting);
  const calls = callsSince(folder, before);
  const hands = { ...closing, storage, session, paths, ids, box: sheet.box, onLeave, calls, calm };
  const edits = editsOf(hands, alpha);
  const { editor } = edits;

  return {
    storage,
    alpha,
    ids,
    paths,
    setting,
    ...watched,
    ...sheet,
    ...closing,
    calls,
    initial,
    ...readers,
    ...edits,
    ...answersOf(hands),
    ...waysOf(hands),
    mark: () => storage.log.length,
    openId: () => session.getSnapshot().session?.schemaId ?? null,
    notice: () => session.getSnapshot().notice,
    question: () => session.getSnapshot().leaveQuestion,
    from: () => editor().schema.edges.find((edge) => edge.id === 'e1')?.from.node,
    nameOfSchemaA: () => editor().schema.nodes.find((node) => node.id === 'a')?.name,
    reads: (path = paths.contracts, from = before) =>
      storage.log.slice(from).filter((call) => call.op === 'readText' && call.path === path).length,
  };
}

export type Stand = Awaited<ReturnType<typeof stand>>;

export const WRITE_CONTRACTS = 'writeText schemas/alpha.contracts.json';
export const WRITE_SCHEMA = 'writeText schemas/alpha.json';

export function holdWrite(rig: Stand, path: string) {
  return rig.storage.hold('writeText', (filePath) => filePath === path);
}
