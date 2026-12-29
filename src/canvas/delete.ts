import type { DeleteDeps } from '../common/types/canvas/delete';
import type { DeleteTarget } from '../common/types/editor/editor-selection';
import { createCommandRunner, deleteSelection } from '../editor';

/**
 * Delete / Backspace. React Flow also lists the edges of the nodes it is about to remove; which
 * commands that makes is decided by `deleteSelection`, the one place that builds a delete.
 */
export function handleDelete(target: DeleteTarget, deps: DeleteDeps): void {
  deleteSelection(deps.getSchema(), target, createCommandRunner(deps.dispatch, deps.onRejected));
}
