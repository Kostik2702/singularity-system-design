import { compareCodeUnits, joinPath } from '../../adapter';
import type { StorageAdapter, StorageEntry } from '../../adapter';
import { StorageError } from '../../errors';
import { SLICED_ABOVE_CHARS, encodeTextSliced, orderedByKey } from '../encode-sliced';

/** `encoded` is the base64 of `bytes`: filled by the first snapshot that needs it; a rewrite makes a new node. */
type Node = { kind: 'dir' } | { kind: 'file'; bytes: Uint8Array; encoded?: string };

/** The part of `sessionStorage` the snapshot needs; passed in so this layer never touches globals. */
export interface SnapshotStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface MemoryStorageOptions {
  delayMs?: number;
  /** Keeps a copy of the content in `store[key]`: restored on creation, rewritten after each change. */
  snapshot?: { store: SnapshotStore; key: string };
}

const SNAPSHOT_VERSION = 1;

/**
 * A snapshot estimated above this many characters is not even encoded. No browser keeps more than this
 * in `sessionStorage` (Chrome and Safari about 5 M characters), so `setItem` would only throw after the
 * whole storage had been encoded: with a 14 MB file that was a 1.6 s task on every write.
 */
const SNAPSHOT_MAX_CHARS = 10 * 1024 * 1024;
const SNAPSHOT_ENVELOPE_CHARS = 40;
const SNAPSHOT_NODE_CHARS = 40;

/** One storage operation of the log (`startLog` / `takeLog`). */
export interface StorageLogEntry {
  op:
    | 'readText'
    | 'readBytes'
    | 'writeText'
    | 'writeBytes'
    | 'exists'
    | 'list'
    | 'mkdir'
    | 'remove'
    | 'removeEmptyDir';
  path: string;
}

type SnapshotNode = { path: string; kind: 'dir' } | { path: string; kind: 'file'; data: string };

function toBase64(bytes: Uint8Array): string {
  let binary = '';

  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }

  return btoa(binary);
}

function fromBase64(data: string): Uint8Array {
  return Uint8Array.from(atob(data), (char) => char.charCodeAt(0));
}

function segmentsOf(path: string): string[] {
  return path.split('/').filter((segment) => segment !== '');
}

export class MemoryStorage implements StorageAdapter {
  // Keyed by normalised path ('/a/b'); the root '/' is an implicit directory.
  private readonly nodes = new Map<string, Node>();
  /** Pending injected write failure: any write, or only a path ending with `pathSuffix`. */
  private failNext: { pathSuffix: string | undefined } | undefined;
  /** `undefined` while the log is off: nothing is recorded and no memory grows. */
  private log: StorageLogEntry[] | undefined;
  private delayMs: number;
  /**
   * Every change of one path lands in the order of the calls, though a long text takes longer to encode; a read of the
   * path waits for the changes called before it, as it did when every change was done in the turn of its call.
   */
  private readonly ordered = orderedByKey();

  private readonly snapshot: MemoryStorageOptions['snapshot'];
  /**
   * The estimate at which `setItem` last threw. While the estimate stays at or above it the store would refuse
   * again, so the state is not encoded at all (an encode of a multi-megabyte state is tens of ms per write).
   */
  private refusedAtChars: { chars: number; cause: unknown } | undefined;

  constructor(options: MemoryStorageOptions = {}) {
    this.delayMs = options.delayMs ?? 0;
    this.snapshot = options.snapshot;

    if (this.snapshot !== undefined) {
      this.restore(this.snapshot);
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
    const key = this.key(path);

    if (key === '/') {
      throw new StorageError('io', 'Cannot write to the root', { path });
    }

    if (this.nodes.get(key)?.kind === 'dir') {
      throw new StorageError('io', `Is a directory: ${path}`, { path });
    }

    let ancestor = '';

    for (const segment of segmentsOf(path).slice(0, -1)) {
      ancestor += `/${segment}`;
      const node = this.nodes.get(ancestor);

      if (node?.kind === 'file') {
        throw new StorageError('not_a_directory', `Not a directory: ${ancestor}`, { path });
      }

      if (node === undefined) {
        this.nodes.set(ancestor, { kind: 'dir' });
      }
    }

    this.nodes.set(key, { kind: 'file', bytes: new TextEncoder().encode(text) });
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
    this.record('readText', path);
    await this.pause();
    await this.afterChanges(path);
    const node = this.nodes.get(this.key(path));

    if (node === undefined) {
      throw new StorageError('not_found', `No such file: ${path}`, { path });
    }

    if (node.kind === 'dir') {
      throw new StorageError('io', `Is a directory: ${path}`, { path });
    }

    return new TextDecoder().decode(node.bytes);
  }

  async readBytes(path: string): Promise<Uint8Array> {
    this.record('readBytes', path);
    await this.pause();
    await this.afterChanges(path);
    const node = this.nodes.get(this.key(path));

    if (node === undefined) {
      throw new StorageError('not_found', `No such file: ${path}`, { path });
    }

    if (node.kind === 'dir') {
      throw new StorageError('io', `Is a directory: ${path}`, { path });
    }

    return node.bytes.slice();
  }

  async writeText(path: string, text: string): Promise<void> {
    this.record('writeText', path);
    await this.pause();
    await this.ordered(this.key(path), async () => {
      // a long text is encoded in slices (NFR-21b); a short one in the same turn as the commit
      const bytes =
        text.length > SLICED_ABOVE_CHARS
          ? await encodeTextSliced(text)
          : new TextEncoder().encode(text);

      this.commit(path, () => this.write(path, bytes));
    });
  }

  async writeBytes(path: string, bytes: Uint8Array): Promise<void> {
    this.record('writeBytes', path);
    // Copied now: the caller may reuse its buffer while an earlier change of the path is still pending.
    const copy = bytes.slice();

    await this.pause();
    await this.ordered(this.key(path), async () => {
      this.commit(path, () => this.write(path, copy));
    });
  }

  /** Same read guarantee as `readText`: it sees a change called before it, awaited or not. */
  async exists(path: string): Promise<boolean> {
    this.record('exists', path);
    await this.pause();
    await this.afterChanges(path);
    const key = this.key(path);

    return key === '/' || this.nodes.has(key);
  }

  async list(dir: string): Promise<StorageEntry[]> {
    this.record('list', dir);
    await this.pause();
    await this.afterChanges(dir);
    const key = this.key(dir);

    this.expectDir(key, dir);
    const prefix = key === '/' ? '/' : `${key}/`;
    const entries: StorageEntry[] = [];

    for (const [nodeKey, node] of this.nodes) {
      if (!nodeKey.startsWith(prefix)) {
        continue;
      }

      const name = nodeKey.slice(prefix.length);

      if (name !== '' && !name.includes('/')) {
        entries.push({ name, kind: node.kind });
      }
    }

    return entries.sort((a, b) => compareCodeUnits(a.name, b.name));
  }

  async mkdir(dir: string): Promise<void> {
    this.record('mkdir', dir);
    await this.pause();
    await this.ordered(this.key(dir), async () => {
      const segments = segmentsOf(dir);

      this.commit(dir, () => {
        let key = '';

        segments.forEach((segment, index) => {
          key += `/${segment}`;
          const node = this.nodes.get(key);

          if (node === undefined) {
            this.nodes.set(key, { kind: 'dir' });
          } else if (node.kind === 'file') {
            const isTarget = index === segments.length - 1;

            throw new StorageError(
              isTarget ? 'already_exists' : 'not_a_directory',
              isTarget ? `A file already exists at ${dir}` : `Not a directory: ${key}`,
              { path: dir },
            );
          }
        });
      });
    });
  }

  async remove(path: string): Promise<void> {
    this.record('remove', path);
    await this.pause();
    await this.ordered(this.key(path), async () => {
      const key = this.key(path);

      if (key === '/') {
        throw new StorageError('io', 'Cannot remove the root', { path });
      }

      if (!this.nodes.has(key)) {
        throw new StorageError('not_found', `No such path: ${path}`, { path });
      }

      const prefix = `${key}/`;

      this.commit(path, () => {
        for (const nodeKey of [...this.nodes.keys()]) {
          if (nodeKey === key || nodeKey.startsWith(prefix)) {
            this.nodes.delete(nodeKey);
          }
        }
      });
    });
  }

  async removeEmptyDir(path: string): Promise<void> {
    this.record('removeEmptyDir', path);
    await this.pause();
    await this.ordered(this.key(path), async () => {
      // No await from here to the delete: the emptiness is checked and the directory removed in one step.
      const key = this.key(path);

      if (key === '/') {
        throw new StorageError('io', 'Cannot remove the root', { path });
      }

      const node = this.nodes.get(key);

      if (node === undefined) {
        throw new StorageError('not_found', `No such path: ${path}`, { path });
      }

      if (node.kind === 'file') {
        throw new StorageError('not_a_directory', `Not a directory: ${path}`, { path });
      }

      const prefix = `${key}/`;

      for (const nodeKey of this.nodes.keys()) {
        if (nodeKey.startsWith(prefix)) {
          throw new StorageError('not_empty', `Directory is not empty: ${path}`, { path });
        }
      }

      this.commit(path, () => this.nodes.delete(key));
    });
  }

  join(...parts: string[]): string {
    return joinPath(...parts);
  }

  private restore({ store, key }: NonNullable<MemoryStorageOptions['snapshot']>): void {
    try {
      const raw = store.getItem(key);

      if (raw === null) {
        return;
      }

      const parsed: unknown = JSON.parse(raw);

      if (typeof parsed !== 'object' || parsed === null) {
        return;
      }

      const { version, nodes } = parsed as { version?: unknown; nodes?: unknown };

      if (version !== SNAPSHOT_VERSION || !Array.isArray(nodes)) {
        return;
      }

      const restored = new Map<string, Node>();

      for (const item of nodes as SnapshotNode[]) {
        if (typeof item.path !== 'string') {
          return;
        }

        if (item.kind === 'dir') {
          restored.set(item.path, { kind: 'dir' });
        } else if (item.kind === 'file' && typeof item.data === 'string') {
          restored.set(item.path, {
            kind: 'file',
            bytes: fromBase64(item.data),
            encoded: item.data,
          });
        } else {
          return;
        }
      }

      for (const [path, node] of restored) {
        this.nodes.set(path, node);
      }
    } catch {
      // A broken snapshot means an empty storage, not a failed start.
      this.nodes.clear();
    }
  }

  /**
   * Runs `mutate` and, with a snapshot, writes the snapshot; a snapshot that is not written (over the limit, or
   * `setItem` threw) takes the change back and rejects with `io`, as a failed write to disk does: the caller never
   * sees a success the next page load would not show. Without a snapshot it is just `mutate`.
   */
  private commit(path: string, mutate: () => void): void {
    const { snapshot } = this;

    if (snapshot === undefined) {
      mutate();

      return;
    }

    const before = new Map(this.nodes);

    mutate();

    try {
      this.persist(snapshot, path);
    } catch (error) {
      this.nodes.clear();

      for (const [key, node] of before) {
        this.nodes.set(key, node);
      }

      throw error;
    }
  }

  private persist(
    { store, key }: NonNullable<MemoryStorageOptions['snapshot']>,
    path: string,
  ): void {
    // Over the limit the old snapshot stays as it is, exactly as after a `setItem` that threw.
    const estimate = this.estimateSnapshotChars();

    if (estimate > SNAPSHOT_MAX_CHARS) {
      throw new StorageError('io', `Session snapshot is too large to save: ${path}`, { path });
    }

    if (this.refusedAtChars !== undefined && estimate >= this.refusedAtChars.chars) {
      throw new StorageError('io', `Session snapshot was not saved: ${path}`, {
        path,
        cause: this.refusedAtChars.cause,
      });
    }

    const nodes: SnapshotNode[] = [];

    for (const [nodePath, node] of this.nodes) {
      if (node.kind === 'dir') {
        nodes.push({ path: nodePath, kind: 'dir' });
      } else {
        node.encoded ??= toBase64(node.bytes);
        nodes.push({ path: nodePath, kind: 'file', data: node.encoded });
      }
    }

    try {
      store.setItem(key, JSON.stringify({ version: SNAPSHOT_VERSION, nodes }));
      this.refusedAtChars = undefined;
    } catch (cause) {
      this.refusedAtChars = { chars: estimate, cause };

      throw new StorageError('io', `Session snapshot was not saved: ${path}`, { path, cause });
    }
  }

  private estimateSnapshotChars(): number {
    let chars = SNAPSHOT_ENVELOPE_CHARS;

    for (const [path, node] of this.nodes) {
      chars += path.length + SNAPSHOT_NODE_CHARS;

      if (node.kind === 'file') {
        chars += Math.ceil(node.bytes.length / 3) * 4;
      }
    }

    return chars;
  }

  private key(path: string): string {
    return `/${segmentsOf(path).join('/')}`;
  }

  /** Waits for the changes of this path called before now; with none pending it awaits nothing itself (the read still takes its own microtasks). */
  private async afterChanges(path: string): Promise<void> {
    const pending = this.ordered.settled(this.key(path));

    if (pending !== undefined) {
      await pending;
    }
  }

  private record(op: StorageLogEntry['op'], path: string): void {
    this.log?.push({ op, path });
  }

  private async pause(): Promise<void> {
    if (this.delayMs > 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, this.delayMs));
    }
  }

  private expectDir(key: string, path: string): void {
    if (key === '/') {
      return;
    }

    const node = this.nodes.get(key);

    if (node === undefined) {
      throw new StorageError('not_found', `No such directory: ${path}`, { path });
    }

    if (node.kind === 'file') {
      throw new StorageError('not_a_directory', `Not a directory: ${path}`, { path });
    }
  }

  private write(path: string, bytes: Uint8Array): void {
    if (
      this.failNext !== undefined &&
      (this.failNext.pathSuffix === undefined || path.endsWith(this.failNext.pathSuffix))
    ) {
      this.failNext = undefined;

      throw new StorageError('io', `Injected write failure: ${path}`, { path });
    }

    const key = this.key(path);

    if (key === '/') {
      throw new StorageError('io', 'Cannot write to the root', { path });
    }

    const existing = this.nodes.get(key);

    if (existing?.kind === 'dir') {
      throw new StorageError('io', `Is a directory: ${path}`, { path });
    }

    const segments = segmentsOf(path);
    let ancestor = '';

    for (const segment of segments.slice(0, -1)) {
      ancestor += `/${segment}`;
      const node = this.nodes.get(ancestor);

      if (node === undefined) {
        throw new StorageError('not_found', `Parent directory missing: ${path}`, { path });
      }

      if (node.kind === 'file') {
        throw new StorageError('not_a_directory', `Not a directory: ${ancestor}`, { path });
      }
    }

    this.nodes.set(key, { kind: 'file', bytes });
  }
}
