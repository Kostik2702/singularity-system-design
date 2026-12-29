import type { ListConflictsProps } from '../../../common/types/features/contracts/contract-list';
import { CONTRACT_LIST_KIND } from '../../../common/constants/features/contract-list-kind';
import { ChainConflicts } from './chain-conflicts';

/** The warning under the list of a chain whose two connections describe a message differently. */
export function ListConflicts({ model, edges, t, onOpenEdge }: ListConflictsProps) {
  if (model.kind !== CONTRACT_LIST_KIND.chain || model.conflicts <= 0) {
    return null;
  }

  return (
    <ChainConflicts
      count={model.conflicts}
      model={model}
      edges={edges}
      t={t}
      onOpenEdge={onOpenEdge}
      labelKey="openOnEdge"
    />
  );
}
