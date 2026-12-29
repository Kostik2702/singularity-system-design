/** `encoded` is the base64 of `bytes`: filled by the first snapshot that needs it; a rewrite makes a new node. */
export type StoredNode = StoredDirNode | StoredFileNode;

export interface StoredDirNode {
  kind: 'dir';
}

export interface StoredFileNode {
  kind: 'file';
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

export type SnapshotNode = SnapshotDirNode | SnapshotFileNode;

export interface SnapshotDirNode {
  path: string;
  kind: 'dir';
}

export interface SnapshotFileNode {
  path: string;
  kind: 'file';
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

/** A snapshot as it was parsed, before its version and nodes are checked. */
export interface RawSnapshot {
  version?: unknown;
  nodes?: unknown;
}
