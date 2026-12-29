import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HistoryStepNotice } from '../../common/types/features/contracts/announcer';
import { initI18n } from '../../i18n';
import { useStepsHeard } from './status-line';
import { useAnnouncer } from './use-announcer';

beforeEach(() => {
  initI18n('en');
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('the life of an announcement', () => {
  it('stays on after six seconds when it has no action', () => {
    const { result } = renderHook(() => useAnnouncer());

    act(() => result.current.announce('Saved'));

    act(() => vi.advanceTimersByTime(60000));

    expect(result.current.announcement?.text).toBe('Saved');
  });
});

function hearSteps(first: HistoryStepNotice) {
  const announceQuietly = vi.fn();
  const { rerender } = renderHook(
    (said: HistoryStepNotice) => useStepsHeard(said, announceQuietly),
    { initialProps: first },
  );

  return { announceQuietly, rerender };
}

describe('undo and redo heard by the screen reader', () => {
  it('leaves out the step made before the view opened', () => {
    const { announceQuietly } = hearSteps({ id: 1, text: 'Undone' });

    expect(announceQuietly).not.toHaveBeenCalled();
  });

  it('says one step once, even when it comes again as a new object', () => {
    const { announceQuietly, rerender } = hearSteps({ id: 1, text: 'Undone' });

    rerender({ id: 2, text: 'Redone' });
    rerender({ id: 2, text: 'Redone' });

    expect(announceQuietly.mock.calls).toEqual([['Redone']]);
  });
});
