import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CloseRequestHandler, Platform } from '@/common/types/app/platform';
import type { UnsavedWork } from '@/common/types/features/app-context/app-context';
import { makePlatform, SETTINGS_DIR, SETTINGS_PATH } from '@/features/app-context/test-support';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { DEFAULT_SETTINGS } from '@/storage/settings';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { useCloseGuard } from './use-close-guard';
import { useSettingsStore } from './use-settings-store';
import { useUnsavedWorkRegistry } from './use-unsaved-work-registry';

// Without it the guards of the earlier tests stay mounted and keep listening to `beforeunload`.
afterEach(cleanup);

function gate() {
  let open = () => {};
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });

  return { opened, open };
}

function makeWork(overrides: Partial<UnsavedWork> = {}): UnsavedWork {
  return {
    hasUnsavedChanges: () => false,
    lastError: () => null,
    flush: async () => {},
    save: async () => {},
    freeze: () => {},
    unfreeze: () => {},
    ...overrides,
  };
}

/** A window close request; it closes unless `preventDefault()` was called. */
function closeRequest() {
  return { preventDefault: vi.fn() };
}

/** The hook as `AppShell` composes it: the same three hooks over one platform. */
async function setup(platformOf: (base: Platform) => Platform = (base) => base) {
  const storage = new ScriptedStorage(new MemoryStorage());

  await storage.mkdir(SETTINGS_DIR);
  const platform = platformOf(makePlatform(storage));
  const hook = renderHook(() => {
    const settings = useSettingsStore(platform, DEFAULT_SETTINGS);
    const registry = useUnsavedWorkRegistry();
    const guard = useCloseGuard(platform, registry, settings);

    return { settings, registry, guard };
  });

  return { ...hook, storage };
}

/** A Tauri-like platform: the handler the hook registers is captured, `unlisten` is a spy. */
function tauriLike() {
  const unlisten = vi.fn();
  const registered: { handler: CloseRequestHandler | null } = { handler: null };
  const platformOf = (base: Platform): Platform => ({
    ...base,
    onCloseRequested: async (handler) => {
      registered.handler = handler;

      return unlisten;
    },
  });

  return { unlisten, registered, platformOf };
}

describe('useCloseGuard in the browser', () => {
  it('listens to beforeunload while mounted and stops on unmount', async () => {
    const { result, unmount } = await setup();
    const dirty = makeWork({ hasUnsavedChanges: () => true });

    act(() => result.current.registry.setUnsavedWork(dirty));

    const whileMounted = new Event('beforeunload', { cancelable: true });

    window.dispatchEvent(whileMounted);
    expect(whileMounted.defaultPrevented).toBe(true);

    unmount();
    const afterUnmount = new Event('beforeunload', { cancelable: true });

    window.dispatchEvent(afterUnmount);
    expect(afterUnmount.defaultPrevented).toBe(false);
  });

  it('does not warn when nothing is unsaved', async () => {
    const { result } = await setup();

    act(() => result.current.registry.setUnsavedWork(makeWork()));
    const event = new Event('beforeunload', { cancelable: true });

    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  });

  it('reads the work and the autosave setting at the moment of the event, not at the render', async () => {
    const { result } = await setup();
    // Registered AFTER the guard was created, and autosave switched off after that: both are seen.
    const flush = vi.fn(async () => {});

    act(() =>
      result.current.registry.setUnsavedWork(makeWork({ hasUnsavedChanges: () => true, flush })),
    );
    window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
    expect(flush).toHaveBeenCalledTimes(1);

    await act(async () => {
      await result.current.settings.updateSettings({ autosave: false });
    });
    window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
    expect(flush).toHaveBeenCalledTimes(1);
  });
});

describe('useCloseGuard in the desktop window', () => {
  it('registers the close handler once and unlistens on unmount', async () => {
    const { unlisten, registered, platformOf } = tauriLike();
    const { result, unmount, rerender } = await setup(platformOf);

    await act(async () => {});
    const handler = registered.handler;

    expect(handler).toBe(result.current.guard.onCloseRequest);
    rerender();
    expect(registered.handler).toBe(handler);
    expect(unlisten).not.toHaveBeenCalled();
    unmount();
    await act(async () => {});
    expect(unlisten).toHaveBeenCalledTimes(1);
  });

  it('does not listen to beforeunload when the window has its own close request', async () => {
    const { platformOf } = tauriLike();
    const { result } = await setup(platformOf);

    act(() => result.current.registry.setUnsavedWork(makeWork({ hasUnsavedChanges: () => true })));
    const event = new Event('beforeunload', { cancelable: true });

    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  });

  it('logs and goes on when the close handler cannot be registered', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { result } = await setup((base) => ({
      ...base,
      onCloseRequested: () => Promise.reject(new Error('no window')),
    }));

    await act(async () => {});
    expect(result.current.guard).toBeDefined();
    expect(error).toHaveBeenCalledWith('Close guard is not registered', expect.any(Error));
    error.mockRestore();
  });

  it('closes at once when nothing is queued and nothing is unsaved', async () => {
    const { registered, platformOf } = tauriLike();

    await setup(platformOf);
    await act(async () => {});
    const request = closeRequest();

    await registered.handler!(request);
    expect(request.preventDefault).not.toHaveBeenCalled();
  });

  it('asks about the work registered after the guard was created', async () => {
    const { registered, platformOf } = tauriLike();
    const { result } = await setup(platformOf);

    await act(async () => {});
    const flush = vi.fn(async () => {});

    act(() => result.current.registry.setUnsavedWork(makeWork({ flush })));
    await registered.handler!(closeRequest());
    // `flush` of the work of this moment is called; a work captured at the first render would be null.
    expect(flush).toHaveBeenCalledTimes(1);
  });

  describe('whenIdle', () => {
    it('waits for a settings write queued while it is already waiting', async () => {
      const { registered, platformOf } = tauriLike();
      const { result, storage } = await setup(platformOf);

      await act(async () => {});
      const first = storage.hold('writeText', SETTINGS_PATH);
      const second = storage.hold('writeText', SETTINGS_PATH);

      act(() => {
        void result.current.settings.updateSettings({ theme: 'light' });
      });
      await first.reached;

      let isClosed = false;
      const closing = registered.handler!(closeRequest()).then(() => {
        isClosed = true;
      });

      // Queued after the request started waiting.
      act(() => {
        void result.current.settings.updateSettings({ autosave: false });
      });
      first.release();
      await second.reached;
      await act(async () => {});
      expect(isClosed).toBe(false);

      second.release();
      await act(async () => {
        await closing;
      });
      expect(isClosed).toBe(true);
    });

    it('waits for the final write of a screen that has gone, also one that goes while it waits', async () => {
      const { registered, platformOf } = tauriLike();
      const { result } = await setup(platformOf);

      await act(async () => {});
      const firstFinal = gate();
      const secondFinal = gate();

      act(() =>
        result.current.registry.setUnsavedWork(makeWork({ flush: () => firstFinal.opened })),
      );
      act(() => result.current.registry.setUnsavedWork(null));

      let isClosed = false;
      const closing = registered.handler!(closeRequest()).then(() => {
        isClosed = true;
      });

      act(() =>
        result.current.registry.setUnsavedWork(makeWork({ flush: () => secondFinal.opened })),
      );
      act(() => result.current.registry.setUnsavedWork(null));
      firstFinal.open();
      await act(async () => {});
      expect(isClosed).toBe(false);

      secondFinal.open();
      await act(async () => {
        await closing;
      });
      expect(isClosed).toBe(true);
    });
  });
});
