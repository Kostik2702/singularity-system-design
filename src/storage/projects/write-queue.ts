import type { StorageAdapter } from '@/common/types/storage/adapter';

/**
 * One chain of writes per project folder and adapter, so that a closing and an opening editor
 * session never interleave. Reads of the project wait for its tail; other projects never wait for
 * it.
 */
const chains = new WeakMap<StorageAdapter, Map<string, Promise<void>>>();

/** Writes that are running outside this module and will call the functions below (see `trackProjectWrite`). */
const tracked = new WeakMap<StorageAdapter, Map<string, Set<Promise<void>>>>();

function dirKey(adapter: StorageAdapter, dir: string): string {
  return adapter.join(dir);
}

function entriesOf<Value>(
  table: WeakMap<StorageAdapter, Map<string, Value>>,
  adapter: StorageAdapter,
) {
  let byDir = table.get(adapter);

  if (byDir === undefined) {
    byDir = new Map();
    table.set(adapter, byDir);
  }

  return byDir;
}

function settledQuietly(promise: Promise<unknown>): Promise<void> {
  return promise.then(
    () => undefined,
    () => undefined,
  );
}

/** Runs `task` after every write already queued for the project; a failed write does not stop the chain. */
export function enqueueWrite<Value>(
  adapter: StorageAdapter,
  dir: string,
  task: () => Promise<Value>,
): Promise<Value> {
  const byDir = entriesOf(chains, adapter);
  const key = dirKey(adapter, dir);
  const run = (byDir.get(key) ?? Promise.resolve()).then(task);
  const tail = settledQuietly(run);

  byDir.set(key, tail);

  void tail.then(() => {
    // A finished chain is dropped; a newer write has put its own tail in the map.
    if (byDir.get(key) === tail) {
      byDir.delete(key);
    }
  });

  return run;
}

/**
 * For a caller with a queue of its own: without this, a read called before the write reaches the
 * storage would not see it. `write` must settle only after the calls it makes have.
 */
export function trackProjectWrite(
  adapter: StorageAdapter,
  dir: string,
  write: Promise<unknown>,
): void {
  const byDir = entriesOf(tracked, adapter);
  const key = dirKey(adapter, dir);
  const writes = byDir.get(key) ?? new Set<Promise<void>>();

  byDir.set(key, writes);
  const done = settledQuietly(write);

  writes.add(done);

  void done.then(() => {
    writes.delete(done);

    if (writes.size === 0 && byDir.get(key) === writes) {
      byDir.delete(key);
    }
  });
}

/**
 * Settles when every write of the project that is queued or tracked at the moment of the call is done. Writes
 * that come later are not waited for, so a reader is never starved by a steady stream of saves. Never rejects.
 */
export async function writesInProgress(adapter: StorageAdapter, dir: string): Promise<void> {
  const key = dirKey(adapter, dir);
  const queued = chains.get(adapter)?.get(key);
  const outside = tracked.get(adapter)?.get(key);

  const pending = queued === undefined ? [] : [queued];

  pending.push(...(outside ?? []));
  await Promise.all(pending);
}
