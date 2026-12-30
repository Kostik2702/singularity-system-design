import { vi } from 'vitest';

export function nextTask() {
  return new Promise<void>((resolve) => setTimeout(resolve, 0));
}

export function advanceTime(ms: number) {
  return vi.advanceTimersByTimeAsync(ms);
}
