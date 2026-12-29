import type { ContractEditCommandsContext } from '@/common/types/features/contracts/edit-context';
import type { ContractPath } from '@/common/types/model/contracts/contract-path';
import type {
  ContractPartLocation,
  RemovedPartLocation,
} from '@/common/types/features/contracts/edit-fields';
import { partAddresses, partKeys } from '@/model/contracts';
import { settleDrafts } from '@/features/contracts/draft-input';
import { partsAt } from '@/features/contracts/edit-support';
import { removeAndFocus } from '@/features/contracts/focus';
import { requireAt } from '@/features/contracts/require-at';

/**
 * Части списка по пути с адресом (`at`, part-step.ts) и ключом строки; повторы id считаются одним проходом по списку.
 * Контракт формы читается по своей схеме, так что `partsAt` ничего не выбрасывает и место в нём равно месту в списке.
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
