import type { STORAGE_ENTRY_KIND } from '@/common/constants/storage/storage-entry-kind';
import type { STORAGE_OP } from '@/common/constants/storage/storage-op';

/** `encoded` is the base64 of `bytes`: filled by the first snapshot that needs it; a rewrite makes a new node. */
export type StoredNode = StoredDirNode | StoredFileNode;

export interface StoredDirNode {
  kind: typeof STORAGE_ENTRY_KIND.dir;
}

export interface StoredFileNode {
  kind: typeof STORAGE_ENTRY_KIND.file;
  bytes: Uint8Array;
  encoded?: string;
}

/** The part of `sessionStorage` the snapshot needs; passed in so this layer never touches globals. */
export interface SnapshotStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface MemoryStorageOptions {
  delayMs?: number;
  /** Keeps a copy of the content in `store[key]`: restored on creation, rewritten after each change. */
  snapshot?: SnapshotTarget;
}

export interface SnapshotTarget {
  store: SnapshotStore;
  key: string;
}

/** One storage operation of the log (`startLog` / `takeLog`). */
export interface StorageLogEntry {
  op:
    | typeof STORAGE_OP.readText
    | typeof STORAGE_OP.readBytes
    | typeof STORAGE_OP.writeText
    | typeof STORAGE_OP.writeBytes
    | typeof STORAGE_OP.exists
    | typeof STORAGE_OP.list
    | typeof STORAGE_OP.mkdir
    | typeof STORAGE_OP.remove
    | typeof STORAGE_OP.removeEmptyDir;
  path: string;
}

export type SnapshotNode = SnapshotDirNode | SnapshotFileNode;

export interface SnapshotDirNode {
  path: string;
  kind: typeof STORAGE_ENTRY_KIND.dir;
}

export interface SnapshotFileNode {
  path: string;
  kind: typeof STORAGE_ENTRY_KIND.file;
  data: string;
}

/** A write failure a test has asked for; `pathSuffix`: only of a path that ends with it. */
export interface InjectedWriteFailure {
  pathSuffix: string | undefined;
}

/** The estimated size of the snapshot at which `setItem` threw, and what it threw. */
export interface RefusedSnapshot {
  chars: number;
  cause: unknown;
}

/** What writing the snapshot of a storage needs and keeps between its changes. */
export interface SnapshotKeeper {
  readonly nodes: Map<string, StoredNode>;
  readonly target: SnapshotTarget | undefined;
  /**
   * The estimate at which `setItem` last threw. While the estimate stays at or above it the store would refuse
   * again, so the state is not encoded at all (an encode of a multi-megabyte state is tens of ms per write).
   */
  refusedAtChars: RefusedSnapshot | undefined;
}

/** A snapshot as it was parsed, before its version and nodes are checked. */
export interface RawSnapshot {
  version?: unknown;
  nodes?: unknown;
}
