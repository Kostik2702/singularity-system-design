import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const probe = vi.hoisted(() => ({
  tauriModuleLoaded: 0,
  pathModuleLoaded: 0,
  windowHandler: null as null | ((request: unknown) => Promise<void>),
  unlisten: vi.fn(),
  destroy: vi.fn(),
  dialogModuleLoaded: 0,
  open: vi.fn(),
}));

vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    onCloseRequested: async (handler: (request: unknown) => Promise<void>) => {
      probe.windowHandler = handler;

      return probe.unlisten;
    },
    destroy: () => probe.destroy(),
  }),
}));

// The platform caches its web storage per page load, so every test starts from a fresh module,
// which is also what a page reload is.
async function freshModules() {
  vi.resetModules();
  // registered again for every fresh page: a factory that already ran is not run a second time
  // otherwise, and the load counters would depend on which test came before
  vi.doMock('@/storage/adapters/tauri', async () => {
    probe.tauriModuleLoaded += 1;
    const { MemoryStorage } = await import('@/storage/adapters/memory/memory-storage');

    return { createTauriStorage: () => new MemoryStorage() };
  });
  vi.doMock('@tauri-apps/plugin-dialog', () => {
    probe.dialogModuleLoaded += 1;

    return { open: probe.open };
  });
  vi.doMock('@tauri-apps/api/path', () => {
    probe.pathModuleLoaded += 1;

    return {
      appConfigDir: async () => 'C:\\Users\\me\\AppData\\app\\',
      documentDir: async () => '/home/me/Documents',
    };
  });
  const [{ MemoryStorage }, { loadPlatform, pickDirectory }] = await Promise.all([
    import('@/storage/adapters/memory/memory-storage'),
    import('./platform'),
  ]);

  return { MemoryStorage, loadPlatform, pickDirectory };
}

let loadPlatform: Awaited<ReturnType<typeof freshModules>>['loadPlatform'];
let MemoryStorage: Awaited<ReturnType<typeof freshModules>>['MemoryStorage'];
let pickDirectory: Awaited<ReturnType<typeof freshModules>>['pickDirectory'];

beforeEach(async () => {
  probe.tauriModuleLoaded = 0;
  probe.pathModuleLoaded = 0;
  probe.windowHandler = null;
  probe.dialogModuleLoaded = 0;
  probe.open.mockReset();
  probe.destroy.mockReset();
  ({ loadPlatform, MemoryStorage, pickDirectory } = await freshModules());
});

afterEach(() => {
  delete (window as unknown as Record<string, unknown>)['__TAURI_INTERNALS__'];
  delete window.__SSD_TEST__;
  vi.useRealTimers();
  window.sessionStorage.clear();
  window.history.replaceState(null, '', '/');
  vi.restoreAllMocks();
});

describe('loadPlatform', () => {
  it('in the browser picks the memory storage and never loads a Tauri module', async () => {
    const platform = await loadPlatform();

    expect(platform.kind).toBe('web');
    expect(platform.storage).toBeInstanceOf(MemoryStorage);
    expect(platform.settingsPath).toBe('/settings.json');
    expect(platform.defaultProjectsRoot).toBe('/projects');
    expect(await platform.pickDirectory()).toBeNull();
    expect(platform.onCloseRequested).toBeUndefined();
    expect(probe.tauriModuleLoaded).toBe(0);
    expect(probe.pathModuleLoaded).toBe(0);
    expect(probe.dialogModuleLoaded).toBe(0);
  });

  it('inside a Tauri window picks the disk storage and the app paths', async () => {
    Object.assign(window, { __TAURI_INTERNALS__: {} });
    const platform = await loadPlatform();

    expect(platform.kind).toBe('tauri');
    expect(probe.tauriModuleLoaded).toBe(1);
    expect(platform.settingsPath).toBe('C:/Users/me/AppData/app/settings.json');
    expect(platform.defaultProjectsRoot).toBe('/home/me/Documents/singularity-system-design');
    // the dialog plugin is loaded when the picker is opened, not when the platform starts
    expect(probe.dialogModuleLoaded).toBe(0);
    probe.open.mockResolvedValue('/picked');
    expect(await platform.pickDirectory()).toBe('/picked');
    expect(probe.dialogModuleLoaded).toBe(1);
  });

  /** A close request as the window API hands it over: `preventDefault` is remembered, as there. */
  const windowRequest = () => {
    const request = {
      prevented: 0,
      preventDefault: () => {
        request.prevented += 1;
      },
      isPreventDefault: () => request.prevented > 0,
    };

    return request;
  };

  it('inside a Tauri window hands the close requests of the window to the handler', async () => {
    Object.assign(window, { __TAURI_INTERNALS__: {} });
    const platform = await loadPlatform();
    let finish: () => void = () => {};
    const handler = vi.fn(
      (request: { preventDefault(): void }) =>
        new Promise<void>((resolve) => {
          request.preventDefault();
          finish = resolve;
        }),
    );
    const unlisten = await platform.onCloseRequested!(handler, vi.fn());
    const request = windowRequest();
    let settled = false;
    const answer = probe.windowHandler!(request).then(() => {
      settled = true;
    });

    expect(handler.mock.calls).toHaveLength(1);
    expect(handler.mock.calls[0]![0]).toBe(request);
    // The window decides by the moment the handler settles, so the platform must not settle earlier.
    await Promise.resolve();
    expect(settled).toBe(false);
    expect(request.prevented).toBe(1);
    finish();
    await answer;
    expect(settled).toBe(true);
    expect(unlisten).toBe(probe.unlisten);
    // the handler kept the window: nothing closes it
    expect(probe.destroy).not.toHaveBeenCalled();
  });

  // SSD-326: the window API destroys the window after the handler with no catch; the platform does it
  // itself, so that a refused `destroy` is seen.
  describe('closing the window after the handler', () => {
    it('not prevented: the platform destroys the window once, and the API is told it is handled', async () => {
      Object.assign(window, { __TAURI_INTERNALS__: {} });
      const platform = await loadPlatform();
      const failed = vi.fn();

      probe.destroy.mockResolvedValue(undefined);
      await platform.onCloseRequested!(async () => {}, failed);
      const request = windowRequest();

      await probe.windowHandler!(request);

      expect(probe.destroy).toHaveBeenCalledTimes(1);
      // the API's own `destroy` after the handler must not run a second time
      expect(request.prevented).toBe(1);
      expect(failed).not.toHaveBeenCalled();
    });

    it('destroy is refused: the failure is logged and reported, and the request still settles', async () => {
      Object.assign(window, { __TAURI_INTERNALS__: {} });
      const platform = await loadPlatform();
      const error = vi.spyOn(console, 'error').mockImplementation(() => {});
      const refusal = new Error('destroy refused');

      probe.destroy.mockRejectedValue(refusal);
      const failed = vi.fn();

      await platform.onCloseRequested!(async () => {}, failed);

      await expect(probe.windowHandler!(windowRequest())).resolves.toBeUndefined();

      expect(failed).toHaveBeenCalledTimes(1);
      expect(failed).toHaveBeenCalledWith(refusal);
      expect(error).toHaveBeenCalledWith('The window could not be closed', refusal);
      error.mockRestore();
    });

    // SSD-329: Tauri's IPC rejects a command with what the command returned as its error — a string
    // (e.g. a missing `core:window:allow-destroy` permission), not an `Error`; any refusal counts.
    it.each([
      ['a string, as the IPC rejects', 'window.destroy not allowed'],
      ['a plain object', { message: 'refused' }],
    ])(
      'destroy is refused with %s: the failure is still reported and the request settles',
      async (_, refusal) => {
        Object.assign(window, { __TAURI_INTERNALS__: {} });
        const platform = await loadPlatform();
        const error = vi.spyOn(console, 'error').mockImplementation(() => {});

        probe.destroy.mockRejectedValue(refusal);
        const failed = vi.fn();

        await platform.onCloseRequested!(async () => {}, failed);

        await expect(probe.windowHandler!(windowRequest())).resolves.toBeUndefined();

        expect(probe.destroy).toHaveBeenCalledTimes(1);
        expect(failed).toHaveBeenCalledTimes(1);
        expect(failed).toHaveBeenCalledWith(refusal);
        expect(error).toHaveBeenCalledWith('The window could not be closed', refusal);
        error.mockRestore();
      },
    );

    // SSD-330: a close asked for again sends one more `destroy`, and any of those not refused may still
    // close the window, so the refusal is reported only with the last of them.
    describe('several destroy calls', () => {
      /** Every `destroy` waits for the test to answer it, by its number. */
      async function byHand() {
        Object.assign(window, { __TAURI_INTERNALS__: {} });
        const platform = await loadPlatform();

        vi.spyOn(console, 'error').mockImplementation(() => {});
        const calls: { accept(): void; refuse(error: unknown): void }[] = [];

        probe.destroy.mockImplementation(
          () =>
            new Promise<void>((accept, refuse) => {
              calls.push({ accept, refuse });
            }),
        );
        const failed = vi.fn();

        await platform.onCloseRequested!(async () => {}, failed);
        /** A close request; `done` settles with the answer to its `destroy`. */
        const ask = async () => {
          const request = windowRequest();
          const sent = calls.length;
          const done = probe.windowHandler!(request);

          await vi.waitFor(() => expect(calls).toHaveLength(sent + 1));

          return { request, done, call: calls[sent]! };
        };

        return { platform, failed, ask };
      }

      it.each([
        ['in the order sent', [0, 1]],
        ['the other way round', [1, 0]],
      ])('all refused %s: reported once, with the last refusal', async (_, order) => {
        const { failed, ask } = await byHand();
        const sent = [await ask(), await ask()];

        expect(sent.map(({ request }) => request.prevented)).toEqual([1, 1]);

        sent[order[0]!]!.call.refuse('first');
        await sent[order[0]!]!.done;
        expect(failed).not.toHaveBeenCalled();

        sent[order[1]!]!.call.refuse('last');
        await sent[order[1]!]!.done;
        expect(failed.mock.calls).toEqual([['last']]);
      });

      it('one accepted, the next refused: not reported, the window is about to go', async () => {
        const { failed, ask } = await byHand();
        const accepted = await ask();
        const refused = await ask();

        accepted.call.accept();
        await accepted.done;
        refused.call.refuse('refused');
        await refused.done;
        expect(failed).not.toHaveBeenCalled();
      });

      it('one count for the platform: the call of a removed subscription is still counted', async () => {
        const { platform, failed, ask } = await byHand();

        await ask();
        const later = vi.fn();

        await platform.onCloseRequested!(async () => {}, later);
        const second = await ask();

        second.call.refuse('refused');
        await second.done;
        expect(later).not.toHaveBeenCalled();
        expect(failed).not.toHaveBeenCalled();
      });

      it('destroy that throws at once is a refusal, and it leaves the count at zero', async () => {
        const { failed, ask } = await byHand();

        probe.destroy.mockImplementationOnce(() => {
          throw new Error('thrown');
        });
        await probe.windowHandler!(windowRequest());
        expect(failed).toHaveBeenCalledTimes(1);

        const next = await ask();

        next.call.refuse('refused');
        await next.done;
        expect(failed).toHaveBeenCalledTimes(2);
      });

      it('a report that throws does not leave the call counted', async () => {
        const { failed, ask } = await byHand();

        failed.mockImplementationOnce(() => {
          throw new Error('report failed');
        });
        const first = await ask();

        first.call.refuse('refused');
        await expect(first.done).rejects.toThrow('report failed');

        const second = await ask();

        second.call.refuse('refused again');
        await second.done;
        expect(failed).toHaveBeenCalledTimes(2);
      });
    });

    it('prevented by the handler: no destroy, no report', async () => {
      Object.assign(window, { __TAURI_INTERNALS__: {} });
      const platform = await loadPlatform();
      const failed = vi.fn();

      await platform.onCloseRequested!(async (request) => request.preventDefault(), failed);

      await probe.windowHandler!(windowRequest());

      expect(probe.destroy).not.toHaveBeenCalled();
      expect(failed).not.toHaveBeenCalled();
    });
  });

  it('in the browser without a parameter never touches sessionStorage', async () => {
    const get = vi.spyOn(Storage.prototype, 'getItem');
    const set = vi.spyOn(Storage.prototype, 'setItem');
    const platform = await loadPlatform();

    await platform.storage.writeText('/a.txt', 'x');
    expect(get).not.toHaveBeenCalled();
    expect(set).not.toHaveBeenCalled();
  });

  it('with ?storage=session the next platform sees the files of the previous one', async () => {
    window.history.replaceState(null, '', '/?lang=ru&storage=session');
    const first = await loadPlatform();

    await first.storage.mkdir('/projects');
    await first.storage.writeText('/projects/a.txt', 'kept');
    expect(window.sessionStorage.getItem('ssd.web-storage.v1')).not.toBeNull();
    const reloaded = await freshModules();
    const second = await reloaded.loadPlatform();

    expect(second.storage).not.toBe(first.storage);
    expect(await second.storage.readText('/projects/a.txt')).toBe('kept');
  });

  it('every load in one page shares one storage, also when the loads overlap', async () => {
    const first = await loadPlatform();
    const second = await loadPlatform();

    expect(second.storage).toBe(first.storage);
    const [platform, samePlatform] = await Promise.all([loadPlatform(), loadPlatform()]);

    expect(platform.storage).toBe(first.storage);
    expect(samePlatform.storage).toBe(first.storage);
  });

  it('overlapping first loads share one storage', async () => {
    const [platform, samePlatform] = await Promise.all([loadPlatform(), loadPlatform()]);

    expect(samePlatform.storage).toBe(platform.storage);
  });

  it('the test handle acts on the storage every platform of the page uses', async () => {
    const [platform, samePlatform] = await Promise.all([loadPlatform(), loadPlatform()]);

    window.__SSD_TEST__!.failNextWrite();
    await expect(platform.storage.writeText('/f.txt', 'x')).rejects.toMatchObject({ code: 'io' });
    window.__SSD_TEST__!.failNextWrite();
    await expect(samePlatform.storage.writeText('/f.txt', 'x')).rejects.toMatchObject({
      code: 'io',
    });
    vi.useFakeTimers();

    try {
      window.__SSD_TEST__!.setDelay(300);
      let done = false;
      const pending = samePlatform.storage.writeText('/g.txt', 'x').then(() => {
        done = true;
      });

      await vi.advanceTimersByTimeAsync(299);
      expect(done).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await pending;
      expect(done).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  describe('the test handle of the contracts epic', () => {
    it('putFile creates the folders, writes no sessionStorage snapshot and stays out of the log', async () => {
      window.history.replaceState(null, '', '/?storage=session');
      const { storage } = await loadPlatform();

      window.__SSD_TEST__!.startLog();
      await window.__SSD_TEST__!.putFile('/projects/p/schemas/a.contracts.json', 'big');
      expect(await storage.list('/projects/p/schemas')).toEqual([
        { name: 'a.contracts.json', kind: 'file' },
      ]);
      expect(window.sessionStorage.getItem('ssd.web-storage.v1')).toBeNull();
      // the listing above is the only logged operation: putFile left no trace
      expect(window.__SSD_TEST__!.takeLog()).toEqual([{ op: 'list', path: '/projects/p/schemas' }]);
    });

    // SSD-585: the bytes of a cp1251 file are not UTF-8; putFile cannot place them and skips the snapshot.
    const CP1251 = new Uint8Array([
      0x7b, 0x22, 0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2, 0x22, 0x3a, 0x31, 0x7d,
    ]);

    it('putBytes places the bytes unchanged: readBytes returns them, readText decodes them as the window does', async () => {
      const { storage } = await loadPlatform();

      await window.__SSD_TEST__!.putBytes('/projects/p/schemas/a.contracts.json', CP1251);
      expect(await storage.readBytes('/projects/p/schemas/a.contracts.json')).toEqual(CP1251);
      expect(await storage.readText('/projects/p/schemas/a.contracts.json')).toBe(
        new TextDecoder().decode(CP1251),
      );
      expect(await storage.readText('/projects/p/schemas/a.contracts.json')).toContain('\uFFFD');
      expect(await storage.list('/projects/p/schemas')).toEqual([
        { name: 'a.contracts.json', kind: 'file' },
      ]);
    });

    it('putBytes goes through the sessionStorage snapshot: the next page load reads the same bytes', async () => {
      window.history.replaceState(null, '', '/?storage=session');
      await loadPlatform();
      await window.__SSD_TEST__!.putBytes(
        '/projects/p/c.bin',
        new Uint8Array([0xef, 0xbb, 0xbf, 0, 0xff, 0x80]),
      );
      expect(window.sessionStorage.getItem('ssd.web-storage.v1')).not.toBeNull();
      const reloaded = await freshModules();
      const { storage } = await reloaded.loadPlatform();

      expect(await storage.readBytes('/projects/p/c.bin')).toEqual(
        new Uint8Array([0xef, 0xbb, 0xbf, 0, 0xff, 0x80]),
      );
    });

    it('putBytes replaces a file, takes a copy of the bytes, and refuses a folder or a file in the way', async () => {
      const { storage } = await loadPlatform();
      const bytes = new Uint8Array([1, 2, 3]);

      await window.__SSD_TEST__!.putBytes('/d/a.bin', bytes);
      bytes[0] = 9;
      expect(await storage.readBytes('/d/a.bin')).toEqual(new Uint8Array([1, 2, 3]));
      await window.__SSD_TEST__!.putBytes('/d/a.bin', new Uint8Array([]));
      expect(await storage.readBytes('/d/a.bin')).toEqual(new Uint8Array([]));
      await expect(window.__SSD_TEST__!.putBytes('/d', bytes)).rejects.toMatchObject({
        code: 'io',
      });
      await expect(window.__SSD_TEST__!.putBytes('/d/a.bin/b.bin', bytes)).rejects.toMatchObject({
        code: 'already_exists',
      });
    });

    it('putBytes at a path without a slash makes no parent folder (the root is the parent)', async () => {
      const { storage } = await loadPlatform();

      await window.__SSD_TEST__!.putBytes('ab', new Uint8Array([1]));
      expect(await storage.readBytes('ab')).toEqual(new Uint8Array([1]));
      expect(await storage.exists('a')).toBe(false);
    });

    it('records nothing before startLog; takeLog returns the operations with paths and empties the log', async () => {
      const { storage } = await loadPlatform();

      await storage.mkdir('/d');
      await storage.writeText('/d/a.txt', 'x');
      await storage.readText('/d/a.txt');
      expect(window.__SSD_TEST__!.takeLog()).toEqual([]);
      window.__SSD_TEST__!.startLog();
      await storage.readText('/d/a.txt');
      await storage.writeText('/d/b.txt', 'y');
      expect(window.__SSD_TEST__!.takeLog()).toEqual([
        { op: 'readText', path: '/d/a.txt' },
        { op: 'writeText', path: '/d/b.txt' },
      ]);
      expect(window.__SSD_TEST__!.takeLog()).toEqual([]);
      await storage.exists('/d');
      expect(window.__SSD_TEST__!.takeLog()).toEqual([{ op: 'exists', path: '/d' }]);
    });

    it("failNextWrite('.contracts.json') fails only a write with such a path end", async () => {
      const { storage } = await loadPlatform();

      await storage.mkdir('/schemas');
      window.__SSD_TEST__!.failNextWrite('.contracts.json');
      await storage.writeText('/schemas/a.json', 'S');
      await expect(storage.writeText('/schemas/a.contracts.json', 'C')).rejects.toMatchObject({
        code: 'io',
      });
      expect(await storage.readText('/schemas/a.json')).toBe('S');
      expect(await storage.exists('/schemas/a.contracts.json')).toBe(false);
    });

    it('failNextWrite() without an argument fails the very next write, whatever its path', async () => {
      const { storage } = await loadPlatform();

      window.__SSD_TEST__!.failNextWrite();
      await expect(storage.writeText('/a.json', 'S')).rejects.toMatchObject({ code: 'io' });
      await storage.writeText('/a.json', 'S');
      expect(await storage.readText('/a.json')).toBe('S');
    });
  });

  it('inside a Tauri window there is no test handle', async () => {
    Object.assign(window, { __TAURI_INTERNALS__: {} });
    await loadPlatform();
    expect(window.__SSD_TEST__).toBeUndefined();
  });
});

describe('pickDirectory', () => {
  it('asks for a single directory and passes title and defaultPath only when given', async () => {
    const { open } = probe;

    open.mockResolvedValue('/home/u/proj');
    expect(await pickDirectory()).toBe('/home/u/proj');
    expect(open).toHaveBeenLastCalledWith({ directory: true, multiple: false, recursive: true });
    await pickDirectory({ title: 'Pick', defaultPath: '/home/u' });
    expect(open).toHaveBeenLastCalledWith({
      directory: true,
      multiple: false,
      recursive: true,
      title: 'Pick',
      defaultPath: '/home/u',
    });
  });

  it('always asks for a recursive scope, so subfolders of the chosen folder stay reachable', async () => {
    const { open } = probe;

    open.mockResolvedValue('/home/u/proj');
    await pickDirectory();
    await pickDirectory({ title: 'Pick', defaultPath: '/home/u' });
    expect(
      open.mock.calls.map(([options]) => (options as { recursive?: boolean }).recursive),
    ).toEqual([true, true]);
  });

  it('returns null when the user cancels', async () => {
    const { open } = probe;

    open.mockResolvedValue(null);
    expect(await pickDirectory()).toBeNull();
  });

  it('converts backslashes of Windows drive and UNC paths to "/"', async () => {
    const { open } = probe;

    open.mockResolvedValueOnce('C:\\Users\\me\\proj');
    expect(await pickDirectory()).toBe('C:/Users/me/proj');
    open.mockResolvedValueOnce('\\\\server\\share\\proj');
    expect(await pickDirectory()).toBe('//server/share/proj');
  });

  it('leaves a backslash in a POSIX path alone', async () => {
    const { open } = probe;

    open.mockResolvedValue('/home/u/we\\ird');
    expect(await pickDirectory()).toBe('/home/u/we\\ird');
  });
});
