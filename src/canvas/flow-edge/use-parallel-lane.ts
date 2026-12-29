import { useReactFlowStoreApi } from '@xyflow/react';
import { useEffect, useSyncExternalStore } from 'react';
import { labelHeightsOf, useLabelHeights } from '@/canvas/edge-label-sizes';
import { laneAssignments, laneMembers, laneWatch } from '@/canvas/edge-lanes';

/**
 * The lane of an edge among those that join the same two nodes, the other edges of its group, and the
 * heights of their names, which the names of a group are put apart by.
 */
export function useParallelLane(id: string, hasName: boolean) {
  // the lane is worked out once for the set of edges (`laneAssignments` keeps its answer), not by each edge,
  // and heard of through one watch of the store (`laneWatch`), not by a subscription to it of each edge
  const { edgesStore } = useReactFlowStoreApi();
  const watchLanes = laneWatch(edgesStore);
  const lane = useSyncExternalStore(watchLanes, () =>
    laneAssignments(edgesStore.getState().edges).get(id),
  );
  const members = useSyncExternalStore(watchLanes, () => {
    laneAssignments(edgesStore.getState().edges);

    return laneMembers(id);
  });
  // the names of a group are put apart by how high each is; an edge alone reads and subscribes to nothing
  const heights = labelHeightsOf(edgesStore);
  const nameHeights = useLabelHeights(heights, members);

  useEffect(() => {
    if (!hasName) {
      heights.drop(id);
    }
  }, [heights, id, hasName]);
  useEffect(() => () => heights.drop(id), [heights, id]);

  return { lane, members, heights, nameHeights };
}
