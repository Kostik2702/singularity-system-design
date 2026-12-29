/** `encoded` is the base64 of `bytes`: filled by the first snapshot that needs it; a rewrite makes a new node. */
export type StoredNode = { kind: 'dir' } | { kind: 'file'; bytes: Uint8Array; encoded?: string };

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

export type SnapshotNode =
  { path: string; kind: 'dir' } | { path: string; kind: 'file'; data: string };
