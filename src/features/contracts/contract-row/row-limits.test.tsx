import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { Contract } from '@/common/types/model/contracts/contract';
import { createEdge, http, mount, newStore, rowButton } from '@/features/contracts/test-support';
import { createNode } from '@/model/fixtures-graph';

afterEach(cleanup);

const selection = { kind: 'edge', edgeId: 'e1' } as const;

async function onlyRow(type: string, contract: Contract): Promise<HTMLElement> {
  const store = newStore(
    [createNode('web', 'client', 'Web'), createNode('api', 'service', 'API')],
    [createEdge({ id: 'e1', type, from: 'web', to: 'api' })],
    { e1: [contract] },
  );

  mount(store, selection);

  return screen.findByTestId('contract-row');
}

describe('a contract row at its limits', () => {
  it('shows six outcomes of seven and "+1" for the last one', async () => {
    const responses = [200, 201, 202, 203, 204, 400, 401].map((status) => ({
      id: `r${status}`,
      status,
    }));

    const row = await onlyRow('http', http('c1', { responses }));

    expect(row.textContent).toContain('+1');
    expect(row.textContent).not.toContain('401');
  });

  it('leaves no empty place in its name for a stream arrow without outcomes', async () => {
    const streaming = {
      id: 'c1',
      form: 'grpc',
      service: 'Orders',
      method: 'Watch',
      call: 'server-streaming',
    } as Contract;

    const row = await onlyRow('grpc', streaming);

    const name = rowButton(row).getAttribute('aria-label') ?? '';

    expect(name).toContain('Watch');
    expect(name.split(', ')).not.toContain('');
  });
});
