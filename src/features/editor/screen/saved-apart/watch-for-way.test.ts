import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EditorSession } from '../../../../common/types/features/editor/editor-session';
import { MemoryStorage } from '../../../../storage/adapters/memory/memory-storage';
import { watchForWay } from './watch-for-way';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

/** The watch over a way that is clear, its disk read held until `answer`. */
function startWatch() {
  const model = { busy: false, closing: false, session: null, project: {} };
  const show = vi.fn();
  let answer = () => {};
  const lacksContracts = vi.fn(
    () =>
      new Promise<boolean>((resolve) => {
        answer = () => resolve(false);
      }),
  );
  const stop = watchForWay({
    latest: { current: model as unknown as EditorSession },
    id: 'x',
    storage: new MemoryStorage(),
    lacksContracts,
    show,
  });

  return { model, show, lacksContracts, stop, answer: () => answer() };
}

describe('a hindrance that came while the disk was read', () => {
  it('keeps the window away', async () => {
    const watch = startWatch();

    await vi.advanceTimersByTimeAsync(100);
    watch.model.busy = true;
    watch.answer();
    await vi.advanceTimersByTimeAsync(100);

    expect(watch.lacksContracts).toHaveBeenCalledTimes(1);
    expect(watch.show).not.toHaveBeenCalled();
    watch.stop();
  });

  it('lets the window come after it is over', async () => {
    const watch = startWatch();

    await vi.advanceTimersByTimeAsync(100);
    watch.model.busy = true;
    watch.answer();
    await vi.advanceTimersByTimeAsync(100);
    watch.model.busy = false;
    await vi.advanceTimersByTimeAsync(100);
    watch.answer();
    await vi.advanceTimersByTimeAsync(0);

    expect(watch.show).toHaveBeenCalledTimes(1);
    watch.stop();
  });
});
