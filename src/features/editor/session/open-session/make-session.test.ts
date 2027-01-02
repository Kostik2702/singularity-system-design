import { describe, expect, it, vi } from 'vitest';
import type { SessionContext } from '@/common/types/features/editor/session/session-context';
import type { SessionContractsOptions } from '@/common/types/features/editor/session-contracts/session-contracts';
import { emptySchema } from '@/model';
import { createLazySessionContracts } from '@/features/editor/screen/lazy-session-contracts';
import { setState } from '@/features/editor/session/session-context';
import { makeSession } from './make-session';

vi.mock('@/features/editor/screen/lazy-session-contracts', () => ({
  createLazySessionContracts: vi.fn(() => ({ contracts: {}, write: vi.fn() })),
}));
vi.mock('@/features/editor/session/session-context', () => ({ setState: vi.fn() }));

/** What the session made last gave its contracts to tell the screen through. */
function onAsideOfNewSession(): SessionContractsOptions['onAside'] | undefined {
  const context = {
    sessions: { keyCounter: 0, discarded: new Set() },
    callbacks: { isAutosaveOn: () => false },
  } as unknown as SessionContext;

  makeSession(context, emptySchema({ id: 'sch_1', name: 'A', kind: 'component' }));
  const [options] = vi.mocked(createLazySessionContracts).mock.lastCall ?? [];

  return options?.onAside;
}

describe('the notice of a session about a copy of the contracts file', () => {
  it('keeps the repeated key as the reason', () => {
    const onAside = onAsideOfNewSession();

    onAside?.({ path: '/p/copy.bak.json', hasRepeatedKey: true }, 'appeared');

    expect(setState).toHaveBeenLastCalledWith(expect.anything(), {
      notice: { kind: 'contractsAside', path: '/p/copy.bak.json', hasRepeatedKey: true },
    });
  });
});
