import type { ContractEditCommandsContext } from '@/common/types/features/contracts/edit/edit-context';
import type { ContractPath } from '@/common/types/model/contracts/contract-path';
import type {
  ContractPartLocation,
  RemovedPartLocation,
} from '@/common/types/features/contracts/edit/edit-fields';
import { partAddresses, partKeys } from '@/model/contracts';
import { settleDrafts } from '@/features/contracts/edit/draft-input';
import { partsAt } from '@/features/contracts/edit/edit-support';
import { removeAndFocus } from '@/features/contracts/focus';
import { requireAt } from '@/features/contracts/require-at';

/**
 * The contract passed its form schema, so `partsAt` drops nothing
 * and a position here is the position in the stored list.
 */
export function partRows(root: unknown, path: ContractPath) {
  const parts = partsAt(root, path);
  const ids = parts.map((part) => part['id'] as string);
  const addresses = partAddresses(ids);
  const keys = partKeys(ids);

  return parts.map((part, i) => ({ part, at: requireAt(addresses, i), key: requireAt(keys, i) }));
}

export function removeRow(
  commands: ContractEditCommandsContext,
  { path, at, place }: RemovedPartLocation,
  button: Element,
): void {
  settleDrafts();
  removeAndFocus(button, place, () => commands.removePart(path, at));
}

export function moveRow(
  commands: ContractEditCommandsContext,
  { path, at }: ContractPartLocation,
  to: number,
): void {
  settleDrafts();
  commands.movePart(path, at, to);
}
