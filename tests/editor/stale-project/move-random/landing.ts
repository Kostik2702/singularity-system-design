// A write that lands and answers with an error: under the acting program, so its events show the file changed.
import type { StorageAdapter } from '@/common/types/storage/adapter';
import type { Event } from '@tests/storage/stale-project/meddler';
import { StorageError } from '@/storage/errors';
import { isSheetCopy } from '@tests/editor/stale-project/sheet-copies';
import type { Landing } from './draw';

interface LandedWrite {
  path: string;
  content: string;
}

/** What the next such write is, the writes that landed so and, once they are judged, their events. */
export interface Landings {
  next: Landing | null;
  writes: LandedWrite[];
  events: Set<Event>;
}

export function partOf(path: string): Landing | 'another file' {
  if (path.endsWith('/project.json')) {
    return 'the record';
  }

  if (path.endsWith('.bak.json')) {
    return isSheetCopy(path) ? 'the copy' : 'another file';
  }

  return path.endsWith('.contracts.json') ? 'another file' : 'the sheet';
}

/** Whether this event is a write that landed with an error; the events are asked about in their order. */
export function hasLandedWithError({ writes, events }: Landings, event: Event): boolean {
  const index = writes.findIndex(
    ({ path, content }) =>
      event.op.startsWith('write') && event.path === path && event.after === content,
  );

  if (index >= 0) {
    writes.splice(index, 1);
    events.add(event);
  }

  return events.has(event);
}

export function withLandings(inner: StorageAdapter, landings: Landings): StorageAdapter {
  return new Proxy(inner, {
    get(target, key) {
      const value = Reflect.get(target, key) as unknown;

      if (typeof value !== 'function') {
        return value;
      }

      const method = value.bind(target) as (...args: unknown[]) => unknown;

      if (key !== 'writeText' && key !== 'writeBytes') {
        return method;
      }

      return async (path: string, content: string | Uint8Array) => {
        await method(path, content);

        if (landings.next !== partOf(path)) {
          return;
        }

        landings.next = null;
        landings.writes.push({
          path,
          content: typeof content === 'string' ? content : new TextDecoder().decode(content),
        });

        throw new StorageError('io', 'landed, no answer', { path });
      };
    },
  });
}
