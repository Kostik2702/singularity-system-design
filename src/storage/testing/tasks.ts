import { vi } from 'vitest';

/** Lets every promise that can settle without outside help settle: a macrotask comes after the microtasks. */
export function nextTask() {
  return new Promise<void>((resolve) => setTimeout(resolve, 0));
}

export function advanceTime(ms: number) {
  return vi.advanceTimersByTimeAsync(ms);
}
