// SSD-798, stage A (tester): the storage of one window with another program inside every operation. It may act right
// before any call of the window, and any call may fail. Everything that happens to a file is kept in one list with one
// clock, so a model judges an operation by what was read, written and changed, and in what order; the code under test
// is not asked.
import type { StorageAdapter, StorageEntry } from '@/common/types/storage/adapter';
import { StorageError } from '@/storage/errors';
import type { Op } from './support';

export interface Event {
  at: number;
  who: 'window' | 'outside';
  op: Op | 'touch';
  path: string;
  failed: boolean;
  /** The text before the call; null when there was no file. */
  before: string | null;
  /** The text after it. */
  after: string | null;
}

/**
 * SSD-864: what a refusal must say of the contracts, by the events alone. The file asked about is the one that the first
 * look at project.json after the last write of contracts names for the schema; the one written, when that look failed,
 * did not come, or found no entry. `undefined`: nobody looked at that file after another program changed it.
 */
export function writtenBy(
  events: readonly Event[],
  files: ReadonlyMap<string, string>,
  dir: string,
  schemaId: string,
  unreadable: boolean,
): { path: string; is: boolean | undefined } {
  const isContractsPath = (event: Event) => event.path.endsWith('.contracts.json');
  const mine = events.filter((event) => event.who === 'window');
  const wrote = mine.findLast(
    (event) => event.op === 'writeText' && isContractsPath(event) && !event.failed,
  );

  if (wrote === undefined) {
    return { path: '', is: false };
  }

  const look = mine.find(
    (event) =>
      event.at > wrote.at && event.op === 'readText' && event.path === `${dir}/project.json`,
  );
  const schemas =
    look === undefined || look.failed || look.after === null
      ? []
      : (JSON.parse(look.after) as { schemas: { id: string; file: string }[] }).schemas;
  const file = schemas.find((schema) => schema.id === schemaId)?.file;

  if (file !== undefined && !file.startsWith('schemas/')) {
    return { path: file, is: false };
  }

  const path =
    file === undefined ? wrote.path : `${dir}/${file.replace(/\.json$/, '.contracts.json')}`;
  const check = mine.findLast(
    (event) => event.at > wrote.at && event.op === 'readBytes' && event.path === path,
  );

  if (check?.failed && check === mine[mine.length - 1]) {
    return { path, is: unreadable };
  }

  // a name that is not the one written must have been looked at: without a look the disk is what counts
  const since = check?.at ?? (path === wrote.path ? wrote.at : Infinity);
  const later = events.some(
    (event) => event.who === 'outside' && event.path === path && event.at > since,
  );

  return { path, is: later ? undefined : files.get(path) === wrote.after };
}

export class Meddler implements StorageAdapter {
  events: Event[] = [];
  private clock = 0;
  private calls = 0;
  private acts = new Map<number, () => Promise<void>>();
  private failures = new Set<number>();

  constructor(
    readonly inner: StorageAdapter,
    /** The folder watched while another program acts. */
    readonly dir: string,
  ) {}

  /** For the next operation: what is done before its call number `n`, and which of its calls fail. */
  arm(acts: readonly [number, () => Promise<void>][], failures: readonly number[]): void {
    this.calls = 0;
    this.acts = new Map(acts);
    this.failures = new Set(failures);
  }
  now(): number {
    return this.clock;
  }
  async files(dir = this.dir): Promise<Map<string, string>> {
    const all = new Map<string, string>();

    for (const entry of await this.inner.list(dir)) {
      const path = this.inner.join(dir, entry.name);

      if (entry.kind === 'dir') {
        for (const [file, text] of await this.files(path)) {
          all.set(file, text);
        }
      } else {
        all.set(path, await this.inner.readText(path));
      }
    }

    return all;
  }
  /** Another program acts; every file it changed is one event. */
  async outside(act: () => Promise<unknown>): Promise<void> {
    const before = await this.files();

    await act();
    const after = await this.files();

    for (const path of new Set([...before.keys(), ...after.keys()])) {
      const [was, is] = [before.get(path) ?? null, after.get(path) ?? null];

      if (was !== is) {
        this.events.push({
          at: (this.clock += 1),
          who: 'outside',
          op: 'touch',
          path,
          failed: false,
          before: was,
          after: is,
        });
      }
    }
  }

  private async text(path: string): Promise<string | null> {
    return this.inner.readText(path).catch(() => null);
  }
  private async go<Value>(op: Op, path: string, call: () => Promise<Value>): Promise<Value> {
    this.calls += 1;
    const index = this.calls;
    const act = this.acts.get(index);

    if (act !== undefined) {
      await this.outside(act);
    }

    const at = (this.clock += 1);
    const before = await this.text(path);
    const note = (failed: boolean, after: string | null) =>
      this.events.push({ at, who: 'window', op, path, failed, before, after });

    if (this.failures.has(index)) {
      note(true, before);

      throw new StorageError('io', `broken ${op}: ${path}`, { path });
    }

    try {
      const result = await call();

      note(false, await this.text(path));

      return result;
    } catch (error) {
      note(false, await this.text(path));

      throw error;
    }
  }

  join(...parts: string[]): string {
    return this.inner.join(...parts);
  }
  readText(path: string): Promise<string> {
    return this.go('readText', path, () => this.inner.readText(path));
  }
  readBytes(path: string): Promise<Uint8Array> {
    return this.go('readBytes', path, () => this.inner.readBytes(path));
  }
  writeText(path: string, text: string): Promise<void> {
    return this.go('writeText', path, () => this.inner.writeText(path, text));
  }
  writeBytes(path: string, bytes: Uint8Array): Promise<void> {
    return this.go('writeBytes', path, () => this.inner.writeBytes(path, bytes));
  }
  exists(path: string): Promise<boolean> {
    return this.go('exists', path, () => this.inner.exists(path));
  }
  list(dir: string): Promise<StorageEntry[]> {
    return this.go('list', dir, () => this.inner.list(dir));
  }
  mkdir(dir: string): Promise<void> {
    return this.go('mkdir', dir, () => this.inner.mkdir(dir));
  }
  remove(path: string): Promise<void> {
    return this.go('remove', path, () => this.inner.remove(path));
  }
  removeEmptyDir(path: string): Promise<void> {
    return this.go('removeEmptyDir', path, () => this.inner.removeEmptyDir(path));
  }
}
