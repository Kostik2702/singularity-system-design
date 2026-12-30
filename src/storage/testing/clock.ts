import { vi } from 'vitest';

export const FIRST_DAY = '2026-01-01T00:00:00.000Z';

export const LATER_DAY = '2026-12-18T10:20:30.456Z';

export const FIRST_DAY_SHORT = '2026-01-01T00:00:00Z';

export const FAR_FUTURE_DAY = '2030-01-01T00:00:00.000Z';

export const SECOND_DAY = '2026-01-02T03:04:05.000Z';

export const THIRD_DAY = '2026-01-03T06:07:08.000Z';

export const FOURTH_DAY = '2026-01-04T09:10:11.000Z';

export const HOLIDAY = '2026-12-25T10:00:00.000Z';

export function makeOldDate() {
  return new Date(2020, 0, 2, 12);
}

export function clockAt(iso: string): { now: () => Date } {
  return { now: () => new Date(iso) };
}

/** Every read of the clock moves it by 10 ms: each entry of `edges` fills a slice. */
export function mockSlowClock(): void {
  let now = 0;

  vi.spyOn(performance, 'now').mockImplementation(() => {
    now += 10;

    return now;
  });
}
