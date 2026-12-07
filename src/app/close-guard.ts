import type { UnsavedWork } from '../features/app-context';
import type { CloseRequest } from './platform';

export type CloseAnswer = 'save' | 'discard' | 'cancel';

export interface CloseGuardState {
  open: boolean;
  /** A write is under way: the answers wait. */
  busy: boolean;
  /** The last write failed and the changes are still unsaved. */
  error: Error | null;
}

export interface CloseGuardOptions {
  getWork(): UnsavedWork | null;
  /** Read at the moment of the request, not once. */
  getAutosave(): boolean;
  /**
   * Resolves when the writes queued by the app itself (the settings file) are done. Optional: without
   * it only the unsaved work is waited for. Must not hang on a failed write: report it and resolve.
   */
  whenIdle?(): Promise<void>;
}

export interface CloseGuard {
  getState(): CloseGuardState;
  subscribe(listener: () => void): () => void;
  /** The user's answer to the open question; ignored while no question is open or a write is running. */
  answer(answer: CloseAnswer): void;
  /** The window asks to close. It closes when this settles without `preventDefault()`. */
  onCloseRequest(request: CloseRequest): Promise<void>;
  /** The page is going away (browser). */
  onBeforeUnload(event: BeforeUnloadEvent): void;
}

const CLOSED: CloseGuardState = { open: false, busy: false, error: null };

/** The decision logic of closing the window; no React, no Tauri. */
export function createCloseGuard({
  getWork,
  getAutosave,
  whenIdle,
}: CloseGuardOptions): CloseGuard {
  let state = CLOSED;
  let deciding = false;
  let waiting: ((answer: CloseAnswer) => void) | null = null;
  const listeners = new Set<() => void>();

  const set = (next: CloseGuardState) => {
    state = next;
    for (const listener of [...listeners]) listener();
  };

  const ask = (error: Error | null): Promise<CloseAnswer> => {
    set({ open: true, busy: false, error });
    return new Promise((resolve) => {
      waiting = resolve;
    });
  };

  const decide = async (request: CloseRequest): Promise<void> => {
    // Queued writes first: closing between the two writes of a rename, or before the last settings
    // write, loses work even when nothing is unsaved. Asked after the wait: the screen may have changed.
    await whenIdle?.();
    const work = getWork();
    if (work === null) return;
    // Also with autosave off: `flush` waits for the operations of the screen and the writes in flight,
    // and writes by itself only when autosave is on.
    await work.flush();
    if (!work.hasUnsavedChanges()) return;

    let error = getAutosave() ? work.lastError() : null;
    for (;;) {
      const answer = await ask(error);
      if (answer === 'discard') return;
      if (answer === 'cancel') {
        request.preventDefault();
        return;
      }
      set({ open: true, busy: true, error: null });
      await work.save();
      if (!work.hasUnsavedChanges()) return;
      error = work.lastError();
    }
  };

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    answer(answer) {
      if (!state.open || state.busy || waiting === null) return;
      const resolve = waiting;
      waiting = null;
      resolve(answer);
    },
    async onCloseRequest(request) {
      if (deciding) {
        // The first request is still being decided: this one must neither ask again nor close.
        request.preventDefault();
        return;
      }
      deciding = true;
      try {
        await decide(request);
      } catch (error) {
        // Keep the window: closing after an unexpected failure could lose the work.
        request.preventDefault();
        console.error('Close guard failed', error);
      } finally {
        deciding = false;
        set(CLOSED);
      }
    },
    onBeforeUnload(event) {
      const work = getWork();
      if (work === null || !work.hasUnsavedChanges()) return;
      // Cannot wait here: start the write and warn while anything is unsaved.
      if (getAutosave()) void work.flush();
      event.preventDefault();
      event.returnValue = '';
    },
  };
}
