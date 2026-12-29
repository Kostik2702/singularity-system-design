import { createCommandRunner, deleteSelection } from '../editor';
import type { DeleteTarget } from '../common/types/editor/editor-selection';
import type { SchemaFile } from '../model';
import type { CommandDeps } from './command-deps';

export interface DeleteDeps extends CommandDeps {
  getSchema: () => SchemaFile;
}

/**
 * Delete / Backspace. React Flow also lists the edges of the nodes it is about to remove; which
 * commands that makes is decided by `deleteSelection`, the one place that builds a delete.
 */
export function handleDelete(target: DeleteTarget, deps: DeleteDeps): void {
  deleteSelection(deps.getSchema(), target, createCommandRunner(deps.dispatch, deps.onRejected));
}
