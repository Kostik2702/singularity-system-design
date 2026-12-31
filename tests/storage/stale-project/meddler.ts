// The storage of one window with another program inside every operation. All that happens to a file is kept on one
// clock, so a model judges by what was read and written; the code under test is not asked.
import type { StorageAdapter, StorageEntry } from '@/common/types/storage/adapter';
import { StorageError } from '@/storage/errors';
import type { LoggedOp } from './support';

export interface Event {
  at: number;
  who: 'window' | 'outside';
  op: LoggedOp | 'touch';
  path: string;
  hasFailed: boolean;
  /** The text before the call; null when there was no file. */
  before: string | null;
  /** The text after it. */
  after: string | null;
}

interface JudgedPath extends WriteQuestion {
  path: string;
}

interface WriteQuestion {
  events: readonly Event[];
  files: ReadonlyMap<string, string>;
  dir: string;
  schemaId: string;
  isUnreadable: boolean;
}

function isContractsWrite(event: Event): boolean {
  return event.path.endsWith('.contracts.json');
}

/** The file that the first look at project.json after `wrote` names for the schema; undefined when it names none. */
function fileNamedAfter(mine: readonly Event[], wrote: Event, { dir, schemaId }: WriteQuestion) {
  const look = mine.find(
    (event) =>
      event.at > wrote.at && event.op === 'readText' && event.path === `${dir}/project.json`,
  );

  if (look === undefined || look.hasFailed || look.after === null) {
    return undefined;
  }

  const { schemas } = JSON.parse(look.after) as { schemas: { id: string; file: string }[] };

  return schemas.find((schema) => schema.id === schemaId)?.file;
}

/**
 * What a refusal must say of the contracts, by the events alone: of the file named by the first look at project.json
 * after the last write of them, else of the one written. `undefined`: nobody could know.
 */
export function writtenBy(question: WriteQuestion): { path: string; is: boolean | undefined } {
  const { events, dir } = question;
  const mine = events.filter((event) => event.who === 'window');
  const wrote = mine.findLast(
    (event) => event.op === 'writeText' && isContractsWrite(event) && !event.hasFailed,
  );

  if (wrote === undefined) {
    return { path: '', is: false };
  }

  const file = fileNamedAfter(mine, wrote, question);

  if (file !== undefined && !file.startsWith('schemas/')) {
    return { path: file, is: false };
  }

  const path =
    file === undefined ? wrote.path : `${dir}/${file.replace(/\.json$/, '.contracts.json')}`;

  return judgedAt(mine, wrote, { ...question, path });
}

/** What the events say of the file at `path`, written or not by the last write of contracts `wrote`. */
function judgedAt(
  mine: readonly Event[],
  wrote: Event,
  { events, files, path, isUnreadable }: JudgedPath,
): { path: string; is: boolean | undefined } {
  const check = mine.findLast(
    (event) => event.at > wrote.at && event.op === 'readBytes' && event.path === path,
  );

  if (check?.hasFailed && check === mine[mine.length - 1]) {
    return { path, is: isUnreadable };
  }

  // A name that is not the one written must have been looked at: without a look the disk is what counts
  const since = check?.at ?? (path === wrote.path ? wrote.at : Infinity);
  const isLater = events.some(
    (event) => event.who === 'outside' && event.path === path && event.at > since,
  );

  return { path, is: isLater ? undefined : files.get(path) === wrote.after };
}

export class Meddler implements StorageAdapter {
  events: Event[] = [];
  fileMark?: (path: string) => Promise<string | null>;
  private clock = 0;
  private calls = 0;
  private acts = new Map<number, () => Promise<void>>();
  private failures = new Set<number>();

  constructor(
    readonly inner: StorageAdapter,
    /** The folder watched while another program acts. */
    readonly dir: string,
  ) {
    if (inner.fileMark !== undefined) {
      this.fileMark = (path) =>
        this.go('fileMark', path, () => inner.fileMark?.(path) ?? Promise.resolve(null));
    }
  }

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
        this.clock += 1;
        this.events.push({
          at: this.clock,
          who: 'outside',
          op: 'touch',
          path,
          hasFailed: false,
          before: was,
          after: is,
        });
      }
    }
  }

  private async text(path: string): Promise<string | null> {
    return this.inner.readText(path).catch(() => null);
  }
  private async go<Value>(op: LoggedOp, path: string, call: () => Promise<Value>): Promise<Value> {
    this.calls += 1;
    const index = this.calls;
    const act = this.acts.get(index);

    if (act !== undefined) {
      await this.outside(act);
    }

    this.clock += 1;
    const at = this.clock;
    const before = await this.text(path);
    const note = ({ hasFailed, after }: Pick<Event, 'hasFailed' | 'after'>) =>
      this.events.push({ at, who: 'window', op, path, hasFailed, before, after });

    if (this.failures.has(index)) {
      note({ hasFailed: true, after: before });

      throw new StorageError('io', `broken ${op}: ${path}`, { path });
    }

    try {
      const result = await call();

      note({ hasFailed: false, after: await this.text(path) });

      return result;
    } catch (error) {
      note({ hasFailed: false, after: await this.text(path) });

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
