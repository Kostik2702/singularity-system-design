import type { TFunction } from 'i18next';
import { useCallback, useMemo, useState } from 'react';
import type { DrawnState } from '@/common/types/canvas/sheet-controller';
import { labelLayer as labelLayerOf } from '@/canvas/edge-style';
import { createFlowEdges } from '@/canvas/flow-edges';
import { createFlowNodes } from '@/canvas/flow-nodes';
import { spokenNames } from '@/canvas/spoken-names';

/** The nodes, the edges and the layer of names the sheet draws; `resync` hands nodes to it anew. */
export function useSheetElements(t: TFunction, { schema, selection, dragged }: DrawnState) {
  // The converters remember the objects they made for this sheet, and hand the same ones out while
  // their inputs stay the same: React Flow redraws what it is given a new object for.
  // `t` keeps its identity until the language changes, which is when the spoken names must be made anew
  const spoken = useMemo(() => spokenNames(t), [t]);
  const flowNodes = useMemo(() => createFlowNodes(spoken), [spoken]);
  const flowEdges = useMemo(() => createFlowEdges(spoken), [spoken]);
  // how many times each node has been handed to React Flow anew (`NodeChangeDeps.resync`)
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
    () => flowNodes(schema, new Set(selection.nodes), dragged, renewed),
    [flowNodes, schema, selection, dragged, renewed],
  );
  const edges = useMemo(
    () => flowEdges(schema, new Set(selection.edges), dragged),
    [flowEdges, schema, selection, dragged],
  );
  // not in the edges: a layer that moved would make every edge new (see `LabelLayerContext`)
  const labelLayer = useMemo(
    () => labelLayerOf(schema, new Set(selection.edges), new Set(selection.nodes)),
    [schema, selection],
  );

  return { nodes, edges, labelLayer, resync };
}
