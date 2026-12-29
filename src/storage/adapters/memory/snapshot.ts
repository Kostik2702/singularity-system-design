import type {
  RawSnapshot,
  RefusedSnapshot,
  SnapshotKeeper,
  SnapshotNode,
  SnapshotTarget,
  StoredNode,
} from '../../../common/types/storage/memory-storage';
import { STORAGE_ERROR } from '../../../common/constants/storage/storage-error';
import { STORAGE_ENTRY_KIND } from '../../../common/constants/storage/storage-entry-kind';
import { StorageError } from '../../errors';

const SNAPSHOT_VERSION = 1;

/**
 * A snapshot estimated above this many characters is not even encoded. No browser keeps more than this
 * in `sessionStorage` (Chrome and Safari about 5 M characters), so `setItem` would only throw after the
 * whole storage had been encoded: with a 14 MB file that was a 1.6 s task on every write.
 */
const SNAPSHOT_MAX_CHARS = 10_485_760;
const SNAPSHOT_ENVELOPE_CHARS = 40;
const SNAPSHOT_NODE_CHARS = 40;
const BASE64_CHUNK_BYTES = 32_768;
const BASE64_GROUP_BYTES = 3;
const BASE64_GROUP_CHARS = 4;

function toBase64(bytes: Uint8Array): string {
  let binary = '';

  for (let i = 0; i < bytes.length; i += BASE64_CHUNK_BYTES) {
    binary += String.fromCharCode(...bytes.subarray(i, i + BASE64_CHUNK_BYTES));
  }

  return btoa(binary);
}

function fromBase64(data: string): Uint8Array {
  return Uint8Array.from(atob(data), (char) => char.charCodeAt(0));
}

/** `undefined`: the entry is not one a snapshot writes. */
function storedNodeOf(item: SnapshotNode): StoredNode | undefined {
  if (item.kind === STORAGE_ENTRY_KIND.dir) {
    return { kind: STORAGE_ENTRY_KIND.dir };
  }

  if (item.kind === STORAGE_ENTRY_KIND.file && typeof item.data === 'string') {
    return { kind: STORAGE_ENTRY_KIND.file, bytes: fromBase64(item.data), encoded: item.data };
  }

  return undefined;
}

/** The content of a parsed snapshot; `undefined` when any part of it is not as written. */
function storedNodesOf(parsed: unknown): Map<string, StoredNode> | undefined {
  if (typeof parsed !== 'object' || parsed === null) {
    return undefined;
  }

  const { version, nodes } = parsed as RawSnapshot;

  if (version !== SNAPSHOT_VERSION || !Array.isArray(nodes)) {
    return undefined;
  }

  const restored = new Map<string, StoredNode>();

  for (const item of nodes as SnapshotNode[]) {
    if (typeof item.path !== 'string') {
      return undefined;
    }

    const node = storedNodeOf(item);

    if (node === undefined) {
      return undefined;
    }

    restored.set(item.path, node);
  }

  return restored;
}

export function restoreSnapshot(
  nodes: Map<string, StoredNode>,
  { store, key }: SnapshotTarget,
): void {
  try {
    const raw = store.getItem(key);

    if (raw === null) {
      return;
    }

    const restored = storedNodesOf(JSON.parse(raw));

    if (restored === undefined) {
      return;
    }

    for (const [path, node] of restored) {
      nodes.set(path, node);
    }
  } catch {
    // A broken snapshot means an empty storage, not a failed start.
    nodes.clear();
  }
}

function estimateSnapshotChars(nodes: Map<string, StoredNode>): number {
  let chars = SNAPSHOT_ENVELOPE_CHARS;

  for (const [path, node] of nodes) {
    chars += path.length + SNAPSHOT_NODE_CHARS;

    if (node.kind === STORAGE_ENTRY_KIND.file) {
      chars += Math.ceil(node.bytes.length / BASE64_GROUP_BYTES) * BASE64_GROUP_CHARS;
    }
  }

  return chars;
}

function notSavedError(path: string, cause: unknown): StorageError {
  return new StorageError(STORAGE_ERROR.io, `Session snapshot was not saved: ${path}`, {
    path,
    cause,
  });
}

function expectSnapshotFits(
  refused: RefusedSnapshot | undefined,
  estimate: number,
  path: string,
): void {
  if (estimate > SNAPSHOT_MAX_CHARS) {
    throw new StorageError(STORAGE_ERROR.io, `Session snapshot is too large to save: ${path}`, {
      path,
    });
  }

  if (refused !== undefined && estimate >= refused.chars) {
    throw notSavedError(path, refused.cause);
  }
}

/** The entries as the snapshot writes them; the base64 of a file is kept on its node for the next time. */
function snapshotNodesOf(nodes: Map<string, StoredNode>): SnapshotNode[] {
  const written: SnapshotNode[] = [];

  for (const [path, node] of nodes) {
    if (node.kind === STORAGE_ENTRY_KIND.dir) {
      written.push({ path, kind: STORAGE_ENTRY_KIND.dir });
    } else {
      node.encoded ??= toBase64(node.bytes);
      written.push({ path, kind: STORAGE_ENTRY_KIND.file, data: node.encoded });
    }
  }

  return written;
}

function persistSnapshot(
  keeper: SnapshotKeeper,
  { store, key }: SnapshotTarget,
  path: string,
): void {
  // Over the limit the old snapshot stays as it is, exactly as after a `setItem` that threw.
  const estimate = estimateSnapshotChars(keeper.nodes);

  expectSnapshotFits(keeper.refusedAtChars, estimate, path);
  const nodes = snapshotNodesOf(keeper.nodes);

  try {
    store.setItem(key, JSON.stringify({ version: SNAPSHOT_VERSION, nodes }));
    keeper.refusedAtChars = undefined;
  } catch (cause) {
    keeper.refusedAtChars = { chars: estimate, cause };

    throw notSavedError(path, cause);
  }
}

/**
 * Runs `mutate` and, with a snapshot, writes the snapshot; a snapshot that is not written (over the limit, or
 * `setItem` threw) takes the change back and rejects with `io`, as a failed write to disk does: the caller never
 * sees a success the next page load would not show. Without a snapshot it is just `mutate`.
 */
export function commitChange(keeper: SnapshotKeeper, path: string, mutate: () => void): void {
  const { nodes, target } = keeper;

  if (target === undefined) {
    mutate();

    return;
  }

  const before = new Map(nodes);

  mutate();

  try {
    persistSnapshot(keeper, target, path);
  } catch (error) {
    nodes.clear();

    for (const [key, node] of before) {
      nodes.set(key, node);
    }

    throw error;
  }
}
