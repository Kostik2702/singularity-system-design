import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  SessionContractsOptions,
  SessionContractsParts,
} from '@/common/types/features/editor/session-contracts';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';

// NFR-07: the code of the contracts part of a session comes with the first call that needs it. The factory of
// the mock runs when the module is evaluated for the first time (a counter of the loads of the chunk).
const fake = vi.hoisted(() => ({
  loads: 0,
  failNext: false,
  made: [] as {
    enter: ReturnType<typeof vi.fn>;
    leave: ReturnType<typeof vi.fn>;
    startOver: ReturnType<typeof vi.fn>;
    readForExport: ReturnType<typeof vi.fn>;
    withContracts: ReturnType<typeof vi.fn>;
    write: ReturnType<typeof vi.fn>;
  }[],
  /** What the next `readForExport` of the session part does instead of answering (a failed chunk of the storage). */
  exportRejects: false,
}));

function factory() {
  fake.loads += 1;

  if (fake.failNext) {
    fake.failNext = false;

    throw new Error('chunk failed');
  }

  return {
    createSessionContracts: (): SessionContractsParts => {
      const enter = vi.fn(() => Promise.resolve());
      const leave = vi.fn();
      const startOver = vi.fn(() => Promise.resolve({ copy: 'c.bak.json' }));
      const readForExport = vi.fn(() =>
        fake.exportRejects
          ? Promise.reject(new Error('storage chunk failed'))
          : Promise.resolve({ ok: true as const, value: null }),
      );
      const withContracts = vi.fn((run: (phase: { kind: 'ready' }) => unknown) =>
        Promise.resolve(run({ kind: 'ready' })),
      );
      const write = vi.fn(() => Promise.resolve());

      fake.made.push({ enter, leave, startOver, readForExport, withContracts, write });

      return {
        contracts: {
          enter,
          leave,
          retry: enter,
          startOver,
          readForExport,
          withContracts: withContracts as never,
        },
        write,
      };
    },
  };
}

let createLazySessionContracts: typeof import('./lazy-session-contracts').createLazySessionContracts;

const options = {} as SessionContractsOptions;
const doc = { formatVersion: 1, schemaId: 's', edges: {} } as ContractsFile;

// a fresh registry per test: `./session-contracts` is evaluated again on its first import
beforeEach(async () => {
  vi.resetModules();
  vi.doMock('./session-contracts', factory);
  fake.loads = 0;
  fake.failNext = false;
  fake.exportRejects = false;
  fake.made = [];
  ({ createLazySessionContracts } = await import('./lazy-session-contracts'));
});

afterEach(() => vi.doUnmock('./session-contracts'));

describe('createLazySessionContracts', () => {
  it('loads nothing when it is made, nor on a leave that never entered', () => {
    const { contracts } = createLazySessionContracts(options);

    contracts.leave();
    expect(fake.loads).toBe(0);
    expect(fake.made).toHaveLength(0);
  });

  it.each([
    ['enter', (parts: SessionContractsParts) => parts.contracts.enter()],
    ['retry', (parts: SessionContractsParts) => parts.contracts.retry()],
    ['startOver', (parts: SessionContractsParts) => parts.contracts.startOver()],
    ['readForExport', (parts: SessionContractsParts) => parts.contracts.readForExport()],
    ['write', (parts: SessionContractsParts) => parts.write(doc)],
    ['withContracts', (parts: SessionContractsParts) => parts.contracts.withContracts(() => 1)],
  ])('%s loads the chunk and makes the session part once', async (_name, call) => {
    const parts = createLazySessionContracts(options);

    await call(parts);
    await call(parts);
    expect(fake.loads).toBe(1);
    expect(fake.made).toHaveLength(1);
  });

  it('two enters before the code has come are one promise and one entry', async () => {
    const { contracts } = createLazySessionContracts(options);
    const first = contracts.enter();
    const second = contracts.enter();

    expect(first).toBe(second);
    await first;
    expect(fake.made[0]!.enter).toHaveBeenCalledTimes(1);
  });

  it('a leave while the code is loading cancels the entry: the session part is never entered', async () => {
    const { contracts } = createLazySessionContracts(options);
    const entering = contracts.enter();

    contracts.leave();
    await entering;
    expect(fake.made[0]!.enter).not.toHaveBeenCalled();
    expect(fake.made[0]!.leave).not.toHaveBeenCalled();
  });

  it('enter after a leave that cancelled enters; a leave after loading is passed on', async () => {
    const { contracts } = createLazySessionContracts(options);
    const cancelled = contracts.enter();

    contracts.leave();
    const again = contracts.enter();

    await Promise.all([cancelled, again]);
    expect(fake.made[0]!.enter).toHaveBeenCalledTimes(1);
    contracts.leave();
    expect(fake.made[0]!.leave).toHaveBeenCalledTimes(1);
  });

  it('a failed chunk rejects the call and the next call tries again', async () => {
    fake.failNext = true;
    const { contracts } = createLazySessionContracts(options);

    await expect(contracts.enter()).rejects.toThrow();
    await expect(contracts.enter()).resolves.toBeUndefined();
    expect(fake.loads).toBe(2);
  });

  it('once the code is loaded, write, startOver and readForExport reach the session part in the same tick', async () => {
    // an operation that starts in the same task as another one is queued in the order it started (the queue's contract)
    const parts = createLazySessionContracts(options);

    await parts.contracts.enter();
    const [made] = fake.made;

    void parts.write(doc);
    expect(made!.write).toHaveBeenCalledTimes(1);
    void parts.contracts.startOver();
    expect(made!.startOver).toHaveBeenCalledTimes(1);
    void parts.contracts.readForExport();
    expect(made!.readForExport).toHaveBeenCalledTimes(1);
  });

  it('before the code is loaded, write waits for it and is not lost', async () => {
    const parts = createLazySessionContracts(options);
    const writing = parts.write(doc);

    expect(fake.made).toHaveLength(0);
    await writing;
    expect(fake.made[0]!.write).toHaveBeenCalledWith(doc);
  });
});

describe('readForExport when a chunk does not come', () => {
  const exportOptions = {
    schemaId: 's',
    storage: { join: (...parts: string[]) => parts.join('/') },
    queue: {
      project: () => ({
        dir: '/p',
        manifest: { schemas: [{ id: 's', name: 'S', file: 's.json' }] },
      }),
    },
  } as unknown as SessionContractsOptions;

  it('the chunk of the session part: an io error with the path of C, not an exception; the next call works', async () => {
    fake.failNext = true;
    const { contracts } = createLazySessionContracts(exportOptions);

    await expect(contracts.readForExport()).resolves.toEqual({
      ok: false,
      error: { code: 'io', path: '/p/s.contracts.json' },
    });
    await expect(contracts.readForExport()).resolves.toEqual({ ok: true, value: null });
    expect(fake.loads).toBe(2);
  });

  it('the chunk of the storage (the session part rejects): the same io error', async () => {
    const { contracts } = createLazySessionContracts(exportOptions);

    await contracts.enter();
    fake.exportRejects = true;
    await expect(contracts.readForExport()).resolves.toEqual({
      ok: false,
      error: { code: 'io', path: '/p/s.contracts.json' },
    });
  });

  it('a read that works is passed on as it is', async () => {
    const { contracts } = createLazySessionContracts(exportOptions);

    await expect(contracts.readForExport()).resolves.toEqual({ ok: true, value: null });
  });
});

describe('withContracts', () => {
  it('the chunk of the session part does not come: null, not an exception, run is not called; the next call works', async () => {
    fake.failNext = true;
    const { contracts } = createLazySessionContracts(options);
    const run = vi.fn(() => 'done');

    await expect(contracts.withContracts(run)).resolves.toBeNull();
    expect(run).not.toHaveBeenCalled();
    await expect(contracts.withContracts(run)).resolves.toBe('done');
    expect(fake.loads).toBe(2);
  });

  it('the result of run is passed on, and the loader is not an entry: enter is not called', async () => {
    const { contracts } = createLazySessionContracts(options);

    await expect(contracts.withContracts((phase) => phase.kind)).resolves.toBe('ready');
    expect(fake.made[0]!.withContracts).toHaveBeenCalledTimes(1);
    expect(fake.made[0]!.enter).not.toHaveBeenCalled();
  });

  it('a leave while the code is loading does not cancel the loader', async () => {
    const { contracts } = createLazySessionContracts(options);
    const linked = contracts.withContracts(() => 'done');

    contracts.leave();
    await expect(linked).resolves.toBe('done');
    expect(fake.made[0]!.withContracts).toHaveBeenCalledTimes(1);
  });

  it('an exception of the session part is not turned into null', async () => {
    const { contracts } = createLazySessionContracts(options);

    await contracts.enter();
    fake.made[0]!.withContracts.mockRejectedValueOnce(new Error('part failed'));
    await expect(contracts.withContracts(() => 1)).rejects.toThrow('part failed');
  });

  it('once the code is loaded, the call reaches the session part in the same tick', async () => {
    const { contracts } = createLazySessionContracts(options);

    await contracts.enter();
    void contracts.withContracts(() => 1);
    expect(fake.made[0]!.withContracts).toHaveBeenCalledTimes(1);
  });
});
