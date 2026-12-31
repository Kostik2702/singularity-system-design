import type { StorageAdapter, StorageEntry } from '@/common/types/storage/adapter';
import type {
  StoredNode,
  StoredFileNode,
  StorageLogEntry,
  MemoryStorageOptions,
  InjectedWriteFailure,
  SnapshotKeeper,
} from '@/common/types/storage/memory-storage';
import { STORAGE_ENTRY_KIND } from '@/common/constants/storage/storage-entry-kind';
import { STORAGE_ERROR } from '@/common/constants/storage/storage-error';
import { STORAGE_OP } from '@/common/constants/storage/storage-op';
import { joinPath } from '@/storage/adapter';
import { StorageError } from '@/storage/errors';
import {
  SLICED_ABOVE_CHARS,
  encodeTextSliced,
  orderedByKey,
  pathKey,
} from '@/storage/adapters/encode-sliced';
import { commitChange, restoreSnapshot } from './snapshot';
import {
  ROOT_KEY,
  emptyDirKey,
  fileNodeAt,
  listDir,
  makeDirs,
  placeFile,
  removableKey,
  removeSubtree,
  writeFile,
} from './tree';

function isFailureDue(failure: InjectedWriteFailure | undefined, path: string): boolean {
  return (
    failure !== undefined && (failure.pathSuffix === undefined || path.endsWith(failure.pathSuffix))
  );
}

export class MemoryStorage implements StorageAdapter {
  // Keyed by normalised path ('/a/b'); the root '/' is an implicit directory.
  private readonly nodes = new Map<string, StoredNode>();
  private failNext: InjectedWriteFailure | undefined;
  /** `undefined` while the log is off: nothing is recorded and no memory grows. */
  private log: StorageLogEntry[] | undefined;
  private delayMs: number;
  /**
   * Every change of one path lands in the order of the calls, though a long text takes longer to encode; a read of the
   * path waits for the changes called before it, as it did when every change was done in the turn of its call.
   */
  private readonly ordered = orderedByKey();

  private readonly keeper: SnapshotKeeper;

  /** By node, not by path: every write puts a new node, so it gets a new mark even for the same bytes. */
  private readonly marks = new WeakMap<StoredFileNode, string>();
  private markCount = 0;

  constructor(options: MemoryStorageOptions = {}) {
    const { snapshot } = options;

    this.delayMs = options.delayMs ?? 0;
    this.keeper = { nodes: this.nodes, target: snapshot, refusedAtChars: undefined };

    if (snapshot !== undefined) {
      restoreSnapshot(this.nodes, snapshot);
    }
  }

  /**
   * Test helper: the next writeText/writeBytes rejects with `io` and changes nothing. With `pathSuffix`
   * only a write whose path ends with it fails; other writes go through and leave the failure pending.
   */
  failNextWrite(pathSuffix?: string): void {
    this.failNext = { pathSuffix };
  }

  /** Test helper: every following operation starts executing after `ms` of timer time. */
  setDelay(ms: number): void {
    this.delayMs = ms;
  }

  /**
   * Test helper: puts a file (creating its folders) past the delay, the injected failure, the log and
   * the snapshot, so a fixture too big for `sessionStorage` can still be placed.
   */
  async putFile(path: string, text: string): Promise<void> {
    placeFile(this.nodes, path, text);
  }

  /** Test helper: starts recording the operations; until then nothing is recorded. */
  startLog(): void {
    this.log ??= [];
  }

  /** Test helper: the operations since `startLog` (or the last call); the log is emptied and stays on. */
  takeLog(): readonly StorageLogEntry[] {
    const taken = this.log ?? [];

    if (this.log !== undefined) {
      this.log = [];
    }

    return taken;
  }

  /**
   * Read guarantee (the same for `exists`, `readBytes`, `list`): a read called after a change of the same path was
   * called sees that change, whether or not the caller awaited the change. A read with no change pending may lag
   * by a microtask, so it is no proof that nothing was called before it.
   */
  async readText(path: string): Promise<string> {
    this.record(STORAGE_OP.readText, path);
    await this.pause();
    await this.afterChanges(path);

    return new TextDecoder().decode(fileNodeAt(this.nodes, path).bytes);
  }

  async readBytes(path: string): Promise<Uint8Array> {
    this.record(STORAGE_OP.readBytes, path);
    await this.pause();
    await this.afterChanges(path);

    return fileNodeAt(this.nodes, path).bytes.slice();
  }

  async writeText(path: string, text: string): Promise<void> {
    this.record(STORAGE_OP.writeText, path);
    await this.pause();

    await this.ordered(pathKey(path), async () => {
      // A long text is encoded in slices; a short one in the same turn as the commit
      const bytes =
        text.length > SLICED_ABOVE_CHARS
          ? await encodeTextSliced(text)
          : new TextEncoder().encode(text);

      commitChange(this.keeper, path, () => this.write(path, bytes));
    });
  }

  async writeBytes(path: string, bytes: Uint8Array): Promise<void> {
    this.record(STORAGE_OP.writeBytes, path);
    // Copied now: the caller may reuse its buffer while an earlier change of the path is still pending.
    const copy = bytes.slice();

    await this.pause();

    await this.ordered(pathKey(path), async () => {
      commitChange(this.keeper, path, () => this.write(path, copy));
    });
  }

  /** Same read guarantee as `readText`: it sees a change called before it, awaited or not. */
  async exists(path: string): Promise<boolean> {
    this.record(STORAGE_OP.exists, path);
    await this.pause();
    await this.afterChanges(path);
    const key = pathKey(path);

    return key === ROOT_KEY || this.nodes.has(key);
  }

  /** Null for a folder and a missing path. Same read guarantee as `readText`. */
  async fileMark(path: string): Promise<string | null> {
    this.record(STORAGE_OP.fileMark, path);
    await this.pause();
    await this.afterChanges(path);
    const node = this.nodes.get(pathKey(path));

    return node?.kind === STORAGE_ENTRY_KIND.file ? this.markOfNode(node) : null;
  }

  async list(dir: string): Promise<StorageEntry[]> {
    this.record(STORAGE_OP.list, dir);
    await this.pause();
    await this.afterChanges(dir);

    return listDir(this.nodes, dir);
  }

  async mkdir(dir: string): Promise<void> {
    this.record(STORAGE_OP.mkdir, dir);
    await this.pause();

    await this.ordered(pathKey(dir), async () => {
      commitChange(this.keeper, dir, () => makeDirs(this.nodes, dir));
    });
  }

  async remove(path: string): Promise<void> {
    this.record(STORAGE_OP.remove, path);
    await this.pause();

    await this.ordered(pathKey(path), async () => {
      const key = removableKey(this.nodes, path);

      commitChange(this.keeper, path, () => removeSubtree(this.nodes, key));
    });
  }

  async removeEmptyDir(path: string): Promise<void> {
    this.record(STORAGE_OP.removeEmptyDir, path);
    await this.pause();

    await this.ordered(pathKey(path), async () => {
      // No await from here to the delete: the emptiness is checked and the directory removed in one step.
      const key = emptyDirKey(this.nodes, path);

      commitChange(this.keeper, path, () => this.nodes.delete(key));
    });
  }

  join(...parts: string[]): string {
    return joinPath(...parts);
  }

  /**
   * Waits for the changes of this path called before now; with none pending it awaits nothing itself (the read still
   * takes its own microtasks).
   */
  private async afterChanges(path: string): Promise<void> {
    const pending = this.ordered.settled(pathKey(path));

    if (pending !== undefined) {
      await pending;
    }
  }

  private markOfNode(node: StoredFileNode): string {
    let mark = this.marks.get(node);

    if (mark === undefined) {
      this.markCount += 1;
      mark = String(this.markCount);
      this.marks.set(node, mark);
    }

    return mark;
  }

  private record(op: StorageLogEntry['op'], path: string): void {
    this.log?.push({ op, path });
  }

  private async pause(): Promise<void> {
    if (this.delayMs > 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, this.delayMs));
    }
  }

  private write(path: string, bytes: Uint8Array): void {
    if (isFailureDue(this.failNext, path)) {
      this.failNext = undefined;

      throw new StorageError(STORAGE_ERROR.io, `Injected write failure: ${path}`, { path });
    }

    writeFile(this.nodes, path, bytes);
  }
}
