import type {
  ContractEditBar,
  ContractsScreenContext,
} from '@/common/types/features/contracts/contracts-screen';
import { hasOwnId } from '@/features/contracts/rows';
import { toggleEditing } from './navigation';
import { addNew, duplicateRow, removeOpen } from './row-actions';

/** The edit actions of the row of actions; `undefined` - the view is read only. */
export function editBarOf(screen: ContractsScreenContext): ContractEditBar | undefined {
  const { canEdit, addLabel, view } = screen;
  const { row, total, current } = view;

  if (!canEdit) {
    return undefined;
  }

  const isOwnRow = row !== undefined && !row.duplicateId;

  return {
    addLabel,
    onAdd: () => addNew(screen),
    showAdd: total > 0,
    editable: isOwnRow && row.read.known,
    hasRow: isOwnRow,
    hasId: row !== undefined && hasOwnId(row.read),
    editing: current.editing,
    onToggle: () => toggleEditing(screen),
    onDuplicate: () => (row === undefined ? undefined : duplicateRow(screen, row)),
    onDelete: () => removeOpen(screen),
  };
}
