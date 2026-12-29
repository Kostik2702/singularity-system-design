import type { OnBeforeDelete, useReactFlowStoreApi } from '@xyflow/react';
import { useCallback } from 'react';
import type { CommandDeps } from '../../common/types/canvas/command-deps';
import type { SchemaFlowNode } from '../../common/types/canvas/flow-nodes';
import type { SchemaFile } from '../../common/types/model/schema/schema';
import { handleDelete } from '../delete';
import { isOverlayOpen, isSheetUnavailable } from '../delete-keys';

/**
 * React Flow would remove the nodes itself; the editor owns the schema, so it is told instead.
 * It listens for the key on the document, so a window above the sheet and a sheet that is shown as
 * unavailable must be checked here. The key itself stays listened to: React Flow remembers a held
 * key, and one that stopped being listened to would delete on its repeat or stay stuck.
 */
export function useBeforeDelete(
  deps: CommandDeps,
  getSchema: () => SchemaFile,
  flow: ReturnType<typeof useReactFlowStoreApi>,
) {
  return useCallback<OnBeforeDelete<SchemaFlowNode>>(
    async ({ nodes: doomed, edges: removed }) => {
      if (isOverlayOpen() || isSheetUnavailable(flow.optionsStore.getState().domNode)) {
        return false;
      }

      handleDelete(
        { nodes: doomed.map((node) => node.id), edges: removed.map((edge) => edge.id) },
        { ...deps, getSchema },
      );

      return false;
    },
    [deps, getSchema, flow],
  );
}
