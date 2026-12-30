import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';

export class FakeStore {
  readonly items = new Map<string, string>();
  shouldThrowOnSet = false;
  reads = 0;
  writes = 0;
  getItem(key: string): string | null {
    this.reads += 1;

    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    if (this.shouldThrowOnSet) {
      throw new DOMException('full', 'QuotaExceededError');
    }

    this.writes += 1;
    this.items.set(key, value);
  }
}

export const KEY = 'snap';

export function withSnapshot(store: FakeStore) {
  return new MemoryStorage({ snapshot: { store, key: KEY } });
}

/** Every path with its kind and text, in list order: what a reader of the storage can tell. */
export async function dump(storage: MemoryStorage, dir = '/'): Promise<string[]> {
  const lines: string[] = [];

  for (const entry of await storage.list(dir)) {
    const path = storage.join(dir, entry.name);

    if (entry.kind === 'dir') {
      lines.push(`d ${path}`, ...(await dump(storage, path)));
    } else {
      lines.push(`f ${path} ${await storage.readText(path)}`);
    }
  }

  return lines;
}
