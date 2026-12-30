import type {
  ContractEditBar,
  ContractsScreenContext,
} from '@/common/types/features/contracts/contracts-screen';
import { hasOwnId } from '@/features/contracts/rows';
import { toggleEditing } from './navigation';
import { addNew, duplicateRow, removeOpen } from './row-actions';

export function editBarOf(screen: ContractsScreenContext): ContractEditBar | undefined {
  const { canEdit, addLabel, view } = screen;
  const { row, total, current } = view;

  if (!canEdit) {
    return undefined;
  }

  const isOwnRow = row !== undefined && !row.hasDuplicateId;

  return {
    addLabel,
    onAdd: () => addNew(screen),
    shouldShowAdd: total > 0,
    isEditable: isOwnRow && row.read.isKnown,
    hasRow: isOwnRow,
    hasId: row !== undefined && hasOwnId(row.read),
    isEditing: current.isEditing,
    onToggle: () => toggleEditing(screen),
    onDuplicate: () => (row === undefined ? undefined : duplicateRow(screen, row)),
    onDelete: () => removeOpen(screen),
  };
}
