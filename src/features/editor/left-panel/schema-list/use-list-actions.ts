import type {
  ListActions,
  ListActionsOptions,
} from '@/common/types/features/editor/left-panel/list-actions';
import type { HeldSchemaRow } from '@/common/types/features/editor/left-panel/schema-list';
import type { ProjectSchemaEntry } from '@/common/types/model/schema/project-file';
import { somethingBegun } from '@/features/editor/screen/project-session';
import { deleteSchema } from './delete-schema';

export function useListActions(options: ListActionsOptions): ListActions {
  const { held, creation, section, onDelete } = options;

  function startRename(row: HeldSchemaRow) {
    somethingBegun();
    creation.askNext(false);
    creation.close();
    held.setRenaming(row);
  }

  function startDelete(row: HeldSchemaRow) {
    somethingBegun();
    creation.askNext(false);
    held.setDeleting(row);
  }

  function cancelRename(id: string) {
    held.release(held.renaming, section.current);
    held.closeName(id);
  }

  function confirmDelete(entry: ProjectSchemaEntry) {
    void deleteSchema({ entry, rows: held.rows, section, onDelete });
  }

  function closeDelete() {
    held.release(held.deleting, section.current);
    held.setDeleting(null);
  }

  return { startRename, startDelete, cancelRename, confirmDelete, closeDelete };
}
