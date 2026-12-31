import type { KeyedTaskQueue } from '@/common/types/storage/serialization/encode-sliced';
import { pathKey } from '@/storage/adapters/encode-sliced';

// Every change of one path goes one after another in the order of the calls, though a long text takes longer to
// encode; a read of the path waits for the changes called before it. The key is the normalised path, as in memory.
export function queueChange<Result>(
  ordered: KeyedTaskQueue,
  path: string,
  task: () => Promise<Result>,
): Promise<Result> {
  return ordered(pathKey(path), task);
}

// Read guarantee (readText, readBytes, exists, list, fileId, fileMark): a read called after a change of the same path
// was called sees that change, awaited or not; a read with no change pending may lag by a microtask.
export async function afterChanges(ordered: KeyedTaskQueue, path: string): Promise<void> {
  const pending = ordered.settled(pathKey(path));

  if (pending !== undefined) {
    await pending;
  }
}
