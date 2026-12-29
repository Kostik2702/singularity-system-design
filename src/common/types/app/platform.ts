import type { StorageAdapter } from '@/common/types/storage/adapter';
import type { StorageLogEntry } from '@/common/types/storage/memory-storage';
import type { ValueOf } from '@/common/types/shared/value-of';
import type { PLATFORM_KIND } from '@/common/constants/features/platform-kind';

/** The part of a window close request the app answers: `preventDefault()` keeps the window open. */
export interface CloseRequest {
  preventDefault(): void;
}

/** Called for every request to close the window; the window closes unless it prevents it by the time it settles. */
export type CloseRequestHandler = (request: CloseRequest) => Promise<void>;

/**
 * Everything that depends on where the app runs. This is the one replaceable point: startup takes a
 * `PlatformLoader`, so tests run the whole startup without a real Tauri.
 */
export interface Platform {
  kind: ValueOf<typeof PLATFORM_KIND>;
  storage: StorageAdapter;
  /** Full path of the settings file in `storage`. */
  settingsPath: string;
  defaultProjectsRoot: string;
  pickDirectory(): Promise<string | null>;
  /**
   * Subscribes to the requests to close the window; resolves to the unsubscribe function. Absent in the
   * browser: the page warns through `beforeunload` instead. The platform closes the window itself once
   * `handler` settles without `preventDefault()`; when every such close not yet refused has failed (the window
   * stays), `onCloseFailed` is called.
   */
  onCloseRequested?(
    handler: CloseRequestHandler,
    onCloseFailed: (error: unknown) => void,
  ): Promise<() => void>;
}

export type PlatformLoader = () => Promise<Platform>;

/** Handle for end-to-end tests; exists only in the web build and acts on the storage the app uses. */
export interface SsdTestHandle {
  /** Without an argument: the next write fails. With one: the next write whose path ends with `pathSuffix`. */
  failNextWrite(pathSuffix?: string): void;
  setDelay(ms: number): void;
  /** Puts a file (creating its folders) past the delay, failures, the log and the `sessionStorage` snapshot. */
  putFile(path: string, text: string): Promise<void>;
  /**
   * Puts raw bytes (creating the folders) the way the app itself writes: through the `sessionStorage`
   * snapshot, so they survive a reload under `?storage=session`, and `readBytes` and `readText` both read
   * them. Unlike `putFile` it is not past the delay, the log or a pending `failNextWrite`: call it first.
   */
  putBytes(path: string, bytes: Uint8Array): Promise<void>;
  /** Turns the storage operation log on; until then nothing is recorded. */
  startLog(): void;
  /** Returns the log since `startLog` (or the last call) and empties it; the log stays on. */
  takeLog(): readonly StorageLogEntry[];
}

export interface PickDirectoryOptions {
  defaultPath?: string;
  title?: string;
}
