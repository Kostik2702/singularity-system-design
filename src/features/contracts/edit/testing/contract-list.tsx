import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { EditorStore } from '@/common/types/editor/store';
import type { Contract } from '@/common/types/model/contracts/contract';
import type { ContractSelection } from '@/common/types/model/contracts/selection';
import { rowButton, contractsDocOf } from '@/features/contracts/test-support';

export const edgeSelection: ContractSelection = { kind: 'edge', edgeId: 'e1' };

export function list(store: EditorStore, edgeId = 'e1'): Record<string, unknown>[] {
  return (contractsDocOf(store).edges[edgeId] ?? []) as unknown as Record<string, unknown>[];
}

export function field(name: string, id: string): Record<string, unknown> {
  return {
    id,
    name,
    type: 'string',
  };
}

export function message(id: string, name: string, extra: Record<string, unknown> = {}): Contract {
  return { id, form: 'async', name, channel: 'orders', direction: 'forward', ...extra } as Contract;
}

export async function openDetail(
  user: ReturnType<typeof userEvent.setup>,
  index = 0,
  { isEditing = true } = {},
) {
  const rows = await screen.findAllByTestId('contract-row');

  await user.click(rowButton(rows[index]!));

  if (isEditing) {
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
  }
}
