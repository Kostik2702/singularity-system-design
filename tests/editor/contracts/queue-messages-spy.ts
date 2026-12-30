// The model of contracts with a spy on `queueMessages`; the rest is real.
import { vi } from 'vitest';

export async function withQueueMessagesSpy(original: <Module>() => Promise<Module>) {
  const real = await original<typeof import('@/model/contracts')>();

  return { ...real, queueMessages: vi.fn(real.queueMessages) };
}
