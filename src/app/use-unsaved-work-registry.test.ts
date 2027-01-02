import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { WindowOnlyPart } from '@/common/types/editor/window-only-part';
import { useUnsavedWorkRegistry } from './use-unsaved-work-registry';
import { makeUnsavedWork, createGate } from './test-support';

interface FailedWorkOptions {
  flush?: () => Promise<void>;
  error?: Error;
}

function failedWork({
  flush = async () => {},
  error = new Error('disk full'),
}: FailedWorkOptions = {}) {
  return makeUnsavedWork({ hasUnsavedChanges: () => true, lastError: () => error, flush });
}

describe('useUnsavedWorkRegistry', () => {
  it('hands out the registered work at the moment of the request', () => {
    const { result } = renderHook(() => useUnsavedWorkRegistry());
    const getWork = result.current.getWork;

    expect(getWork()).toBeNull();
    const work = makeUnsavedWork();

    act(() => result.current.setUnsavedWork(work));
    // The getter taken before the registration sees it: it reads the ref, not the value of a render.
    expect(getWork()).toBe(work);
    act(() => result.current.setUnsavedWork(null));
    expect(getWork()).toBeNull();
  });

  it('keeps a screen that went away in `departing` until its final write is done', async () => {
    const { result } = renderHook(() => useUnsavedWorkRegistry());
    const final = createGate();

    act(() => result.current.setUnsavedWork(makeUnsavedWork({ flush: () => final.opened })));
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
    ['the last write passed', makeUnsavedWork({ hasUnsavedChanges: () => true })],
    ['nothing is unsaved', makeUnsavedWork({ lastError: () => new Error('old failure') })],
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
    const final = createGate();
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
    act(() => result.current.setUnsavedWork(makeUnsavedWork()));
    expect(result.current.getDeparting().size).toBe(0);
  });

  it('does not create a departure when nothing was registered', () => {
    const { result } = renderHook(() => useUnsavedWorkRegistry());

    act(() => result.current.setUnsavedWork(null));
    expect(result.current.getDeparting().size).toBe(0);
  });

  it('reports the error of the diagram when the contracts failed after it', async () => {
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

  it('names the part that is only in the window as the last write left it', async () => {
    const { result } = renderHook(() => useUnsavedWorkRegistry());
    const error = new Error('disk full');
    let part: WindowOnlyPart = 'schema';
    const failed = failedWork({
      error,
      flush: async () => {
        part = 'contracts';
      },
    });

    act(() => result.current.setUnsavedWork({ ...failed, windowOnlyPart: () => part }));

    await act(async () => {
      result.current.setUnsavedWork(null);
      await Promise.all(result.current.getDeparting());
    });

    expect(result.current.leftover).toStrictEqual({ error, windowOnlyPart: 'contracts' });
  });

  it('carries no part when nothing is only in the window', async () => {
    const { result } = renderHook(() => useUnsavedWorkRegistry());
    const error = new Error('disk full');

    act(() =>
      result.current.setUnsavedWork({ ...failedWork({ error }), windowOnlyPart: () => null }),
    );

    await act(async () => {
      result.current.setUnsavedWork(null);
      await Promise.all(result.current.getDeparting());
    });

    expect(result.current.leftover).toStrictEqual({ error });
  });
});
