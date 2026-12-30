import type { OnBeforeDelete, useReactFlowStoreApi } from '@xyflow/react';
import { useCallback } from 'react';
import type { CommandDeps } from '@/common/types/canvas/command-deps';
import type { SchemaFlowNode } from '@/common/types/canvas/flow-conversion/flow-nodes';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { handleDelete } from '@/canvas/delete';
import { isOverlayOpen, isSheetUnavailable } from '@/canvas/delete-keys';

/**
 * The editor owns the schema, so it is told instead. The key is heard on the document, hence the checks here;
 * it stays listened to, as React Flow remembers a held key and would delete on its repeat or stay stuck.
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
