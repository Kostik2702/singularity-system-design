import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { UnsavedWork } from '@/common/types/features/app-context/app-context';
import { useUnsavedWorkRegistry } from './use-unsaved-work-registry';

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

interface FailedWorkOptions {
  flush?: () => Promise<void>;
  error?: Error;
}

function failedWork({
  flush = async () => {},
  error = new Error('disk full'),
}: FailedWorkOptions = {}) {
  return makeWork({ hasUnsavedChanges: () => true, lastError: () => error, flush });
}

describe('useUnsavedWorkRegistry', () => {
  it('hands out the registered work at the moment of the request', () => {
    const { result } = renderHook(() => useUnsavedWorkRegistry());
    const getWork = result.current.getWork;

    expect(getWork()).toBeNull();
    const work = makeWork();

    act(() => result.current.setUnsavedWork(work));
    // The getter taken before the registration sees it: it reads the ref, not the value of a render.
    expect(getWork()).toBe(work);
    act(() => result.current.setUnsavedWork(null));
    expect(getWork()).toBeNull();
  });

  it('keeps a screen that went away in `departing` until its final write is done', async () => {
    const { result } = renderHook(() => useUnsavedWorkRegistry());
    const final = gate();

    act(() => result.current.setUnsavedWork(makeWork({ flush: () => final.opened })));
    expect(result.current.getDeparting().size).toBe(0);
    act(() => result.current.setUnsavedWork(null));
    expect(result.current.getDeparting().size).toBe(1);
    final.open();
    await act(async () => {
      await Promise.all(result.current.getDeparting());
    });
    await act(async () => {});
    expect(result.current.getDeparting().size).toBe(0);
  });

  it('reports a failed final write that left changes unsaved', async () => {
    const { result } = renderHook(() => useUnsavedWorkRegistry());
    const error = new Error('disk full');

    act(() => result.current.setUnsavedWork(failedWork({ error })));
    await act(async () => {
      result.current.setUnsavedWork(null);
      await Promise.all(result.current.getDeparting());
    });
    expect(result.current.leftover).toEqual({ error });
    act(() => result.current.dismissLeftover());
    expect(result.current.leftover).toBeNull();
  });

  it.each([
    ['the last write passed', makeWork({ hasUnsavedChanges: () => true })],
    ['nothing is unsaved', makeWork({ lastError: () => new Error('old failure') })],
  ])('says nothing when %s', async (_name, work) => {
    const { result } = renderHook(() => useUnsavedWorkRegistry());

    act(() => result.current.setUnsavedWork(work));
    await act(async () => {
      result.current.setUnsavedWork(null);
      await Promise.all(result.current.getDeparting());
    });
    expect(result.current.leftover).toBeNull();
  });

  it('says nothing when the same work is registered again before the final write ends', async () => {
    const { result } = renderHook(() => useUnsavedWorkRegistry());
    const final = gate();
    const work = failedWork({ flush: () => final.opened });

    act(() => result.current.setUnsavedWork(work));
    act(() => result.current.setUnsavedWork(null));
    act(() => result.current.setUnsavedWork(work));
    final.open();
    await act(async () => {
      await Promise.all(result.current.getDeparting());
    });
    expect(result.current.leftover).toBeNull();
  });

  it('does not treat replacing one screen by another as a departure', () => {
    const { result } = renderHook(() => useUnsavedWorkRegistry());

    act(() => result.current.setUnsavedWork(failedWork()));
    act(() => result.current.setUnsavedWork(makeWork()));
    expect(result.current.getDeparting().size).toBe(0);
  });

  it('does not create a departure when nothing was registered', () => {
    const { result } = renderHook(() => useUnsavedWorkRegistry());

    act(() => result.current.setUnsavedWork(null));
    expect(result.current.getDeparting().size).toBe(0);
  });

  it('reports the error of the diagram when the contracts failed after it (SSD-943)', async () => {
    const { result } = renderHook(() => useUnsavedWorkRegistry());
    const sheet = new Error('x.json');
    const failed = failedWork({ error: new Error('x.contracts.json') });

    act(() =>
      result.current.setUnsavedWork({
        ...failed,
        failure: () => ({ error: sheet, isContractsOnly: false }),
      }),
    );
    act(() => result.current.setUnsavedWork(null));
    await act(async () => {
      await Promise.all(result.current.getDeparting());
    });
    expect(result.current.leftover).toEqual({ error: sheet });
  });
});
