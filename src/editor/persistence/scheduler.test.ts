import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Writer } from '@/common/types/editor/persistence-writer';
import { createScheduler } from './scheduler';

const DELAY = 500;

/** A writer the test finishes by hand. */
function fakeWriter() {
  let afterWrite: ((ok: boolean) => void) | null = null;
  let resolve: ((ok: boolean) => void) | null = null;
  const state = { inFlight: null as Promise<boolean> | null };
  const writer: Writer = {
    get inFlight() {
      return state.inFlight;
    },
    lastError: null,
    isDiskStale: false,
    start: vi.fn((after: (ok: boolean) => void) => {
      afterWrite = after;

      state.inFlight = new Promise<boolean>((settle) => {
        resolve = settle;
      });
    }),
    forgetStale: vi.fn(),
    clearError: vi.fn(),
  };
  const finish = (ok: boolean) => {
    state.inFlight = null;
    afterWrite?.(ok);
    resolve?.(ok);
  };

  return { writer, finish, starts: () => vi.mocked(writer.start).mock.calls.length };
}

function setup(isDirty = true, autosave = true) {
  const flags = { isDirty, autosave };
  const world = fakeWriter();
  const onChange = vi.fn();
  const scheduler = createScheduler({
    writer: world.writer,
    delayMs: DELAY,
    isDirty: () => flags.isDirty,
    isAutosaveOn: () => flags.autosave,
    onChange,
  });

  return { ...world, flags, onChange, scheduler };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('scheduler timer', () => {
  it('writes once after the quiet period, not before', () => {
    const { scheduler, starts, onChange } = setup();

    scheduler.schemaChanged();
    vi.advanceTimersByTime(DELAY - 1);
    expect(starts()).toBe(0);
    vi.advanceTimersByTime(1);
    expect(starts()).toBe(1);
    expect(onChange).toHaveBeenCalled();
  });

  it('every schema change restarts the quiet period', () => {
    const { scheduler, starts } = setup();

    scheduler.schemaChanged();
    vi.advanceTimersByTime(DELAY - 1);
    scheduler.schemaChanged();
    vi.advanceTimersByTime(DELAY - 1);
    expect(starts()).toBe(0);
    vi.advanceTimersByTime(1);
    expect(starts()).toBe(1);
  });

  it('begin arms the timer only when something is unsaved', () => {
    const clean = setup(false);

    clean.scheduler.begin();
    vi.advanceTimersByTime(DELAY * 2);
    expect(clean.starts()).toBe(0);

    const dirty = setup(true);

    dirty.scheduler.begin();
    vi.advanceTimersByTime(DELAY);
    expect(dirty.starts()).toBe(1);
  });

  it('a clean store with no write running arms nothing', () => {
    const { scheduler, starts } = setup(false);

    scheduler.schemaChanged();
    vi.advanceTimersByTime(DELAY * 2);
    expect(starts()).toBe(0);
  });

  it('autosave is read when the timer fires', () => {
    const { scheduler, flags, starts } = setup();

    scheduler.schemaChanged();
    flags.autosave = false;
    vi.advanceTimersByTime(DELAY);
    expect(starts()).toBe(0);
  });

  it('a timer firing during a write makes one repeat after it, while still unsaved', () => {
    const { scheduler, finish, starts } = setup();

    scheduler.schemaChanged();
    vi.advanceTimersByTime(DELAY);
    expect(starts()).toBe(1);
    scheduler.schemaChanged();
    vi.advanceTimersByTime(DELAY);
    expect(starts()).toBe(1);
    finish(true);
    expect(starts()).toBe(2);
  });

  it('no repeat when the write failed, or nothing is unsaved any more', () => {
    const failed = setup();

    failed.scheduler.schemaChanged();
    vi.advanceTimersByTime(DELAY);
    failed.scheduler.schemaChanged();
    vi.advanceTimersByTime(DELAY);
    failed.finish(false);
    expect(failed.starts()).toBe(1);

    const clean = setup();

    clean.scheduler.schemaChanged();
    vi.advanceTimersByTime(DELAY);
    clean.scheduler.schemaChanged();
    vi.advanceTimersByTime(DELAY);
    clean.flags.isDirty = false;
    clean.finish(true);
    expect(clean.starts()).toBe(1);
  });

  it('no repeat after a timer fired during the write when autosave was switched off meanwhile', () => {
    const { scheduler, flags, finish, starts } = setup();

    scheduler.schemaChanged();
    vi.advanceTimersByTime(DELAY);
    scheduler.schemaChanged();
    vi.advanceTimersByTime(DELAY);
    expect(starts()).toBe(1);
    flags.autosave = false;
    finish(true);
    expect(starts()).toBe(1);
  });

  it('a write running when the schema changes keeps the timer armed even if the store looks clean', () => {
    const { scheduler, flags, finish, starts } = setup();

    scheduler.schemaChanged();
    vi.advanceTimersByTime(DELAY);
    flags.isDirty = false;
    scheduler.schemaChanged();
    flags.isDirty = true;
    vi.advanceTimersByTime(DELAY);
    finish(true);
    expect(starts()).toBe(2);
  });
});

describe('scheduler settle and detach', () => {
  it('settle writes while unsaved and stops when clean', async () => {
    const { scheduler, flags, finish, starts } = setup();
    const done = scheduler.settle(() => true);

    expect(starts()).toBe(1);
    finish(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(starts()).toBe(2);
    flags.isDirty = false;
    finish(true);
    await done;
    expect(starts()).toBe(2);
  });

  it('settle stops at the first failed write', async () => {
    const { scheduler, finish, starts } = setup();
    const done = scheduler.settle(() => true);

    finish(false);
    await done;
    expect(starts()).toBe(1);
  });

  it('settle starts nothing when mayStart says no, or when nothing is unsaved', async () => {
    const no = setup();

    await no.scheduler.settle(() => false);
    expect(no.starts()).toBe(0);

    const clean = setup(false);

    await clean.scheduler.settle(() => true);
    expect(clean.starts()).toBe(0);
  });

  it('after detach the timer and settle start nothing, unless afterDetach', async () => {
    const { scheduler, starts, finish } = setup();

    scheduler.schemaChanged();
    scheduler.detach();
    expect(scheduler.isDisposed).toBe(true);
    vi.advanceTimersByTime(DELAY * 2);
    expect(starts()).toBe(0);

    await scheduler.settle(() => true);
    expect(starts()).toBe(0);

    const isAfterDetach = true;
    const done = scheduler.settle(() => true, isAfterDetach);

    expect(starts()).toBe(1);
    finish(false);
    await done;
  });

  it('schemaChanged after detach arms no timer and starts no write', () => {
    const { scheduler, starts } = setup();

    scheduler.detach();
    scheduler.schemaChanged();
    vi.advanceTimersByTime(DELAY * 2);
    expect(starts()).toBe(0);
  });

  it('detach drops a pending repeat', () => {
    const { scheduler, finish, starts } = setup();

    scheduler.schemaChanged();
    vi.advanceTimersByTime(DELAY);
    scheduler.schemaChanged();
    vi.advanceTimersByTime(DELAY);
    scheduler.detach();
    finish(true);
    expect(starts()).toBe(1);
  });
});
