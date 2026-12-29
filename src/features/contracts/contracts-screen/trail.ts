import type {
  ContractsScreenContext,
  TrailItem,
} from '../../../common/types/features/contracts/contracts-screen';
import type { ContractsSlice, SliceEdge } from '../../../common/types/features/contracts/slice';
import type { Translate } from '../../../common/types/features/contracts/translate';
import { CONTRACTS_LEVEL } from '../../../common/constants/features/contracts-level';
import { CONTRACT_LIST_KIND } from '../../../common/constants/features/contract-list-kind';
import { edgeArrow, getEdgeType } from '../../../model/registry';
import { rowTitle } from '../contract-row';
import { participantOf } from '../rows';
import { backToList } from './navigation';

function edgeLabel(edge: SliceEdge): string {
  return `${edge.from.name} ${edgeArrow(edge.type)} ${edge.to.name} · ${getEdgeType(edge.type).label}`;
}

/** The connection of the selection, or both participants of a chain and its queue. */
function selectionLabelOf(slice: ContractsSlice, first: SliceEdge, t: Translate): string {
  const second = slice.edges[1];
  const { queue, selection } = slice;

  if (selection.kind !== CONTRACT_LIST_KIND.chain || second === undefined || queue === null) {
    return edgeLabel(first);
  }

  return t('trail.chain', {
    a: participantOf(first, queue.id).name,
    b: participantOf(second, queue.id).name,
    queue: queue.name,
  });
}

/** The path in the top bar: the schema, the connection and the open contract. */
export function trailOf(screen: ContractsScreenContext, schemaName: string): TrailItem[] {
  const { t, slice, view, onExit } = screen;
  const trail: TrailItem[] = [{ label: schemaName, onActivate: onExit }];
  const [first] = slice.edges;

  if (first === undefined) {
    return trail;
  }

  const label = selectionLabelOf(slice, first, t);

  if (view.level === CONTRACTS_LEVEL.detail) {
    trail.push({ label, onActivate: () => backToList(screen) });
  } else {
    trail.push({ label });
  }

  if (view.row !== undefined) {
    trail.push({ label: rowTitle(view.row, t) });
  }

  return trail;
}
