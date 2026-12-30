import type { TFunction } from 'i18next';
import { useCallback, useMemo, useState } from 'react';
import type { DrawnState } from '@/common/types/canvas/sheet-controller';
import { labelLayer as labelLayerOf } from '@/canvas/edge/edge-style';
import { createFlowEdges } from '@/canvas/flow-conversion/flow-edges';
import { createFlowNodes } from '@/canvas/flow-conversion/flow-nodes';
import { spokenNames } from '@/canvas/flow-conversion/spoken-names';

/** `resync` hands nodes to React Flow anew. */
export function useSheetElements(t: TFunction, { schema, selection, dragged }: DrawnState) {
  // The converters hand out the same objects while the inputs stay the same, so React Flow redraws only the
  // new ones. `t` keeps its identity until the language changes, when the spoken names must be made anew.
  const spoken = useMemo(() => spokenNames(t), [t]);
  const flowNodes = useMemo(() => createFlowNodes(spoken), [spoken]);
  const flowEdges = useMemo(() => createFlowEdges(spoken), [spoken]);
  // How many times each node has been handed to React Flow anew (`NodeChangeDeps.resync`)
  const [renewed, setRenewed] = useState<ReadonlyMap<string, number>>(() => new Map());
  const resync = useCallback((ids: readonly string[]) => {
    setRenewed((previous) => {
      const next = new Map(previous);

      for (const id of ids) {
        next.set(id, (next.get(id) ?? 0) + 1);
      }

      return next;
    });
  }, []);
  const nodes = useMemo(
    () => flowNodes(schema, new Set(selection.nodes), { dragged, renewed }),
    [flowNodes, schema, selection, dragged, renewed],
  );
  const edges = useMemo(
    () => flowEdges(schema, new Set(selection.edges), dragged),
    [flowEdges, schema, selection, dragged],
  );
  // Not in the edges: a layer that moved would make every edge new (see `LabelLayerContext`)
  const labelLayer = useMemo(
    () => labelLayerOf(schema, new Set(selection.edges), new Set(selection.nodes)),
    [schema, selection],
  );

  return { nodes, edges, labelLayer, resync };
}
