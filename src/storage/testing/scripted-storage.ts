import type { StorageAdapter, StorageEntry } from '@/common/types/storage/adapter';
import type { FailureScript, PathMatch } from '@/common/types/storage/scripted-storage';
import { STORAGE_OP } from '@/common/constants/storage/storage-op';
import { STORAGE_ERROR } from '@/common/constants/storage/storage-error';
import { StorageError } from '@/storage/errors';
import { pathKey } from '@/storage/adapters/encode-sliced';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';

export type StorageOp =
  | typeof STORAGE_OP.readText
  | typeof STORAGE_OP.readBytes
  | typeof STORAGE_OP.writeText
  | typeof STORAGE_OP.writeBytes
  | typeof STORAGE_OP.exists
  | typeof STORAGE_OP.list
  | typeof STORAGE_OP.mkdir
  | typeof STORAGE_OP.remove
  | typeof STORAGE_OP.removeEmptyDir
  | typeof STORAGE_OP.fileMark;

export interface HeldCall {
  /** Settles when a call has reached the hold: it is parked and has not touched the inner storage yet. */
  reached: Promise<void>;
  /** The parked call goes on to the inner storage. */
  release: () => void;
  /** The parked call rejects instead, without touching the inner storage. */
  fail: (error?: Error) => void;
}

export interface LoggedCall {
  op: StorageOp;
  path: string;
}

interface Failure {
  op: StorageOp;
  isMatch: (path: string) => boolean;
  times: number;
  error: Error | undefined;
  isAfterInner: boolean;
}

interface Hold {
  op: StorageOp;
  isMatch: (path: string) => boolean;
  reach: () => void;
  open: Promise<void>;
}

function matcherOf(match: PathMatch): (path: string) => boolean {
  return typeof match === 'string' ? (path) => path.startsWith(match) : match;
}

/**
 * A storage that does what the inner one does, except where the test scripted otherwise: a call can be made
 * to fail (`failOn`) or be parked (`hold`). Both act BEFORE the inner storage, as a failing atomic adapter keeps the
 * old content; only `isAfterInner` fails a call after it. Every call is logged at its start.
 */
export class ScriptedStorage<
  Adapter extends StorageAdapter = StorageAdapter,
> implements StorageAdapter {
  readonly log: LoggedCall[] = [];
  private readonly failures: Failure[] = [];
  private readonly holds: Hold[] = [];
  private readonly marks = new Map<string, string | null>();

  constructor(readonly inner: Adapter) {}

  /**
   * The next `times` calls of `op` on a path accepted by `match` (every path by default) reject with an `io`
   * `StorageError`, or with `error`. `Infinity` keeps failing until `clearFailures()`.
   */
  failOn(op: StorageOp, script: FailureScript = {}): void {
    const { match = () => true, times = 1, error, isAfterInner = false } = script;

    this.failures.push({ op, isMatch: matcherOf(match), times, error, isAfterInner });
  }

  clearFailures(): void {
    this.failures.length = 0;
  }

  /** The next call of `op` on a path accepted by `match` is parked until `release()` or `fail()`. */
  hold(op: StorageOp, match: PathMatch = () => true): HeldCall {
    let reach = () => {};
    let release = () => {};
    let reject: (error: Error) => void = () => {};
    const reached = new Promise<void>((resolve) => {
      reach = resolve;
    });
    const open = new Promise<void>((resolve, rejectOpen) => {
      release = resolve;
      reject = rejectOpen;
    });

    // `fail()` may come before the call is parked; the rejection is then taken when the call awaits it.
    open.catch(() => undefined);
    this.holds.push({ op, isMatch: matcherOf(match), reach, open });

    return {
      reached,
      release,
      fail: (error) =>
        reject(error ?? new StorageError(STORAGE_ERROR.io, `Injected ${op} failure (held)`)),
    };
  }

  /** `fileMark` of `path` answers `mark` instead of the inner storage, until `clearFileMark(path)`. */
  setFileMark(path: string, mark: string | null): void {
    this.marks.set(pathKey(path), mark);
  }

  clearFileMark(path: string): void {
    this.marks.delete(pathKey(path));
  }

  readText(path: string): Promise<string> {
    return this.run(STORAGE_OP.readText, path, () => this.inner.readText(path));
  }

  readBytes(path: string): Promise<Uint8Array> {
    return this.run(STORAGE_OP.readBytes, path, () => this.inner.readBytes(path));
  }

  writeText(path: string, text: string): Promise<void> {
    return this.run(STORAGE_OP.writeText, path, () => this.inner.writeText(path, text));
  }

  writeBytes(path: string, bytes: Uint8Array): Promise<void> {
    return this.run(STORAGE_OP.writeBytes, path, () => this.inner.writeBytes(path, bytes));
  }

  exists(path: string): Promise<boolean> {
    return this.run(STORAGE_OP.exists, path, () => this.inner.exists(path));
  }

  list(dir: string): Promise<StorageEntry[]> {
    return this.run(STORAGE_OP.list, dir, () => this.inner.list(dir));
  }

  mkdir(dir: string): Promise<void> {
    return this.run(STORAGE_OP.mkdir, dir, () => this.inner.mkdir(dir));
  }

  remove(path: string): Promise<void> {
    return this.run(STORAGE_OP.remove, path, () => this.inner.remove(path));
  }

  removeEmptyDir(path: string): Promise<void> {
    return this.run(STORAGE_OP.removeEmptyDir, path, () => this.inner.removeEmptyDir(path));
  }

  fileMark(path: string): Promise<string | null> {
    return this.run(STORAGE_OP.fileMark, path, () => this.answerMark(path));
  }

  join(...parts: string[]): string {
    return this.inner.join(...parts);
  }

  private answerMark(path: string): Promise<string | null> {
    const scripted = this.marks.get(pathKey(path));

    if (scripted !== undefined) {
      return Promise.resolve(scripted);
    }

    return this.inner.fileMark?.(path) ?? Promise.resolve(null);
  }

  /** The failure scripted for this call, one of its `times` spent. */
  private takeFailure(op: StorageOp, path: string): Failure | undefined {
    const failAt = this.failures.findIndex((entry) => entry.op === op && entry.isMatch(path));

    if (failAt < 0) {
      return undefined;
    }

    const failure = this.failures[failAt]!;

    failure.times -= 1;

    if (failure.times <= 0) {
      this.failures.splice(failAt, 1);
    }

    return failure;
  }

  private run<Value>(op: StorageOp, path: string, call: () => Promise<Value>): Promise<Value> {
    this.log.push({ op, path });
    const failure = this.takeFailure(op, path);

    if (failure !== undefined) {
      const error =
        failure.error ??
        new StorageError(STORAGE_ERROR.io, `Injected ${op} failure: ${path}`, { path });

      return failure.isAfterInner
        ? call().then(() => Promise.reject(error))
        : Promise.reject(error);
    }

    const holdAt = this.holds.findIndex((entry) => entry.op === op && entry.isMatch(path));

    if (holdAt >= 0) {
      const [held] = this.holds.splice(holdAt, 1);

      held!.reach();

      return held!.open.then(call);
    }

    return call();
  }
}

type TestStorage = ScriptedStorage<MemoryStorage>;

/** Logs every call in order; the failures and the held calls are scripted by the test. */
export function createScriptedStorage(): TestStorage {
  return new ScriptedStorage(new MemoryStorage());
}
